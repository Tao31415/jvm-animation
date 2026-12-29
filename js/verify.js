// 帧表自检：浏览器载入即跑，Node 由 tools/check.mjs 调用（spec:impl §七 的 12 组断言）。
// 缺 sources.js / facts.js 时，依赖它们的断言输出 SKIP —— 既不算失败也不算通过。

(function (root) {
  'use strict';
  var JVM = root.JVM = root.JVM || {};
  var SOURCES = root.JVM_SOURCES || JVM.SOURCES || null;
  var FACTS = root.JVM_FACTS || JVM.FACTS || null;

  var failures = [], notes = [], G = {};
  function assert(cond, msg) { if (!cond) failures.push(msg); }
  function note(msg) { notes.push(msg); }
  function hasSources() { return !!(SOURCES && Object.keys(SOURCES).length); }
  function hasFacts() { return !!(FACTS && FACTS.proc && FACTS.proc.maps && FACTS.proc.maps.length); }
  function arr(x) { return Object.prototype.toString.call(x) === '[object Array]' ? x : []; }
  function skip(group, why) { G[group] = 'SKIP'; note(group + ' SKIP（' + why + '）'); }

  function entryOf(cls, file) {
    if (!hasSources() || !cls) return null;
    var key = file || JVM.fileOf(cls);
    var e = key && SOURCES[key];
    if (!e) return null;
    return e;
  }
  var ambDone = {};
  function methodOf(entry, name, who, no) {
    var r = (JVM.findMethod && JVM.findMethod(entry, name)) || { method: null, keys: [], ambiguous: false };
    if (r.ambiguous) {
      // 前缀匹配命中多个重载：绝不允许"取第一个"。报出来，让填帧的人把 descriptor 写全。
      // 同一个 `cls::name` 只报一次（V2/V3/V4/V5 都会碰到它，重复报会把清单刷满）。
      var ak = ((entry && entry.classFile && entry.classFile.name) || '?') + '::' + name;
      if (!ambDone[ak]) {
        ambDone[ak] = 1;
        assert(false, (who || 'V2') + ' 帧 ' + (no === undefined ? '?' : no) + '：methodOf("' + name + '") 在 ' +
          ak + ' 里命中 ' + r.keys.length + ' 个重载 → ' + r.keys.join(' / ') +
          '；src.method 必须写成 `name:descriptor`，否则 V4 会拿错的指令表算栈深');
      }
      return null;
    }
    return r.method;
  }
  function instrOf(M, bci) {
    if (!M || !M.instrs) return null;
    for (var i = 0; i < M.instrs.length; i++) if (M.instrs[i].bci === bci) return M.instrs[i];
    return null;
  }
  function cpOf(entry, idx) {
    var cp = entry && entry.cp;
    if (!cp) return null;
    for (var i = 0; i < cp.length; i++) if (String(cp[i].idx) === String(idx)) return cp[i];
    return null;
  }
  function codeOf(text) {
    var cut = -1, marks = ['//', '/*'], i;
    for (i = 0; i < marks.length; i++) {
      var at = text.indexOf(marks[i]);
      if (at >= 0 && (cut < 0 || at < cut)) cut = at;
    }
    return (cut < 0 ? text : text.slice(0, cut)).replace(/\s+/g, ' ').trim();
  }
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function matches(text, pre) { return norm(text).toLowerCase().indexOf(norm(pre).toLowerCase()) === 0; }
  function topFrameOf(state) {
    var tid = state.pc && state.pc.thread, t = null, i;
    for (i = 0; i < state.threads.length; i++) if (state.threads[i].tid === tid) t = state.threads[i];
    if (!t) return null;
    return t.frames && t.frames.length ? t.frames[t.frames.length - 1] : null;
  }

  // ---- V4 用的 JVMS §2.11 栈深模拟器：只在 verify 路径里跑，渲染层绝不引它 ----
  // 栈按"值"记账：每个元素是该操作数的 category（1 或 2），操作数栈槽位数 = Σ category。
  // 槽位规则（JVMS §2.6/§4.3.3）：只有 J(long)/D(double) 占 2 槽；
  // L…;（对象，类名多长都算一个）、[…（数组）、B C I F S Z 各占 1 槽。
  function cat2(ins) { return /:(J|D)\b/.test((ins.text || '') + ' ' + (ins.operand || '')); }
  function slots(st) { var n = 0, i; for (i = 0; i < st.length; i++) n += st[i]; return n; }
  function argSlots(desc) {
    var s = desc.slice(1, desc.indexOf(')')), n = 0, i = 0, c;
    while (i < s.length) {
      c = s.charAt(i);
      while (c === '[') { i++; c = s.charAt(i); }              // 数组前缀仍是一个参数
      if (c === 'J' || c === 'D') n += 2;
      else if (c === 'L') { i = s.indexOf(';', i); if (i < 0) return null; n += 1; }
      else if ('BCIFSZ'.indexOf(c) >= 0) n += 1;
      else return null;                                        // 认不出：整条指令按不可反证处理
      i++;
    }
    return n;
  }
  function retSlots(desc) {
    var r = desc.slice(desc.indexOf(')') + 1);
    if (r === 'V') return 0;
    if (r.charAt(0) === 'J' || r.charAt(0) === 'D') return 2;
    if ('L[BCIFSZ'.indexOf(r.charAt(0)) < 0) return null;
    if (r.charAt(0) === 'L' && r.indexOf(';') < 0) return null;
    return 1;
  }
  // javap 的注释里 descriptor 是完整的：`// Method java/lang/Object.getClass:()Ljava/lang/Class;`。
  // 返回类型必须连同 `L…;` / `[…` 整体截出来，只取一个字符会让对象返回值认不出描述符。
  function descOf(ins) {
    var m = /\(([A-Za-z0-9_$.[\]/;]*)\)(\[+L[A-Za-z0-9_$/.\[]*;|\[+[BCDFIJSZ]|L[A-Za-z0-9_$/.\[]*;|[BCDFIJSZV])/.exec(ins.text || '');
    return m ? '(' + m[1] + ')' + m[2] : null;
  }
  // 弹 n 个槽，且不许从 cat2 的腰上切开：能整除就返回被弹走的值（自底向上），否则 null。
  function takeSlots(st, n) {
    var out = [], k = st.length;
    while (n > 0) {
      if (!k) return null;
      var c = st[k - 1];
      if (c > n) return null;
      out.unshift(st[k - 1]); n -= c; k--;
    }
    var got = out.slice();
    st.length = k;
    return got;
  }
  // 执行一条指令（就地改 st）。返回 null = 已表化；返回字符串 = 该指令的跳过类别。
  function simStep(st, ins) {
    var op = ins.op || '', g, d, a, b, c, dl, n;
    if (/^wide/.test(op) || /^wide/.test(ins.text || '')) return 'wide 前缀';
    // 常量
    if (/^(aconst_null|iconst_m1|iconst_[0-5]|bipush|sipush|ldc|ldc_w|fconst_[0-2])$/.test(op)) { st.push(1); return null; }
    if (/^(lconst_[01]|dconst_[01]|ldc2_w)$/.test(op)) { st.push(2); return null; }
    // 局部表读写
    if (/^(iload|fload|aload)(_[0-3])?$/.test(op)) { st.push(1); return null; }
    if (/^(lload|dload)(_[0-3])?$/.test(op)) { st.push(2); return null; }
    if (/^(istore|fstore|astore)(_[0-3])?$/.test(op)) return takeSlots(st, 1) ? null : 'cat 冲突';
    if (/^(lstore|dstore)(_[0-3])?$/.test(op)) return takeSlots(st, 2) ? null : 'cat 冲突';
    if (/^(iinc|nop|breakpoint|impdep[12])$/.test(op)) return null;
    // 数组
    if (/^(iaload|faload|aaload|baload|caload|saload)$/.test(op)) return takeSlots(st, 2) ? (st.push(1), null) : 'cat 冲突';
    if (/^(laload|daload)$/.test(op)) return takeSlots(st, 2) ? (st.push(2), null) : 'cat 冲突';
    if (/^(iastore|fastore|aastore|bastore|castore|sastore)$/.test(op)) return takeSlots(st, 3) ? null : 'cat 冲突';
    if (/^(lastore|dastore)$/.test(op)) return takeSlots(st, 4) ? null : 'cat 冲突';
    if (op === 'new') { st.push(1); return null; }
    if (/^(anewarray|newarray)$/.test(op)) return takeSlots(st, 1) ? (st.push(1), null) : 'cat 冲突';
    if (op === 'multianewarray') return '不可线性推：multianewarray 弹的维度数取自指令自身第 2 字节，栈形随维度变';
    if (/^(arraylength|checkcast|instanceof)$/.test(op)) return takeSlots(st, 1) ? (st.push(1), null) : 'cat 冲突';
    // 单值运算
    if (/^(pop|monitorenter|monitorexit|athrow)$/.test(op)) return takeSlots(st, 1) ? (op === 'athrow' && st.push(1), null) : 'cat 冲突';
    if (op === 'pop2') {
      if (st[st.length - 1] === 2) { st.pop(); return null; }
      return takeSlots(st, 2) ? null : 'cat 冲突';
    }
    // dup 家族：形态取决于顶部操作数是 cat1 还是 cat2，认不出形态就明确跳过（单独计一类）。
    if (op === 'dup') { if (st[st.length - 1] !== 1) return 'dup 形态待定'; st.push(1); return null; }
    if (op === 'dup_x1') {
      if (st[st.length - 1] !== 1 || st[st.length - 2] !== 1) return 'dup 形态待定';
      a = st.pop(); b = st.pop(); st.push(a); st.push(b); st.push(a); return null;
    }
    if (op === 'dup_x2') {
      if (st[st.length - 1] !== 1 || st[st.length - 2] !== 1 || st[st.length - 3] !== 1) return 'dup 形态待定';
      a = st.pop(); b = st.pop(); c = st.pop(); st.push(a); st.push(c); st.push(b); st.push(a); return null;
    }
    if (op === 'dup2') {
      g = takeSlots(st, 2); if (!g) return 'dup 形态待定';
      for (d = 0; d < g.length; d++) st.push(g[d]);
      for (d = 0; d < g.length; d++) st.push(g[d]);
      return null;
    }
    if (op === 'dup2_x1') {
      // form one（三个 cat1）与 form two（顶部是 cat2）都是"复制顶上两槽、插到再往下 1 槽之处"。
      g = takeSlots(st, 2); if (!g) return 'dup 形态待定';
      if (st[st.length - 1] !== 1) return 'dup 形态待定';
      a = st.pop();
      for (d = 0; d < g.length; d++) st.push(g[d]);
      st.push(a);
      for (d = 0; d < g.length; d++) st.push(g[d]);
      return null;
    }
    if (op === 'dup2_x2') {
      // form one（顶上三个都是 cat1）与 form four（两个 cat2）能定形，form two/three 需按 cat1/cat2 混排，跳过。
      if (st[st.length - 1] === 1 && st[st.length - 2] === 1 && st[st.length - 3] === 1) {
        a = st.pop(); b = st.pop(); c = st.pop();
        st.push(b); st.push(a); st.push(c); st.push(b); st.push(a); return null;
      }
      if (st[st.length - 1] === 2 && st[st.length - 2] === 2) {
        a = st.pop(); b = st.pop(); st.push(a); st.push(b); st.push(a); return null;
      }
      return 'dup 形态待定';
    }
    if (op === 'swap') {
      if (st[st.length - 1] !== 1 || st[st.length - 2] !== 1) return 'dup 形态待定';
      a = st.pop(); b = st.pop(); st.push(a); st.push(b); return null;
    }
    // 运算
    if (/^(iadd|isub|imul|idiv|irem|iand|ior|ixor|ishl|ishr|iushr|fadd|fsub|fmul|fdiv|frem)$/.test(op)) return takeSlots(st, 2) ? (st.push(1), null) : 'cat 冲突';
    if (/^(fcmpl|fcmpg)$/.test(op)) return takeSlots(st, 2) ? (st.push(1), null) : 'cat 冲突';
    if (/^(ladd|lsub|lmul|ldiv|lrem|land|lor|lxor|dadd|dsub|dmul|ddiv|drem)$/.test(op)) return takeSlots(st, 4) ? (st.push(2), null) : 'cat 冲突';
    if (/^(lshl|lshr|lushr)$/.test(op)) return takeSlots(st, 3) ? (st.push(2), null) : 'cat 冲突';
    if (/^(dcmpl|dcmpg|lcmp)$/.test(op)) return takeSlots(st, 4) ? (st.push(1), null) : 'cat 冲突';
    if (/^(ineg|fneg|dneg|lneg|i2b|i2c|i2s|i2f|f2i|l2d|d2l)$/.test(op)) return null;   // 同槽数换类型
    if (/^(i2l|i2d|f2l|f2d)$/.test(op)) return takeSlots(st, 1) ? (st.push(2), null) : 'cat 冲突';
    if (/^(l2i|l2f|d2i|d2f)$/.test(op)) return takeSlots(st, 2) ? (st.push(1), null) : 'cat 冲突';
    // 字段
    dl = cat2(ins) ? 2 : 1;
    if (op === 'getstatic') { st.push(dl); return null; }
    if (op === 'putstatic') return takeSlots(st, dl) ? null : 'cat 冲突';
    if (op === 'getfield') return takeSlots(st, 1) ? (st.push(dl), null) : 'cat 冲突';
    if (op === 'putfield') return takeSlots(st, 1 + dl) ? null : 'cat 冲突';
    // 分支
    if (/^(ifeq|ifne|iflt|ifge|ifgt|ifle|ifnull|ifnonnull)$/.test(op)) return takeSlots(st, 1) ? null : 'cat 冲突';
    if (/^if_(icmp|acmp)/.test(op)) return takeSlots(st, 2) ? null : 'cat 冲突';
    if (/^(tableswitch|lookupswitch)$/.test(op)) return takeSlots(st, 1) ? null : 'cat 冲突';
    if (/^(goto|goto_w)$/.test(op)) return null;
    if (/^jsr/.test(op) || op === 'ret') return '不可线性推：jsr/ret 是子程序调用，返回地址进栈、栈形不是线性变化';
    // 返回
    if (op === 'return') return null;
    if (/^(ireturn|freturn|areturn)$/.test(op)) return takeSlots(st, 1) ? null : 'cat 冲突';
    if (/^(lreturn|dreturn)$/.test(op)) return takeSlots(st, 2) ? null : 'cat 冲突';
    // 调用：delta = -(参数槽数) - (static ? 0 : 接收者 1) + 返回占的槽数
    if (/^invoke(static|virtual|special|interface|dynamic)$/.test(op)) {
      var de = descOf(ins);
      if (!de) return '不可线性推：javap 注释里没给 descriptor 的 invoke（无法知道弹几格）';
      var as = argSlots(de), rs = retSlots(de);
      if (as === null || rs === null) return '不可线性推：descriptor 里有认不出的类型字符';
      var recv = (op === 'invokestatic' || op === 'invokedynamic') ? 0 : 1;
      if (!takeSlots(st, as + recv)) return 'cat 冲突';
      if (rs) st.push(rs);
      return null;
    }
    return '未表化指令：' + op + '（模拟器没有这条的槽位规则，加一条 case 才能反算）';
  }
  // 整方法仿真：从 bci 0 起按控制流传播栈形态（JVMS §4.10 的字面版），
  // 合流处两条路径槽数不同就承认推不出（不猜），并把原因留在 bad 里给报告用。
  function simMethod(M) {
    var instrs = (M && M.instrs) || [], at = {}, i, k;
    for (i = 0; i < instrs.length; i++) at[instrs[i].bci] = i;
    var depth = {}, shape = {}, bad = {}, work = [{ bci: 0, st: [] }], guard = 0;
    while (work.length) {
      if (++guard > 20000) break;
      var it = work.shift();
      k = at[it.bci];
      if (k === undefined) { bad[it.bci] = 'bci 不在表里'; continue; }
      if (!it.st) {                                       // 上游推不出：只登记原因，不覆盖别条路径算出的确定值
        if (shape[it.bci] === undefined && !bad[it.bci]) bad[it.bci] = it.why;
        continue;
      }
      var sig = it.st.join('.');
      if (shape[it.bci] !== undefined) {
        if (shape[it.bci] === sig) continue;               // 同一形态已经走过
        if (!bad[it.bci]) bad[it.bci] = depth[it.bci] === slots(it.st) ? '不可线性推：分支汇合处两条路径同槽数但形态不同（cat1/cat2 排布不一样）' : '不可线性推：分支汇合处两条路径栈深不同（' + depth[it.bci] + ' vs ' + slots(it.st) + '）';
        continue;
      }
      if (bad[it.bci] && depth[it.bci] !== undefined) continue;
      shape[it.bci] = sig; depth[it.bci] = slots(it.st); delete bad[it.bci];
      var ins = instrs[k], st = it.st.slice();
      var why = simStep(st, ins);
      if (why) { bad[it.bci] = why; }
      var nxt = instrs[k + 1] ? instrs[k + 1].bci : null;
      var br = /^(if|goto|goto_w|jsr|jsr_w|tableswitch|lookupswitch)/.test(ins.op);
      var term = /^(return|ireturn|freturn|dreturn|lreturn|areturn|athrow)$/.test(ins.op);
      var jump = (M.jumpTargets && M.jumpTargets[ins.bci]) || [], jt = {}, mtxt = /^(?:\d+:\s+)?(?:[a-z_]+)\s+(-?\d+)/.exec(ins.text || '');
      if (mtxt && br) jt[Number(mtxt[1])] = 1;
      if (why) {                                   // 本条推不出：把"未知"带给后继，别把它们当成不可达
        if (!term) { if (nxt !== null) work.push({ bci: nxt, st: null, why: '上游 bci ' + ins.bci + ' ' + why }); }
        continue;
      }
      if (!term) {
        if (!br || /^(if|tableswitch|lookupswitch)/.test(ins.op)) { if (nxt !== null) work.push({ bci: nxt, st: st }); }
        for (i = 0; i < jump.length; i++) work.push({ bci: jump[i], st: br && jt[jump[i]] ? st : [1] });
      } else {
        for (i = 0; i < jump.length; i++) work.push({ bci: jump[i], st: [1] });   // 异常边：栈清成只剩引用
      }
    }
    var ops = {}, oi;
    for (oi = 0; oi < instrs.length; oi++) ops[instrs[oi].op] = (ops[instrs[oi].op] || 0) + 1;
    return { depth: depth, bad: bad, ops: ops };
  }

  function run() {
    var t0 = Date.now();
    ambDone = {};
    failures.length = 0; notes.length = 0;              // 重跑（反证脚本会跑很多次）不许把上一次的清单攒下来
    G.V1 = G.V2 = G.V3 = G.V4 = G.V5 = G.V6 = G.V7 = G.V8 = G.V9 = G.V10 = G.V11 = G.V12 = undefined;
    var frames = JVM.STEPS || [];
    if (JVM.assignNos) JVM.assignNos();
    var ST = [], i, j;
    for (i = 0; i < frames.length; i++) ST.push(JVM.buildState(frames, i));

    // ---- V1 帧表结构 ----
    G.V1 = 'PASS';
    assert(frames.length >= 60, 'V1 帧数 ' + frames.length + '，骨架至少 60');
    if (frames.length !== JVM.TOTAL_TARGET) {
      G.V1 = 'PENDING';
      note('V1 PENDING 总帧数 ' + frames.length + ' ≠ 目标 ' + JVM.TOTAL_TARGET + '（骨架阶段允许，填帧后转绿）');
    }
    var anchors = {}, seen = [], order = [];
    for (i = 0; i < frames.length; i++) {
      var f = frames[i];
      assert(f.no === i, 'V1 帧 ' + i + ' 的 no=' + f.no + '，no 应由 merge.js 按下标赋值');
      assert(!!f.scene, 'V1 帧 ' + i + ' 缺 scene');
      assert(!!JVM.phaseOf(f.phase), 'V1 帧 ' + i + ' 的 phase=' + f.phase + ' 不在 phases.js 里');
      assert(!(f.anchor && anchors[f.phase] !== undefined), 'V1 阶段 ' + f.phase + ' 有第二个锚点（帧 ' + i + '）');
      if (f.anchor) anchors[f.phase] = i;
      if (seen.indexOf(f.phase) < 0) { seen.push(f.phase); order.push(f.phase); }
      else assert(seen[seen.length - 1] === f.phase, 'V1 阶段 ' + f.phase + ' 在帧 ' + i + ' 被打断');
    }
    var handNo = JVM.HAND_NO || [];
    assert(!handNo.length, 'V1 有帧自己写了 no（' + handNo.slice(0, 8).join(' ') + '）：no 一律由 merge.js 按下标赋值，' +
      '手写值会被静默覆盖 —— 多人并行插帧时必撞号，所以约定"帧表不写 no"');
    note('V1 no 来源：' + frames.length + ' 帧全部由 assignNos 按下标赋值，手写 no ' + handNo.length + ' 帧');
    for (i = 0; i < JVM.PHASES.length; i++) {
      var key = JVM.PHASES[i].key;
      assert(anchors[key] !== undefined, 'V1 阶段 ' + key + ' 没有锚点帧');
      var first = -1;
      for (j = 0; j < frames.length; j++) if (frames[j].phase === key) { first = j; break; }
      if (anchors[key] !== undefined) assert(first === anchors[key], 'V1 阶段 ' + key + ' 的锚点不在首帧（锚点 ' + anchors[key] + '、首帧 ' + first + '）');
    }
    var want = JVM.PHASES.map(function (p) { return p.key; });
    assert(order.join(',') === want.slice(0, order.length).join(','),
      'V1 实际 phase 序列 [' + order.join(',') + '] ≠ phases.js 声明顺序 [' + want.join(',') + ']');
    for (i = 0; i < frames.length; i++) {
      assert(frames[i].anchor === undefined || frames[i].anchor === true, 'V1 帧 ' + i + '：anchor 字段只能是 true');
      var sc = JVM.sceneOf(frames[i].scene);
      assert(!!sc && sc.phases.indexOf(frames[i].phase) >= 0,
        'V1 帧 ' + i + '：phase ' + frames[i].phase + ' 不属于场景 ' + frames[i].scene + '（scenes.js 未登记）');
    }

    // ---- V2 src 查得到且与 expect 前缀一致 ----
    if (!hasSources()) { G.V2 = 'SKIP'; skip('V2', 'js/data/sources.js 未就绪'); }
    else {
      G.V2 = 'PASS';
      for (i = 0; i < frames.length; i++) {
        var s2 = frames[i].src || {};
        if (s2.kind !== 'java' && s2.kind !== 'byte') continue;
        var e2 = entryOf(s2.cls, s2.file);
        if (!e2) { assert(false, 'V2 帧 ' + i + '：sources.js 里查不到 ' + (s2.cls || s2.file)); continue; }
        if (s2.kind === 'java') {
          var line = e2.lines ? e2.lines[(s2.line || 1) - (e2.firstLine || 1)] : undefined;
          assert(line !== undefined, 'V2 帧 ' + i + '：' + s2.cls + ':' + s2.line + ' 越界');
          if (line !== undefined && s2.expect !== undefined)
            assert(matches(codeOf(line), s2.expect), 'V2 帧 ' + i + '：' + s2.cls + ':' + s2.line + ' 实得「' + codeOf(line) + '」期望前缀「' + s2.expect + '」');
        } else {
          var M2 = methodOf(e2, s2.method, 'V2', i);
          assert(!!M2, 'V2 帧 ' + i + '：' + s2.cls + ' 里没有方法 ' + s2.method);
          if (M2) {
            var ins2 = instrOf(M2, s2.bci);
            assert(!!ins2, 'V2 帧 ' + i + '：' + s2.cls + '::' + s2.method + ' 的字节码表里没有 bci ' + s2.bci);
            if (ins2) assert(M2.bciToLine && M2.bciToLine[s2.bci] !== undefined,
              'V2 帧 ' + i + '：缺少 bci ' + s2.bci + ' 的源码行映射');
            if (ins2 && s2.line != null) assert(M2.bciToLine && M2.bciToLine[s2.bci] === s2.line,
              'V2 帧 ' + i + '：声明的行号与 LineNumberTable 不符');
            if (ins2 && s2.expect !== undefined) {
              var head = (ins2.op || '') + (ins2.operand ? ' ' + ins2.operand : '');
              assert(matches(head, s2.expect), 'V2 帧 ' + i + '：bci ' + s2.bci + ' 实得「' + head + '」期望前缀「' + s2.expect + '」');
            }
          }
        }
      }
    }

    // ---- V3 字节码连续性 ----
    if (!hasSources()) { G.V3 = 'SKIP'; skip('V3', 'js/data/sources.js 未就绪'); }
    else {
      G.V3 = 'PASS';
      var againSeams = [];
      for (i = 0; i < frames.length; i++) {
        var f3 = frames[i].src || {};
        if (f3.kind !== 'byte') continue;
        var st3 = ST[i];
        if (st3.pc && st3.pc.bci !== undefined && st3.pc.bci !== null && f3.bci !== undefined)
          assert(st3.pc.bci === f3.bci, 'V3 帧 ' + i + '：src.bci=' + f3.bci + ' 与 pc.bci=' + st3.pc.bci + ' 不一致');
        var e3 = entryOf(f3.cls), M3 = e3 && methodOf(e3, f3.method, 'V3', i), in3 = M3 && instrOf(M3, f3.bci);
        if (!in3) continue;
        // src.endBci（spec:impl §3.1 的字段，此前完全没人查）声明"本帧派发的是 bci…endBci 这段
        // 连续指令"，整段的效果一起落在下一帧（规则 F1 的合并版，spec:impl §八.2 允许相邻指令并帧）。
        // 有了它，"并帧"从一句没人验的注释变成硬约束：区间两端都必须是表里真实的 bci、不许倒挂、
        // 下一帧必须落在区间末尾的下一条之后 —— 于是整条执行路径被各帧的区间**无缝铺满**，
        // 再也不能凭一个 kind:'java' 的 bci 悄悄跳过几条 javap 里存在的指令。
        var end3 = in3;
        if (f3.endBci !== undefined && f3.endBci !== null && f3.endBci !== f3.bci) {
          var ei3 = instrOf(M3, f3.endBci);
          assert(!!ei3, 'V3 帧 ' + i + '：src.endBci=' + f3.endBci + ' 不在 ' + f3.cls + '::' + f3.method +
            ' 的实测指令表里（并帧只能并到真实指令上）');
          assert(!!ei3 && ei3.bci >= in3.bci, 'V3 帧 ' + i + '：src.endBci=' + f3.endBci + ' 小于 bci=' + f3.bci + '，区间倒挂');
          if (ei3 && ei3.bci >= in3.bci) end3 = ei3;
        }
        var nx = frames[i + 1], ns = nx && nx.src;
        if (!ns || ns.kind !== 'byte' || ns.cls !== f3.cls || ns.method !== f3.method) continue;
        var expect = end3.bci + (end3.size || 1);
        // 跳转边在**方法级**表里（class 级 `jumpTargets` 的键是 "name:descriptor"，拿 bci 去索引恒 undefined）。
        var jumps = (M3 && M3.jumpTargets && M3.jumpTargets[end3.bci]) || [];
        var branchy = /^(goto|if|jsr|tableswitch|lookupswitch|return|ireturn|freturn|dreturn|lreturn|areturn|athrow)/.test(end3.op);
        // 「重复派发同一条」的合法表达（spec:impl §3.2 规则 4 留的那个例外位）。上一帧与本帧站在同一条
        // 指令上再讲一遍是允许的（锚点帧要把镜头交接到下一段、叙述帧要把同一条指令拆两面讲），
        // 但四条同时满足才算，缺任意一条照旧报"之后应到 X"—— 于是"忘了推进"与"故意复讲"可分：
        //   1) 本帧显式写 src.endBci === src.bci：段尾就是这一条，不主张任何区间（复讲必须是声明过的）；
        //   2) 复讲的那一帧 cite 非空；
        //   3) 它的 state.pc 确实停在同一条上（pc.bci === src.bci）；
        //   4) 上一条指令自身没有跨过它（上一帧的段尾 end3.bci 就等于它，否则是插进一段并帧中间）。
        // 复讲帧不逃网：src.kind 是 'byte'，所以 V2 照比助记符、V4 照按同一个 bci 的模拟栈深反算。
        var again = ns.bci === end3.bci && ns.endBci === ns.bci && !!(nx.cite && String(nx.cite).trim()) &&
                    !!(ST[i + 1] && ST[i + 1].pc && ST[i + 1].pc.bci === ns.bci);
        if (again) againSeams.push(i + '→' + (i + 1));
        assert(again || ns.bci === expect || jumps.indexOf(ns.bci) >= 0 || branchy,
          'V3 帧 ' + i + '→' + (i + 1) + '：' + f3.cls + '::' + f3.method + ' bci ' + in3.bci + '(' + in3.op + ')' +
          (end3 === in3 ? '' : '…' + end3.bci + '(' + end3.op + ')') +
          ' 之后应到 ' + expect + '，实得 ' + ns.bci + '——若本帧确实派发了一整段连续指令，写 src.endBci 声明段尾；' +
          '若要复讲同一条，写 src.endBci=src.bci 并带 cite（V3 认这种"重复派发"）');
        assert(!!instrOf(M3, ns.bci), 'V3 帧 ' + (i + 1) + '：目标 bci ' + ns.bci + ' 不在 ' + f3.cls + '::' + f3.method + ' 的表里');
      }
      // V3c（把"逃生口"本身量出来）：kind:'java' 的 src 只要带 bci，就同时躲开 V2 的指令比对、
      // V3 的连续性、V4 的栈深反算三张网 —— 这个组合曾经被用来绕开 V4 的 argSlots 缺陷。缺陷已修，
      // 所以这里逐帧登记还剩谁在用，并按"为什么不能写成 byte"分类。
      // 登记不再是"知道就行"：两类合法身份各有硬性准入条件，不满足直接断言失败 ——
      //   叙述帧（与下一帧停在同一条指令上）／对照帧（pc 在别处，本帧只是回看）：
      //     a) src.bci 这条指令必须真实存在于 sources.js 的 src.cls::src.method 指令表里；
      //     b) 帧的 cite 必须非空（说清这一帧站在哪条上、凭什么）；
      //     c) pc 那一侧由 V3b 兜（凡 java 口径的 pc/frames bci 都必须落在实测指令表里）。
      //   第三类"其实是在并帧"没有豁免：一律该写成 kind:'byte' + endBci 段尾，进反算范围。
      var escBci = [], escMerge = [], escPark = [], escRecap = [];
      for (i = 0; i < frames.length; i++) {
        var s3c = frames[i].src || {};
        if (s3c.kind !== 'java' || s3c.bci === undefined || s3c.bci === null) continue;
        escBci.push(i);
        var e3c = entryOf(s3c.cls), M3c = e3c && methodOf(e3c, s3c.method, 'V3', i);
        assert(!!(M3c && instrOf(M3c, s3c.bci)), 'V3 帧 ' + i + '：src.kind:\'java\' 却带 bci=' + s3c.bci +
          '，而 ' + s3c.cls + '::' + s3c.method + ' 的实测指令表里没有这一条 —— 这不是叙述帧也不是对照帧，' +
          '是凭空写了个偏移；要么改写成 kind:\'byte\' + 真实 bci，要么去掉 bci');
        assert(!!(frames[i].cite && String(frames[i].cite).trim()), 'V3 帧 ' + i + '：src.kind:\'java\' 带 bci=' +
          s3c.bci + ' 要豁免，cite 必须非空（这一帧站在哪条指令上、凭什么站两次）');
        var pcc = ST[i].pc || {};
        if (pcc.bci !== undefined && pcc.bci !== null && pcc.bci !== s3c.bci) escRecap.push(i);
        else if (frames[i + 1] && frames[i + 1].src && frames[i + 1].src.kind === 'java' &&
                 frames[i + 1].src.bci === s3c.bci) escPark.push(i);
        else escMerge.push(i);
      }
      note('V3 逃逸登记：src.kind:\'java\' 却带着 bci 的帧共 ' + (escBci.length || 0) + ' 帧 → ' +
        '停在同一条指令上的叙述帧 ' + (escPark.length || 0) + ' 帧[' + escPark.join(',') + ']、' +
        '回看别处的对照帧（pc 与 src.bci 不同）' + (escRecap.length || 0) + ' 帧[' + escRecap.join(',') + ']、' +
        '未声明 endBci 的并帧 ' + (escMerge.length || 0) + ' 帧[' + escMerge.join(',') + ']。' +
        (escMerge.length ? '并帧一律该改成 kind:\'byte\' + endBci 段尾（S2 的 18 帧、S4 的 302/328/348 已改）。'
                         : '并帧已清零。') +
        ' 前两类现在各带准入断言（指令真实存在 + cite 非空），不满足即失败；' +
        'byte 侧的"重复派发同一条"（src.endBci=src.bci + cite + pc 同条）共 ' + (againSeams.length || 0) +
        ' 处[' + againSeams.join(',') + ']，它们照样进 V2/V4 反算。');
      // 并帧只许写成 kind:'byte' + endBci 段尾；java 口径带 bci 又不属于前两类的，一律当失败（评审 A5 M 系列）
      assert(!escMerge.length, 'V3 有 ' + escMerge.length + ' 帧是"未声明 endBci 的并帧"[' + escMerge.join(',') +
        ']：并帧要改成 src.kind:\'byte\' + src.endBci 段尾，纯源码叙述帧则不要写 src.bci');

      // V3b（补盲区）：不看 src.kind —— 只要帧的 pc 或任一 Java 帧写了 java 口径的 bci，
      // 该 bci 就必须落在 cls::method 的实测指令表里。老 V3 只扫 src.kind==='byte' 的帧，
      // 于是 src.kind:'cpp' 的锚点可以把 bci 写成 javap 里根本不存在的数（276 帧的 68 就这么漏过去的）。
      var bciDone = {}, v3bSeen = {}, v3bChecked = 0, v3bNoCode = 0, v3bLost = [];
      for (i = 0; i < ST.length; i++) {
        var pts = [];
        if (ST[i].pc && ST[i].pc.kind === 'java') pts.push(['pc', ST[i].pc]);
        for (j = 0; j < ST[i].threads.length; j++) {
          var thb = ST[i].threads[j];
          if (thb.pc && thb.pc.kind === 'java') pts.push([thb.tid + '.pc', thb.pc]);
          for (var ff = 0; ff < (thb.frames || []).length; ff++) {
            var frb = thb.frames[ff];
            if (frb && frb.bci !== null && frb.bci !== undefined) pts.push([thb.tid + '.frames[' + ff + ']', frb]);
          }
        }
        for (var pb = 0; pb < pts.length; pb++) {
          var tag = pts[pb][0], p = pts[pb][1];
          if (p.bci === null || p.bci === undefined || !p.klass || !p.method) continue;
          var kk = p.klass + '::' + p.method + '::' + p.bci;
          if (bciDone[kk] || v3bSeen[kk]) continue;
          v3bSeen[kk] = 1;
          var eb = entryOf(p.klass), Mb = eb && methodOf(eb, p.method, 'V3', i);
          if (!eb || !Mb) { v3bLost.push(kk + (eb ? '（方法查不到）' : '（类查不到）')); continue; }
          if (!Mb.instrs || !Mb.instrs.length) { v3bNoCode++; continue; }   // native / abstract 本就没有 Code 属性
          bciDone[kk] = 1; v3bChecked++;
          assert(!!instrOf(Mb, p.bci), 'V3 帧 ' + i + '：' + tag + ' 的 ' + p.klass + '::' + p.method +
            ' bci ' + p.bci + ' 不在实测指令表里（该方法真实 bci：0…' + Mb.instrs[Mb.instrs.length - 1].bci +
            '，code_length ' + Mb.codeLength + '）');
        }
      }
      // 逃逸 = 帧点名的类/方法在 sources.js 里查不到，bci 网对这些点等于没装。
      // 评审 A3 A-04 / A6 B-2：库类在 sources.js 是点号键、帧表写斜杠名，fileOf 不互换时曾有 42/136 个点位静默放行。
      assert(!v3bLost.length, 'V3b 有 ' + v3bLost.length + ' 个点位在 sources.js 里查不到类或方法，bci 硬网形同虚设 → ' + v3bLost.slice(0, 6).join(' ，'));
      assert(v3bChecked >= 136, 'V3b 真验点位数从 136 掉到 ' + v3bChecked + '：覆盖率只许升不许降（多半是 fileOf 又不认某种类名/方法名写法）');
      note('V3b bci 硬网：' + v3bChecked + ' 个 (类::方法::bci) 点位真验 / ' + v3bNoCode + ' 个 native·abstract 无 Code 合理跳过 / 0 逃逸');
    }

    // ---- V4 操作数栈 / 局部表自洽 ----
    if (!hasSources()) { G.V4 = 'SKIP'; skip('V4', 'js/data/sources.js 未就绪'); }
    else {
      G.V4 = 'PASS';
      // PrintStream.writeln normal path. The owner changes AFTER enter / exit.
      ST.forEach(function (state) {
        if (state.phase !== 'runhello') return;
        state.threads.forEach(function (thread) {
          (thread.frames || []).forEach(function (frame) {
            if (frame.klass !== 'java/io/PrintStream' || frame.method !== 'writeln:(Ljava/lang/String;)V') return;
            assert(!!frame.monitored === (frame.bci > 3 && frame.bci <= 52),
              'V4 帧 ' + state.no + '：writeln 持锁状态与执行前 BCI ' + frame.bci + ' 不符');
          });
        });
      });
      var selfBad = V4_selfTest();
      assert(!selfBad.length, 'V4 ' + selfBad.join('）\n ✗ V4 '));
      note('V4 自证（不读数据文件，永远跑）：' + (selfBad.length ? '✗ 见失败清单' :
        'ok —— 多一格 / 少一格 / ladd 后没减 三类故意错的栈都与模拟值不等，槽位规则与 dup 形态全部按预期'));
      var v4sim = {}, v4skip = {}, v4cover = {}, v4avail = {}, v4ok = 0, v4tot = 0;
      function v4why(k, no) { (v4skip[k] = v4skip[k] || []).push(no); v4tot++; }
      function ncls(c) { return String(c || '').replace(/[./]/g, '/'); }
      for (i = 0; i < frames.length; i++) {
        var f4 = frames[i].src || {};
        if (f4.kind !== 'byte') continue;
        var fr4 = topFrameOf(ST[i]);
        if (!fr4) { v4why('该线程此刻没有 Java 帧', i); continue; }
        if (!fr4.operands) { v4why('帧未写 operands', i); continue; }
        var e4 = entryOf(f4.cls);
        if (!e4) { v4why('sources 查不到 src.cls', i); continue; }
        var M4 = methodOf(e4, f4.method, 'V4', i);
        if (!M4) { v4why('methodOf 歧义或查不到（已在 V2/V4 报）', i); continue; }
        if (!M4.instrs || !M4.instrs.length) { v4why('native/abstract：无 Code 属性', i); continue; }
        if (fr4.method && String(fr4.method).split(':')[0] !== String(f4.method || '').split(':')[0]) { v4why('顶帧与 src 不同方法', i); continue; }
        if (fr4.klass && ncls(fr4.klass) !== ncls(f4.cls)) { v4why('顶帧与 src 不同类', i); continue; }
        var mk = ncls(f4.cls) + '::' + M4.name + M4.descriptor;
        var sim = v4sim[mk] || (v4sim[mk] = simMethod(M4));
        var d4 = sim.bad[f4.bci] === undefined ? sim.depth[f4.bci] : undefined;
        if (d4 === undefined) { v4why(sim.bad[f4.bci] || 'bci 从方法入口不可达', i); continue; }
        for (var ak3 in sim.ops) { v4avail[ak3] = (v4avail[ak3] || 0) + sim.ops[ak3]; }
        v4ok++;
        var ins4 = instrOf(M4, f4.bci);
        var op4 = (ins4 && ins4.op) || '?';
        v4cover[op4] = (v4cover[op4] || 0) + 1;
        assert(fr4.operands.length === d4,
          'V4 帧 ' + i + '：operands 应为 ' + d4 + ' 实得 ' + fr4.operands.length + '（' + f4.cls + '::' + f4.method +
          ' bci ' + f4.bci + (ins4 ? '(' + ins4.op + ')' : '') + ' 执行之前）');
        var lused = {}, dup = null, hi = -1, L, loc, w;
        for (L = 0; L < (fr4.locals || []).length; L++) {
          loc = fr4.locals[L];
          w = (loc.sig === 'J' || loc.sig === 'D') ? 2 : 1;      // 只有 long/double 占两个槽
          for (var s5 = loc.slot; s5 < loc.slot + w; s5++) { if (lused[s5]) dup = s5; lused[s5] = 1; if (s5 > hi) hi = s5; }
          var decl = null, lv = M4.locals || [];
          for (var d2 = 0; d2 < lv.length; d2++) if (lv[d2].name === loc.name && lv[d2].start <= f4.bci && f4.bci < lv[d2].end) decl = lv[d2];
          if (decl) assert(decl.slot === loc.slot, 'V4 帧 ' + i + '：局部 ' + loc.name + ' 按 LocalVariableTable 应在 slot ' + decl.slot + '，帧里写 ' + loc.slot);
        }
        assert(dup === null, 'V4 帧 ' + i + '：局部表 slot ' + dup + ' 被两格同时占用（category 2 要占两个槽）');
        if (M4.maxLocals !== undefined && hi >= 0)
          assert(hi + 1 <= M4.maxLocals, 'V4 帧 ' + i + '：帧里用到局部 slot ' + hi + '，超过实测 max_locals ' +
            M4.maxLocals + '（' + f4.cls + '::' + f4.method + '）');
      }
      var skKeys = Object.keys(v4skip).sort(function (a, b) { return v4skip[b].length - v4skip[a].length; });
      note('V4 覆盖率：真反算 ' + v4ok + ' 帧 / 跳过 ' + v4tot + ' 帧（' +
        (skKeys.length ? skKeys.map(function (k) {
          return k + ' ' + v4skip[k].length + ' 帧[' + v4skip[k].slice(0, 8).join(',') + (v4skip[k].length > 8 ? '…' : '') + ']';
        }).join('、') : '无') + '）');
      // 地板（评审 A5）：V4 的覆盖面只许升不许降 —— 掉帧多半是类名/方法名的写法又不认了，静默少验等于白装。
      assert(v4ok >= 141, 'V4 真反算帧数从 141 掉到 ' + v4ok + '：覆盖率只许升不许降（多半是 methodOf/ncls 又不认某种类名/方法名写法）');
      var cvKeys = Object.keys(v4cover).sort(function (a, b) { return v4cover[b] - v4cover[a] || (a < b ? -1 : 1); });
      note('V4 覆盖到的指令（本帧即将执行的那条）：' + cvKeys.map(function (k) { return k + '×' + v4cover[k]; }).join(' '));
      var NEED = ['getfield', 'putfield', 'getstatic', 'putstatic', 'anewarray', 'newarray', 'dcmpl', 'dcmpg', 'lcmp',
                  'f2d', 'd2f', 'i2l', 'l2i', 'dup', 'dup2', 'dup_x1', 'dup2_x1', 'pop2', 'lload', 'dload', 'lstore', 'dstore',
                  'iastore', 'aaload', 'invokeinterface', 'invokedynamic', 'monitorenter', 'monitorexit'];
      var gaps = [], absent = [];
      for (i = 0; i < NEED.length; i++) if (!v4cover[NEED[i]]) { (v4avail[NEED[i]] ? gaps : absent).push(NEED[i] + (v4avail[NEED[i]] ? '(' + v4avail[NEED[i]] + ' 条)' : '')); }
      if (gaps.length) note('V4 有指令、有方法被引用，但没有一帧停在它上面 → 这些类的栈效果实际上没人验过：' + gaps.join(' '));
      if (absent.length) note('V4 表里备着、但被引用的方法里根本没有这类指令（V4 无从覆盖，想验得先有帧）：' + absent.join(' '));
    }

    // ---- V5 常量池引用真实 ----
    if (!hasSources()) { G.V5 = 'SKIP'; skip('V5', 'js/data/sources.js 未就绪'); }
    else {
      G.V5 = 'PASS';
      var WANT = { ldc: ['String', 'Integer', 'Float', 'Long', 'Double', 'Class', 'MethodType', 'MethodHandle'],
                   getstatic: ['Fieldref'], putstatic: ['Fieldref'], getfield: ['Fieldref'], putfield: ['Fieldref'],
                   invokestatic: ['Methodref'], invokespecial: ['Methodref'], invokevirtual: ['Methodref'],
                   invokeinterface: ['InterfaceMethodref'], new: ['Class'], checkcast: ['Class'], instanceof: ['Class'],
                   multianewarray: ['Class'], invokedynamic: ['InvokeDynamic'], anewarray: ['Class'] };
      for (i = 0; i < frames.length; i++) {
        // 结构性前置：cp 写成单个对象（少了中括号）时 merge 的 `for (c < item.cp.length)` 一步都不走，
        // 这一格常量池就静默消失了 —— 先按数组卡住，不然后面的引用检查全是空的。
        var cs5f = arr(frames[i].mt && frames[i].mt.classes);
        for (j = 0; j < cs5f.length; j++)
          assert(cs5f[j].cp === undefined || Object.prototype.toString.call(cs5f[j].cp) === '[object Array]',
            'V5 帧 ' + i + '：mt.classes[' + cs5f[j].name + '].cp 不是数组（实得 ' + typeof cs5f[j].cp + '），merge 会整格丢掉');
        var f5 = frames[i].src || {};
        var fr5 = topFrameOf(ST[i]);
        if (!fr5 || !fr5.cpRef) continue;
        if (f5.kind !== 'java' && f5.kind !== 'byte') continue;
        var idx = String(fr5.cpRef).replace(/^#/, '');
        if (!/^\d+$/.test(idx)) continue;
        var e5 = entryOf(f5.cls) || entryOf(ST[i].mt.currentClass);
        if (e5 && !e5.cp) e5 = null;
        var cp = cpOf(e5, idx);
        if (!cp) {
          var hand = null, cs5 = ST[i].mt.classes;
          for (j = 0; j < cs5.length; j++) if (cs5[j].name === (f5.cls || ST[i].mt.currentClass)) { cp = cpOf(cs5[j], idx); hand = cp; }
          assert(!!cp, 'V5 帧 ' + i + '：常量池 #' + idx + ' 在 ' + (f5.cls || ST[i].mt.currentClass || '?') + ' 的实测 CP 表里查不到');
          void hand;
          continue;
        }
        var M5 = e5 && methodOf(e5, f5.method, 'V5', i), ins5 = M5 && instrOf(M5, f5.bci);
        if (!ins5 || !WANT[ins5.op]) continue;
        assert(WANT[ins5.op].indexOf(cp.kind) >= 0,
          'V5 帧 ' + i + '：' + ins5.op + ' 引用 #' + idx + '，其 kind=' + cp.kind + '，应为 ' + WANT[ins5.op].join('/'));
      }
    }

    // ---- V6 maps 回查实测 + 不重叠 ----
    if (!hasFacts()) { G.V6 = 'SKIP'; skip('V6', 'js/data/facts.js 的 proc.maps 未就绪'); }
    else {
      G.V6 = 'PASS';
      for (i = 0; i < frames.length; i++) {
        if (!frames[i].maps || !frames[i].maps.upsert) continue;
        var ups = frames[i].maps.upsert;
        for (j = 0; j < ups.length; j++) {
          var sg = ups[j], found = null, v;
          for (v = 0; v < FACTS.proc.maps.length; v++) {
            var fm = FACTS.proc.maps[v];
            if (fm.name !== sg.name && fm.path !== sg.name) continue;
            if (!sg.perm || !fm.perm || fm.perm === sg.perm) { found = fm; break; }
          }
          assert(!!found, 'V6 帧 ' + i + '：段 ' + sg.name + ' ' + sg.perm + ' 在 facts.proc.maps 里回查不到');
          if (found && sg.off !== undefined && found.off !== undefined)
            assert(Math.abs(found.off - sg.off) <= 0x200000,
              'V6 帧 ' + i + '：段 ' + sg.name + ' 偏移 0x' + sg.off.toString(16) + ' 与实测 0x' + found.off.toString(16) + ' 差超一页');
        }
      }
      for (i = 0; i < ST.length; i++) {
        var ms = ST[i].maps.mappings;
        for (var x = 0; x < ms.length; x++) {
          if (ms[x].perm === '---p') continue;
          for (var y = x + 1; y < ms.length; y++) {
            if (ms[y].perm === '---p') continue;
            var a1 = ms[x].off || 0, a2 = a1 + ms[x].sizeKb * 1024, b1 = ms[y].off || 0, b2 = b1 + ms[y].sizeKb * 1024;
            assert(!(a1 < b2 && b1 < a2) || ms[x].name === ms[y].name,
              'V6 帧 ' + i + '：' + ms[x].name + '(' + ms[x].perm + ') 与 ' + ms[y].name + '(' + ms[y].perm + ') 地址重叠');
          }
        }
      }
    }

    // ---- V7 枚举与必填 ----
    G.V7 = 'PASS';
    var SRC_KIND = ['java', 'byte', 'native', 'cpp', 'os'];
    var TSTATE = ['NEW', 'RUNNABLE', 'BLOCKED', 'WAITING', 'TIMED_WAITING', 'NATIVE', 'TERMINATED'];
    for (i = 0; i < frames.length; i++) {
      var f7 = frames[i], st7 = ST[i];
      assert([null, 'phys', 'maps', 'jvm', 'term'].indexOf(st7.focus) >= 0, 'V7 帧 ' + i + '：focus=' + st7.focus);
      assert(['verified', 'inferred', 'demo'].indexOf(st7.tag) >= 0, 'V7 帧 ' + i + '：tag=' + st7.tag);
      assert(['jvms', 'hotspot', 'os'].indexOf(st7.layer) >= 0, 'V7 帧 ' + i + '：layer=' + st7.layer);
      assert(['all', 'focus'].indexOf(st7.mapsWindow) >= 0, 'V7 帧 ' + i + '：mapsWindow=' + st7.mapsWindow);
      if (f7.src && f7.src.kind) assert(SRC_KIND.indexOf(f7.src.kind) >= 0, 'V7 帧 ' + i + '：src.kind=' + f7.src.kind);
      if (f7.pc && f7.pc.kind) assert(['java', 'native', 'vm'].indexOf(f7.pc.kind) >= 0, 'V7 帧 ' + i + '：pc.kind=' + f7.pc.kind);
      var tu = (f7.threads && f7.threads.upsert) || [];
      for (j = 0; j < tu.length; j++) {
        assert(TSTATE.indexOf(tu[j].state) >= 0, 'V7 帧 ' + i + '：Thread.state=' + tu[j].state);
        if (tu[j].kind) assert(['java', 'vm', 'gc', 'compiler', 'native'].indexOf(tu[j].kind) >= 0, 'V7 帧 ' + i + '：Thread.kind=' + tu[j].kind);
      }
      assert(!!f7.what, 'V7 帧 ' + i + '：缺 what');
      assert(!!f7.next, 'V7 帧 ' + i + '：缺 next（NOTE 的「↦ 下一步」）');
      assert(!!f7.cite, 'V7 帧 ' + i + '：缺 cite');
      if (f7.anchor || f7.tag === 'inferred' || f7.tag === 'demo') assert(!!f7.why, 'V7 帧 ' + i + '：锚点/推演/演示帧缺 why');
    }

    // ---- V8 线程三件套 1:1:1 ----
    G.V8 = 'PASS';
    for (i = 0; i < ST.length; i++) {
      var st8 = ST[i], th, fr8;
      for (j = 0; j < st8.threads.length; j++) {
        th = st8.threads[j];
        assert(!!th.state, 'V8 帧 ' + i + '：线程 ' + th.tid + ' 没有 state');
        if (th.kind !== 'java') continue;
        assert(!!th.stackBase, 'V8 帧 ' + i + '：java 线程 ' + th.tid + ' 缺 stackBase');
        assert(!!th.pc, 'V8 帧 ' + i + '：java 线程 ' + th.tid + ' 缺 pc');
        for (var ff = 0; ff < (th.frames || []).length; ff++) {
          fr8 = th.frames[ff];
          assert(!!fr8.klass && !!fr8.method, 'V8 帧 ' + i + '：' + th.tid + ' 第 ' + ff + ' 帧缺 klass/method');
          assert(fr8.locals !== undefined && fr8.operands !== undefined,
            'V8 帧 ' + i + '：' + th.tid + ' 第 ' + ff + ' 帧缺 locals/operands（JVMS §2.6 两者都有）');
        }
        if (th.state === 'NATIVE') {
          assert(th.pc && th.pc.kind === 'native', 'V8 帧 ' + i + '：' + th.tid + ' 是 NATIVE 但 pc.kind=' + (th.pc && th.pc.kind));
          assert((th.nativeFrames || []).length >= 1, 'V8 帧 ' + i + '：' + th.tid + ' NATIVE 却没有 nativeFrames');
        }
      }
      if (st8.currentThread && st8.threads.length) {
        var ok8 = false;
        for (j = 0; j < st8.threads.length; j++) if (st8.threads[j].tid === st8.currentThread) ok8 = true;
        assert(ok8, 'V8 帧 ' + i + '：currentThread=' + st8.currentThread + ' 在 threads 里查不到');
      }
    }

    // ---- V9 堆自洽 + used 单调（场景内）----
    G.V9 = 'PASS';
    var lastUsed = {};
    var ov = {}, ovPairs = 0, ovFrames = 0;
    for (i = 0; i < ST.length; i++) {
      var hp = ST[i].heap, sc9 = ST[i].scene;
      if (!hp.size) { lastUsed[sc9] = 0; continue; }
      var regions = {};
      var hits = 0;
      for (var oi = 0; oi < hp.objs.length; oi++) {
        var o9 = hp.objs[oi], sum = 0, li;
        for (li = 0; li < (o9.layout || []).length; li++) sum += o9.layout[li].sz;
        if (hp.regionSize > 0 && o9.gen) {
          var startRegion = Math.floor((o9.addr - hp.base) / hp.regionSize);
          var lastRegion = Math.floor((o9.addr + o9.size - 1 - hp.base) / hp.regionSize);
          for (var region = startRegion; region <= lastRegion; region++) {
            assert(!regions[region] || regions[region] === o9.gen,
              'V9 帧 ' + i + '：G1 区域 ' + region + ' 混放 ' + regions[region] + ' 与 ' + o9.gen);
            regions[region] = o9.gen;
          }
        }
        assert(o9.addr % 8 === 0, 'V9 帧 ' + i + '：对象地址 0x' + o9.addr.toString(16) + ' 未 8 字节对齐');
        assert(o9.addr >= hp.base && o9.addr + o9.size <= hp.base + hp.size,
          'V9 帧 ' + i + '：对象 0x' + o9.addr.toString(16) + '+' + o9.size + ' 出了堆范围');
        assert(o9.size === sum, 'V9 帧 ' + i + '：' + o9.cls + ' size=' + o9.size + ' 但 layout 之和=' + sum);
        if (FACTS && FACTS.objSizes && FACTS.objSizes[o9.cls] !== undefined)
          assert(FACTS.objSizes[o9.cls] === o9.size || ST[i].tag === 'inferred',
            'V9 帧 ' + i + '：' + o9.cls + ' 实测 ' + FACTS.objSizes[o9.cls] + 'B，帧里 ' + o9.size + 'B 且未标 inferred');
        // 两两不重叠：size 是 facts 的实测值，地址就必须按 size 推进；只查对齐/范围/Σlayout 三条
        // 抓不到"240B 的 Thread 摆在 24B 步长上"这类自相矛盾（评审 A3 A-01 / A5 M09）。
        for (var oj = oi + 1; oj < hp.objs.length; oj++) {
          var q9 = hp.objs[oj];
          if (q9.addr === o9.addr) continue;               // 同址是 upsert 覆盖后的同一格，不算重叠
          if (Math.max(o9.addr, q9.addr) < Math.min(o9.addr + o9.size, q9.addr + q9.size)) {
            var k9 = '0x' + o9.addr.toString(16) + '(' + o9.cls + ':' + o9.size + ') ⇄ 0x'
                   + q9.addr.toString(16) + '(' + q9.cls + ':' + q9.size + ')';
            if (!ov[k9]) ov[k9] = { n: 0, first: i };
            ov[k9].n++; hits++;
          }
        }
      }
      ovPairs += hits;
      if (hits) ovFrames++;
      var prev = lastUsed[sc9];
      if (prev !== undefined && hp.used < prev)
        assert(!!(frames[i].heap && frames[i].heap.gc),
          'V9 帧 ' + i + '：heap.used 从 ' + prev + ' 降到 ' + hp.used + '，但帧里没有 gc 标记（规则 8）');
      lastUsed[sc9] = Math.max(hp.used, prev || 0);
    }
    var ovKeys = Object.keys(ov);
    if (ovKeys.length) {
      assert(false, 'V9 帧内堆对象两两重叠：' + ovKeys.length + ' 对地址、' + ovPairs + ' 次、影响 '
        + ovFrames + ' 帧 —— ' + ovKeys.slice(0, 8).map(function (k) {
          return k + '@帧' + ov[k].first + '(×' + ov[k].n + ')';
        }).join(' ；') + (ovKeys.length > 8 ? ' …' : ''));
    } else {
      note('V9 堆重叠：' + ST.length + ' 帧逐帧两两求交，0 对重叠');
    }

    // ---- V9 TLAB 水位（口径 = 每条线程一份 TLAB，见 spec:design §十三 未收口 ⑤ 的拍板）----
    // 因此**不**断言"所有对象都在 top 之下"：水位之上允许有别的线程或非 TLAB 分配的存量对象。
    // 该断的是两件与口径无关的事：① 水位落在堆区间内；② 同一条线程的 patch 序列不许回退
    //（回退只有换线程或 GC 才成立，S1/S3 各有一处是当年把别人的分配记到了 main 头上）。
    var tlabLast = {}, tlabBack = [], tlabBad = [], tlabPatched = 0, aboveN = 0, aboveFrames = 0;
    for (var i9b = 0; i9b < ST.length; i9b++) {
      var s9b = ST[i9b], hp9b = s9b.heap || {}, tl9b = hp9b.tlab || {};
      var fTl = frames[i9b].heap && frames[i9b].heap.tlab;      // 只有帧自己 patch 了 top 才算一次"换水位"
      if (tl9b.top) {
        if (!(hp9b.base <= tl9b.top && (!tl9b.end || (tl9b.top <= tl9b.end && tl9b.end <= hp9b.base + hp9b.size)))) tlabBad.push(i9b + ' top=' + tl9b.top);
        if (fTl && fTl.top !== undefined) {
          tlabPatched++;
          var kk9b = s9b.scene + '::' + ((frames[i9b].pc && frames[i9b].pc.thread) || '-'), pv9b = tlabLast[kk9b];
          if (pv9b !== undefined && tl9b.top < pv9b) {
            tlabBack.push(kk9b + ' 步' + tlabLast[kk9b + '.no'] + '(' + pv9b + ')→步' + i9b + '(' + tl9b.top + ')');
          }
          if (pv9b === undefined || tl9b.top >= pv9b) { tlabLast[kk9b] = tl9b.top; tlabLast[kk9b + '.no'] = i9b; }
        }
      }
      var ov9b = 0;
      for (var j9b = 0; j9b < (hp9b.objs || []).length; j9b++) {
        var ob9b = hp9b.objs[j9b];
        if (tl9b.top && ob9b.addr + ob9b.size > tl9b.top) ov9b++;
      }
      if (ov9b) { aboveN += ov9b; aboveFrames++; }
    }
    assert(!tlabBad.length, 'V9 TLAB 水位出界（必须在 [base, end] 内）：' + tlabBad.slice(0, 6).join(' , '));
    assert(!tlabBack.length, 'V9 同一条线程的 TLAB 水位回退 ' + tlabBack.length + ' 处：' + tlabBack.join(' ；') +
      ' —— 换线程或 GC 才允许回退；若确实是本帧换线程，请把这一帧的 tlab patch 挪到那条线程的帧上');
    note('V9 TLAB：' + tlabPatched + ' 次带 top 的 patch、按 (场景::线程) 分组 0 次回退；' +
      aboveFrames + ' 帧（累计 ' + aboveN + ' 格）水位之上另有对象 —— 按"TLAB 每线程一份"的口径合法（别的线程 / 解析期非 TLAB 分配，spec:design §十三 未收口 ⑤ 已拍板），面板那行已写明');

    // ---- V10 锚点完整性 ----
    // 同场景内的锚点：三条通道（threads / heap.objs / maps.mappings）全查，零豁免。
    // 跨场景的锚点：只豁免 heap.objs 一条，且必须是下面这张**闭合白名单**里登记过的边界 ——
    //   豁免理由：一个场景 = 另一次独立的 `java` 运行（spec:design §五"场景 2–4 从 JVM 已就绪起步，
    //   不重放启动链"），上一个场景那个程序（Hello / Shapes / Multi）连同它在 TLAB 里分配的对象
    //   在这次运行里根本不存在；facts 只测了 -Xms64m -Xmx64m 的公共底图，没有任何跨程序的堆快照，
    //   所以既不许要求锚点"把它们端过来"，也不许要求它们写 dropAddrs（那等于凭记忆手打上一场景的格）。
    //   threads / mappings 凭什么不豁免：VM 级线程清单与地址空间段表是"任何一次同参数运行都有"的
    //   实测事实（facts.threads.atMain / facts.proc.maps），锚点少端一条就是画漏 —— 历史上 S2/S3 的
    //   锚点正是靠"跨场景一律跳过"静默丢了 4 条 G1 线程，而 scenes.js 的 READY 底图里明明该有它们。
    //   白名单外的任何跨场景消失都算失败；被豁免掉的数量逐界报进 note，不许变成静默的洞。
    G.V10 = 'PASS';
    var RESEED_EXEMPT = {
      'startup→shapes': 'S1 停在 Hello 退出、S2 重新起一个 JVM 跑 Shapes：Hello 的 args 数组与 ldc 常量的 String 格子不属于 S2 那次运行',
      'shapes→multi'  : 'S2 的 Shape[]/Circle/Square 与拼接串只存在于 Shapes 那次运行，S3 的锚点按 facts 底图重新播种',
      'multi→jni'     : 'S3 的 LOCK/lambda/Thread 对象与 w1/w2 的栈帧只属于 Multi 那次运行，S4 重新播种'
    };
    var reseedSeen = {}, reseedLines = [];
    for (i = 1; i < frames.length; i++) {
      if (!frames[i].anchor) continue;
      var cross = frames[i].scene !== frames[i - 1].scene;
      var bk = frames[i - 1].scene + '→' + frames[i].scene;
      var exemptObjs = cross && !!RESEED_EXEMPT[bk];
      if (cross) { reseedSeen[bk] = 1; }
      var before = ST[i - 1], after = ST[i], fr10 = frames[i];
      var dT = (fr10.threads && fr10.threads.drop) || [];
      for (j = 0; j < before.threads.length; j++) {
        var tid = before.threads[j].tid, still = false, k;
        for (k = 0; k < after.threads.length; k++) if (after.threads[k].tid === tid) still = true;
        assert(still || dT.indexOf(tid) >= 0, 'V10 帧 ' + i + (cross ? '（跨场景 ' + frames[i - 1].scene + '→' + frames[i].scene + '）' : '') +
          '：线程 ' + tid + ' 在锚点里消失且没显式 drop' + (cross ? ' —— VM 级线程清单来自 facts.threads.atMain，跨场景同样要整张端上' : ''));
      }
      var dO = (fr10.heap && fr10.heap.dropAddrs) || [];
      var lostN = 0, lostA = [];
      for (j = 0; j < before.heap.objs.length; j++) {
        var addr = before.heap.objs[j].addr, still2 = false;
        for (k = 0; k < after.heap.objs.length; k++) if (after.heap.objs[k].addr === addr) still2 = true;
        if (still2 || dO.indexOf(addr) >= 0) continue;
        lostN++; lostA.push('0x' + addr.toString(16) + '(' + before.heap.objs[j].cls + ')');
        if (!exemptObjs)
          assert(false, 'V10 帧 ' + i + '：堆对象 0x' + addr.toString(16) + ' 在锚点里消失且没显式 dropAddrs' +
            (cross ? '（跨场景边界 ' + bk + ' 不在 RESEED_EXEMPT 白名单里）' : ''));
      }
      if (cross) {
        assert(!!RESEED_EXEMPT[bk], 'V10 帧 ' + i + '：跨场景锚点 ' + bk + ' 没有登记在 RESEED_EXEMPT 白名单里 —— ' +
          '新增场景要先把豁免理由写进那张表，不许靠"跨场景一律跳过"把堆对象的丢失静默吞掉');
        // 正向完整性：只查"上一帧有的这帧也得有"，遇到"上一个场景也漏了"就看不见，
        // 所以再要一条与历史无关的绝对断言 —— 跨场景锚点必须整张端上 VM 级线程。
        var needVM = (JVM.VM_THREAD_TIDS || []), haveVM = {}, z10;
        for (z10 = 0; z10 < after.threads.length; z10++) haveVM[after.threads[z10].tid] = 1;
        var missVM = needVM.filter(function (t) { return !haveVM[t]; });
        assert(!missVM.length, 'V10 帧 ' + i + '：' + bk + ' 的锚点没端全 VM 级线程，缺 ' + missVM.join('/') +
          ' —— 一次 -Xms64m -Xmx64m 的 HotSpot 台上有这 6 条（facts.threads.atMain 里 kind:vm 的 7 行之上屏的 6 条，VM Periodic Task Thread 不画，' +
          '清单见 scenes.js 的 JVM.VM_THREAD_TIDS');
        reseedLines.push(bk + ' 豁免堆对象 ' + lostN + ' 格' + (lostN ? '（' + lostA.slice(0, 4).join(' ') + (lostN > 4 ? '…' : '') + '）' : '') +
          '；理由：' + RESEED_EXEMPT[bk]);
      }
      var dM = (fr10.maps && fr10.maps.drop) || [];
      for (j = 0; j < before.maps.mappings.length; j++) {
        var g = before.maps.mappings[j], kk = g.name + '#' + g.perm, still3 = false;
        for (k = 0; k < after.maps.mappings.length; k++)
          if (after.maps.mappings[k].name + '#' + after.maps.mappings[k].perm === kk) still3 = true;
        assert(still3 || dM.indexOf(kk) >= 0 || dM.indexOf(g.name) >= 0, 'V10 帧 ' + i + (cross ? '（跨场景）' : '') +
          '：段 ' + kk + ' 在锚点里消失且没显式 drop —— 地址空间底图来自 facts.proc.maps，跨场景同样要整张端上');
      }
    }
    var unSeen = Object.keys(RESEED_EXEMPT).filter(function (x) { return !reseedSeen[x]; });
    assert(!unSeen.length, 'V10：RESEED_EXEMPT 白名单里的这些跨场景边界实际不存在（帧表改了场景顺序或删了场景）：' +
      unSeen.join(' ') + ' —— 豁免条目不许留着当僵尸口子');
    note('V10 跨场景豁免（只豁免堆对象，逐界报数）：' + reseedLines.join(' | ') +
      '；threads / mappings 两通道跨场景不豁免');

    // ---- V11 关键实值抽查（结构断言查不出的那一类：数字本身对不对）----
    // 每条都从 facts.js / sources.js 读出基准值再比，帧里写死的数字一律不接受为基准。
    G.V11 = 'PASS';
    var ran = [];
    function v11(name, ok, msg) { ran.push(name + (ok ? ' ✓' : ' ✗')); assert(ok, msg); }

    // (1) 步 0：堆还没预留，地址空间里只有 execve 那一刻该有的段
    (function () {
      var s0 = ST[0], bad = [], i0;
      v11('步0 堆为空', s0.heap.size === 0 && s0.heap.regionSize === 0 && s0.heap.used === 0 && !s0.heap.objs.length,
        'V11 步 0：heap 应为 size=0 regionSize=0 used=0 objs=0，实得 size=' + s0.heap.size +
        ' regionSize=' + s0.heap.regionSize + ' used=' + s0.heap.used + ' objs=' + s0.heap.objs.length);
      // HotSpot 建起来的东西此刻一条都不许有（libjvm 还没 dlopen，堆/Metaspace/CodeCache 都还没 mmap）
      var NOT_YET = ['libjvm.so', 'libjli.so', 'heap (anon)', 'code (anon)', 'metaspace (anon)', 'class (anon)',
                     'thread (anon)', 'modules', 'classes.jsa', '[heap]', 'libjnidemo.so', 'libjava.so', 'libnet.so',
                     'libnio.so', 'libjsvml.so', 'anon'];
      var names0 = {}, measured0 = (FACTS && FACTS.proc && FACTS.proc.maps) || [], unm = [];
      for (i0 = 0; i0 < s0.maps.mappings.length; i0++) {
        var m0 = s0.maps.mappings[i0];
        names0[m0.name] = 1;
        if (NOT_YET.indexOf(m0.name) >= 0) bad.push(m0.name + '(' + m0.perm + ')');
        var hit = false, q;
        for (q = 0; q < measured0.length; q++) if (measured0[q].name === m0.name) hit = true;
        if (!hit) unm.push(m0.name);
      }
      v11('步0 maps 只含 launcher 期实测段', !bad.length && !unm.length && !!names0.java && !!names0['[stack]'],
        'V11 步 0：maps 段共 ' + s0.maps.mappings.length + ' 条 —— ' +
        (bad.length ? '此刻还不该有的段：' + bad.join(' ') + '；' : '') +
        (unm.length ? 'facts.proc.maps 里回查不到的段：' + unm.join(' ') + '；' : '') +
        (!names0.java ? '缺 java 本体段；' : '') + (!names0['[stack]'] ? '缺 [stack]；' : '') +
        '实得段名：' + s0.maps.mappings.map(function (m) { return m.name + '#' + m.perm; }).join(' '));
    })();

    // (2) 首个把堆抬起的帧：size / regionSize 必须等于 facts.heap 的实测值（-Xms64m -Xmx64m）
    (function () {
      if (!hasFacts() || !FACTS.heap) { note('V11 (2) 首个堆预留帧：facts.heap 未就绪，未查'); return; }
      var hno = -1, i2;
      for (i2 = 0; i2 < ST.length; i2++) if (ST[i2].heap.size > 0) { hno = i2; break; }
      if (hno < 0) { v11('首个堆预留帧', false, 'V11：没有任何一帧把 heap.size 从 0 抬起来（Universe::initialize_heap 那一帧丢了）'); return; }
      var hh = ST[hno].heap, FH = FACTS.heap;
      v11('首个堆预留帧(步 ' + hno + ') size/regionSize',
        hh.size === FH.sizeBytes && hh.regionSize === FH.regionSizeBytes &&
        (FH.regionCountCheck === undefined || hh.size / hh.regionSize === FH.regionCountCheck),
        'V11 帧 ' + hno + '：首个堆预留帧应为 size=' + FH.sizeBytes + ' regionSize=' + FH.regionSizeBytes +
        (FH.regionCountCheck ? '（region ' + FH.regionCountCheck + ' 个）' : '') + '，实得 size=' + hh.size +
        ' regionSize=' + hh.regionSize + '（region ' + (hh.regionSize ? hh.size / hh.regionSize : '?') + ' 个）');
    })();

    // (3) Hello 的 ClassFile 头：帧里写的头部十字段必须等于 sources.js 的 javap 实测值
    (function () {
      if (!hasSources()) { note('V11 (3) Hello 加载帧：sources.js 未就绪，未查'); return; }
      var key = JVM.fileOf('Hello'), HE = key && SOURCES[key], cf = HE && HE.classFile;
      if (!cf) { v11('Hello 加载帧', false, 'V11：sources.js 里没有 Hello 的 classFile，无法抽查头部'); return; }
      var wantCp = (HE.cp || []).length, maxIdx = 0, t;
      for (t = 0; t < (HE.cp || []).length; t++) maxIdx = Math.max(maxIdx, HE.cp[t].idx);
      var found = -1, k3, c3;
      for (k3 = 0; k3 < ST.length; k3++) {
        for (t = 0; t < ST[k3].mt.classes.length; t++) {
          c3 = ST[k3].mt.classes[t];
          if (c3.name === 'Hello' && c3.classBytes !== undefined && c3.cpCount !== undefined) { found = k3; break; }
        }
        if (found >= 0) break;
      }
      if (found < 0) { v11('Hello 加载帧', false, 'V11：找不到任何一帧把 Hello 的 ClassFile 头（classBytes/cpCount）画上堆外——这条抽查没有对象'); return; }
      var cc = ST[found].mt.classes.filter(function (x) { return x.name === 'Hello'; })[0];
      var errs = [];
      if (cc.classBytes !== cf.bytes) errs.push('classBytes ' + cc.classBytes + '≠实测 ' + cf.bytes);
      if (cc.major !== cf.major) errs.push('major ' + cc.major + '≠实测 ' + cf.major);
      if (cc.cpCount !== wantCp || cc.cpCount !== maxIdx) errs.push('cpCount ' + cc.cpCount + '≠实测 cp 项数 ' + wantCp + '（最大编号 #' + maxIdx + '）');
      if (cc.methodsCount !== cf.methodsCount) errs.push('methodsCount ' + cc.methodsCount + '≠实测 ' + cf.methodsCount);
      if (cc.fieldsCount !== cf.fieldsCount) errs.push('fieldsCount ' + cc.fieldsCount + '≠实测 ' + cf.fieldsCount);
      if (cc.access !== undefined && cc.access !== cf.access) errs.push('access ' + cc.access + '≠实测 ' + cf.access);
      if (cc.thisClass !== undefined && cc.thisClass !== cf.thisClass) errs.push('thisClass ' + cc.thisClass + '≠实测 ' + cf.thisClass);
      if (cc.superClass !== undefined && cc.superClass !== cf.superClass) errs.push('superClass ' + cc.superClass + '≠实测 ' + cf.superClass);
      v11('Hello 加载帧(步 ' + found + ') 头部十字段', !errs.length,
        'V11 帧 ' + found + '：Hello 的 ClassFile 头与 sources.js 不符 → ' + errs.join('、') +
        '（实测 bytes=' + cf.bytes + ' major=' + cf.major + ' cp=' + wantCp + '/' + maxIdx +
        ' methods=' + cf.methodsCount + ' fields=' + cf.fieldsCount + '）');
    })();

    // (4) S2：同一调用点的两次 invokevirtual —— 目标 Method* 不同、vtable 槽位必须相同
    (function () {
      var sites = {}, i4, g4, k4;
      function mhead(s) {
        s = String(s);
        var a = s.indexOf('('), b = s.indexOf('（'), c = a < 0 ? b : (b < 0 ? a : Math.min(a, b));
        return (c < 0 ? s : s.slice(0, c)).trim();
      }
      for (i4 = 0; i4 < frames.length; i4++) {
        var p4 = frames[i4].pc || {};
        if (p4.vtableSlot === undefined || p4.vtableSlot === null) continue;
        if (!p4.klass || !p4.method || p4.bci === null || p4.bci === undefined) continue;
        if (p4.klass === 'Shapes' && p4.method === 'print' && p4.bci === 8 && !p4.targets) {
          var recv = ST[i4].threads.filter(function (t) { return t.tid === 'main'; })[0];
          var print = recv && recv.frames[recv.frames.length - 1];
          var args = print && print.operands || [];
          var ref = /@0x([0-9a-f]+)/i.exec((args[args.length - 1] || {}).val || '');
          var actual = ref && ST[i4].heap.objs.find(function (o) { return o.addr === ST[i4].heap.base + parseInt(ref[1], 16); });
          assert(p4.cpRef === '#19' && p4.vtableSlot === 'area' && actual &&
            mhead(p4.target) === actual.cls + '.area', 'V11 帧 ' + i4 + '：area 分派与实际接收者不符');
        }
        k4 = p4.klass + '::' + p4.method + '@' + p4.bci + '@' + (p4.cpRef || '');
        g4 = sites[k4] || (sites[k4] = { no: [], idx: {}, targets: null, pcIdx: p4.vtableSlot });
        g4.no.push(i4);
        g4.idx[p4.vtableSlot] = (g4.idx[p4.vtableSlot] || 0) + 1;
        if (p4.targets) g4.targets = p4.targets;
      }
      var n4 = 0;
      for (k4 in sites) {
        g4 = sites[k4];
        if (!g4.targets) continue;                                  // 单发调用点：没有并排对照，谈不上多态
        n4++;
        var idxs = Object.keys(g4.idx);
        var uniq = Object.keys(g4.targets.reduce(function (o, s) { o[String(s)] = 1; return o; }, {}));
        v11('S2 双分派同槽位 ' + k4, idxs.length === 1,
          'V11：调用点 ' + k4 + '（帧 ' + g4.no.join('/') + '）的两次分派落在不同 vtable 槽位（' + idxs.join('/') +
          '）—— 同一 CP 项的同一槽位才叫多态');
        v11('S2 双分派目标互不相同 ' + k4, uniq.length >= 2,
          'V11 帧 ' + g4.no.join('/') + '：' + k4 + ' 的 pc.targets 给不出两个互不相同的目标，实得 ' + JSON.stringify(g4.targets));
        // 对照帧写的每个「方法 @步N」都必须与那一帧的 pc.target / vtableSlot 对得上
        // （方法名比到左括号为止：帧里 descriptor 有写 `Ljava/lang/String;` 也有写 `String` 的，比全串只会逼填帧的人统一写法）
        g4.targets.forEach(function (s) {
          var mm = /(.*)\s*@步(\d+)\s*$/.exec(String(s));
          if (!mm) { assert(false, 'V11：' + k4 + ' 的 pc.targets 项「' + s + '」没写 @步N，无法回查'); return; }
          var no4 = Number(mm[2]), p = frames[no4] && frames[no4].pc;
          if (!p) { assert(false, 'V11：' + k4 + ' 的 pc.targets 指向步 ' + no4 + '，那一帧不存在'); return; }
          assert(typeof p.target === 'string' && (p.target.indexOf(mm[1]) === 0 || mhead(p.target) === mhead(mm[1])),
            'V11 帧 ' + no4 + '：对照帧（' + k4 + '）说这一步分派到「' + mm[1] + '」，那一帧的 pc.target 实为「' + p.target + '」');
          assert(p.vtableSlot === g4.pcIdx, 'V11 帧 ' + no4 + '：vtable 槽位 ' + p.vtableSlot + ' 与对照帧的 ' + g4.pcIdx + ' 不符');
        });
      }
      v11('S2 有可查的双分派对照帧', n4 > 0,
        'V11：全表没有任何一帧带 pc.targets + vtableSlot，"两次 invokevirtual 目标不同、槽位相同"这条无从抽查');
    })();

    // (5) S3：w1 / w2 的 stackBase 必须互不相同，且等于 facts.threads 的实测栈顶
    (function () {
      var W = (FACTS && FACTS.threads && FACTS.threads.multiWorkersFromThrLog) || [];
      var seen = {}, i5, j5;
      for (i5 = 0; i5 < frames.length; i5++) {
        var tu5 = (frames[i5].threads && frames[i5].threads.upsert) || [];
        for (j5 = 0; j5 < tu5.length; j5++) {
          var t5 = tu5[j5];
          if (!t5 || !t5.name || t5.stackBase === undefined) continue;
          var rec = seen[t5.name] || (seen[t5.name] = { base: {}, kb: {}, no: [] });
          rec.base[t5.stackBase] = (rec.base[t5.stackBase] || 0) + 1;
          if (t5.stackKb !== undefined) rec.kb[t5.stackKb] = 1;
          if (rec.no.length < 3) rec.no.push(i5);
        }
      }
      var w1 = seen.w1, w2 = seen.w2;
      if (!w1 || !w2) { v11('S3 w1/w2 stackBase', false, 'V11：帧里找不到 w1 / w2 的 stackBase（seen=' + Object.keys(seen).join('/') + '）'); return; }
      var b1 = Object.keys(w1.base), b2 = Object.keys(w2.base);
      v11('S3 w1/w2 stackBase 互不相同', b1.length === 1 && b2.length === 1 && b1[0] !== b2[0],
        'V11：w1 的 stackBase 取值 {' + b1.join(',') + '}（首见于帧 ' + w1.no.join('/') + '），w2 取值 {' + b2.join(',') +
        '}（首见于帧 ' + w2.no.join('/') + '）—— 每条线程一段私有栈，同名线程的 stackBase 必须唯一且两两不同');
      if (W.length) {
        W.forEach(function (w) {
          var rec = seen[w.name];
          if (!rec) { assert(false, 'V11：facts.threads 实测有工作线程 ' + w.name + '，帧里没有它'); return; }
          var got = Object.keys(rec.base);
          assert(got.length === 1 && Number(got[0]) === parseInt(w.stackHi, 16),
            'V11：' + w.name + ' 的 stackBase 应为 thr.log 实测栈顶 ' + w.stackHi + '，实得 ' + got.map(function (x) { return '0x' + Number(x).toString(16); }).join('/'));
          Object.keys(rec.kb).forEach(function (kb) {
            assert(!w.stackKb || Number(kb) === w.stackKb, 'V11：' + w.name + ' 的 stackKb=' + kb + ' 与实测 ' + w.stackKb + ' 不符');
          });
        });
        v11('S3 w1/w2 stackBase == thr.log 实测', true, '');
      } else note('V11 (5)：facts.threads.multiWorkersFromThrLog 未就绪，只查了两条栈不同、没查实测值');
    })();

    // (6) S4：JNI 函数表索引必须等于 facts.jniTable 实测（由 jni.h 成员顺序数出来）
    (function () {
      var JT = FACTS && FACTS.jniTable, list = (JT && JT.list) || [], byName = (JT && JT.byName) || {};
      var n6 = 0, i6, j6;
      for (i6 = 0; i6 < frames.length; i6++) {
        var pools6 = [(frames[i6].pc || {})];
        var tu6 = (frames[i6].threads && frames[i6].threads.upsert) || [];
        for (j6 = 0; j6 < tu6.length; j6++) pools6.push(tu6[j6].pc || {});
        pools6.forEach(function (p) {
          var tb = p.table;
          if (!tb || tb.index === undefined) return;
          n6++;
          if (!JT) { assert(false, 'V11 帧 ' + i6 + '：帧写了 JNI 表索引 ' + tb.index + '，但 facts.jniTable 未就绪'); return; }
          assert(byName[tb.name] === tb.index,
            'V11 帧 ' + i6 + '：(*env)->' + tb.name + ' 的表索引应为 facts.jniTable.byName=' + byName[tb.name] + '，帧里写 ' + tb.index);
          assert(!tb.name || !list[tb.index] || list[tb.index].name === tb.name,
            'V11 帧 ' + i6 + '：表第 ' + tb.index + ' 项在 facts.jniTable.list 里是 ' + (list[tb.index] || {}).name + '，不是 ' + tb.name);
          if (tb.byteOffset !== undefined && JT.entrySizeBytes)
            assert(tb.byteOffset === tb.index * JT.entrySizeBytes,
              'V11 帧 ' + i6 + '：' + tb.name + ' 的字节偏移应为 ' + tb.index + '×' + JT.entrySizeBytes + '=' + (tb.index * JT.entrySizeBytes) + '，帧里写 ' + tb.byteOffset);
        });
      }
      v11('S4 JNI 表索引抽查(' + n6 + ' 处)', n6 > 0 && !!byName.GetStringUTFChars,
        'V11：全表只有 ' + n6 + ' 处写了 pc.table{index,name}；facts.jniTable.byName.GetStringUTFChars=' +
        (JT ? byName.GetStringUTFChars : 'facts 未就绪') + '（NewStringUTF=' + (JT ? byName.NewStringUTF : '?') +
        '、ThrowNew=' + (JT ? byName.ThrowNew : '?') + '、FindClass=' + (JT ? byName.FindClass : '?') +
        '、GetVersion=' + (JT ? byName.GetVersion : '?') + '）—— 一处都没有就说明 S4 没在查这张表');
      // 上面那条比的是"帧里的 index ← facts 算出来的"，两边同源、抓不到错（评审 A5：结构性无效）。
      // 真正会写错的是散文里手抄的那个数字（"函数表实测第 169 项"、"env->functions[215]"），
      // 所以再拿名字附近的手写数字与 facts 对一次账。
      if (!JT) return;
      var ALT = Object.keys(byName).sort(function (a, b) { return b.length - a.length; }).join('|');
      if (!ALT) return;
      var N = '(\\d{1,3})', GAP = '[^。；、，\\n）（]{0,40}?';   // 不许跨过顿号/括号：否则「第 4 项、FindClass」会被错配成一对
      var RES = [[new RegExp('第\\s*' + N + '\\s*项' + GAP + '\\b(' + ALT + ')\\b', 'g'), 1, 2],
                 [new RegExp('\\b(' + ALT + ')\\b' + GAP + '第\\s*' + N + '\\s*项', 'g'), 2, 1],
                 [new RegExp('functions\\[' + N + '\\]' + GAP + '\\b(' + ALT + ')\\b', 'g'), 1, 2],
                 [new RegExp('\\b(' + ALT + ')\\b' + GAP + 'functions\\[' + N + '\\]', 'g'), 2, 1]];
      var proseN = 0, proseBad = [];
      for (i6 = 0; i6 < frames.length; i6++) {
        var body6 = [frames[i6].what, frames[i6].why, frames[i6].cite, frames[i6].next].join('\n');
        RES.forEach(function (R) {
          var m; R[0].lastIndex = 0;
          while ((m = R[0].exec(body6))) {
            proseN++;
            if (byName[m[R[2]]] !== +m[R[1]])
              proseBad.push('帧 ' + i6 + '「' + String(m[0]).replace(/\s+/g, ' ').slice(0, 46) + '」手写 ' +
                m[R[1]] + '，facts.jniTable.byName.' + m[R[2]] + ' 实测 ' + byName[m[R[2]]]);
          }
        });
      }
      v11('S4 JNI 表号与散文对账（' + proseN + ' 处「第 N 项 / functions[N]」）', !proseBad.length,
        'V11：散文里手抄的 JNI 表号与 facts 不符 → ' + proseBad.slice(0, 5).join(' ；'));
    })();

    // (7) demo 帧（编出来的交错时序）只允许出现在 s3-inter
    var demoOut = [];
    for (i = 0; i < frames.length; i++) if (frames[i].tag === 'demo' && frames[i].phase !== 's3-inter') demoOut.push(i + '(' + frames[i].phase + ')');
    var demoN = 0;
    for (i = 0; i < frames.length; i++) if (frames[i].tag === 'demo') demoN++;
    v11('demo 帧只在 s3-inter（共 ' + demoN + ' 帧）', !demoOut.length,
      'V11：demo 帧出现在 s3-inter 之外 → ' + demoOut.join(' '));

    // (8) 四个场景末帧的控制台文本：期望值全部从实测数据里读，不许在 verify 里手打输出
    (function () {
      var want = {};   // key → { items: [...], mode: 'exact' | 'lastline' | 'contains', why: '基准出处' }
      var RN = FACTS && FACTS.run || {};
      var pools = FACTS && FACTS._provenance && FACTS._provenance.pools && FACTS._provenance.pools.out;
      // S1/S2/S3 三条基准现在都来自 facts.run —— 那是 stage 7 在 Linux 侧真跑 Hello/Shapes/Multi
      // 抓的 stdout（Multi 跑三遍且抽取时断言一致）。此前 shapes 只能用 sources.js 的 CP 字符串片段、
      // multi 只能用帧内自己写的 counter 终值（自我循环，评审 A5 的 M26 就是这么活的）。
      if (RN.hello) want.startup = { items: [RN.hello.stdout], mode: 'exact', why: 'facts.run.hello（`java … Hello` 实测 stdout，exit ' + RN.hello.exit + '）' };
      else if (pools) want.startup = { items: [pools.split('\n')[0]], mode: 'exact', why: 'facts._provenance.pools.out 的第一行（Hold Hello 那次运行的真 stdout）' };
      if (FACTS && FACTS.so && FACTS.so.loadLibraryRun && FACTS.so.loadLibraryRun.stdoutTrimmed)
        want.jni = { items: [FACTS.so.loadLibraryRun.stdoutTrimmed], mode: 'exact', why: 'facts.so.loadLibraryRun.stdoutTrimmed（编出 .so 后真跑 JniDemo 抓的 stdout）' };
      //  S2 兜底（facts.run 缺席时）：退到 sources.js 里那几个类的 CP String 常量（去掉 invokedynamic 拼接串的 \u0001 占位）
      var frags = {};
      ['Shapes.java', 'Shapes$Shape.java', 'Shapes$Circle.java', 'Shapes$Square.java'].forEach(function (k) {
        var e = SOURCES && SOURCES[k];
        ((e && e.cp) || []).forEach(function (c) {
          if (c.kind !== 'String') return;
          var s = /\/\/\s*(.*)$/.exec(c.text || '');
          if (!s) return;
          String(s[1]).split(/\u0001|\\u0001/).forEach(function (frag) { if (frag.length >= 2) frags[frag] = 1; });
        });
      });
      if (RN.shapes && RN.shapes.stdout) want.shapes = { items: [RN.shapes.stdout], mode: 'exact', why: 'facts.run.shapes（`java … Shapes` 实测 stdout，exit ' + RN.shapes.exit + '）' };
      else if (Object.keys(frags).length) want.shapes = { items: Object.keys(frags), mode: 'contains', why: '（兜底）sources.js 里 Shapes 四个类的 CP String 常量 —— facts.run 缺席，没有真跑的 stdout' };
      //  S3 控制台末行是 println(counter)：基准取同一场景里 counter 静态字段的终值（跨面板对账，两个数是各自手写的）
      var cnt = null, cn = -1, i8, j8;
      for (i8 = 0; i8 < frames.length; i8++) {
        var cs8 = (frames[i8].mt && frames[i8].mt.classes) || [];
        for (j8 = 0; j8 < cs8.length; j8++) arr(cs8[j8].cp).forEach(function (c) {
          if (/\bMulti\.counter:/.test(c.text || '') && c.value !== undefined) { cnt = String(c.value); cn = i8; }
        });
      }
      if (RN.multi && RN.multi.stdout) want.multi = { items: [RN.multi.stdout], mode: 'exact', why: 'facts.run.multi（`java … Multi` 实测 stdout，跑三遍一致，exit ' + RN.multi.exit + '）' };
      else if (cnt !== null) want.multi = { items: [cnt], mode: 'lastline', why: '（兜底，自我循环）步 ' + cn + ' 帧里 Multi.counter 的终值（CP #32 的 value 格）—— facts.run 缺席' };
      var miss = ['startup', 'shapes', 'multi', 'jni'].filter(function (k) { return !want[k]; });
      for (i = 0; i < JVM.SCENES.length; i++) {
        var scn = JVM.SCENES[i], r = JVM.sceneRange(scn.key);
        if (!r) { assert(false, 'V11 场景 ' + scn.key + ' 一帧都没有'); continue; }
        var st8 = ST[r.to], txt = st8.term.lines.join('\n'), nonblank = st8.term.lines.filter(function (x) { return x !== ''; });
        var w8 = want[scn.key];
        if (!w8) { assert(false, 'V11 场景 ' + scn.key + ' 末帧（步 ' + r.to + '）：取不到实测/实测派生的期望输出（缺基准的场景：' +
          miss.join(' ') + '），这条抽查等于没查'); continue; }
        w8.items.forEach(function (w) {
          var ok8, say;
          if (w8.mode === 'exact') {
            // 实测 stdout 的每一非空行都要在末帧终端里逐字出现，且末行必须就是基准的末行
            // （老 'contains' 允许"在真输出后面再挂点字"，评审 A5 的 M12a 就是这么活下来的）
            var bl = String(w).split('\n').filter(function (x) { return x !== ''; });
            ok8 = bl.every(function (x) { return nonblank.indexOf(x) >= 0; }) &&
                  !!bl.length && nonblank[nonblank.length - 1] === bl[bl.length - 1];
            say = '应逐行等于实测输出「' + bl.join('⏎') + '」';
          } else if (w8.mode === 'lastline') {
            ok8 = !!nonblank.length && nonblank[nonblank.length - 1].trim() === w;
            say = '末行应为「' + w + '」';
          } else {
            ok8 = txt.indexOf(w) >= 0;
            say = '缺「' + w + '」';
          }
          assert(ok8, 'V11 场景 ' + scn.key + ' 末帧（步 ' + r.to + '）控制台' + say +
            '，实为「' + txt.replace(/\n/g, '⏎') + '」；基准出处：' + w8.why);
        });
      }
      v11('四场景末帧控制台文本（基准齐备）', !miss.length,
        'V11：这些场景取不到实测期望输出，抽查形同虚设 → ' + miss.join(' '));
    })();
    // (9) 线程栈基址：facts.threads.atMain 是按 nid 匹配 thr.log 的 "stack dimensions lo-hi" 实测的，
    // 帧里出现的同名线程 stackBase/stackKb 必须一字不差。S1 用实测值、S2/S3 的底图用编出来的 0x7F2C…，
    // 同一条 VM Thread 跨场景换栈基址 = 两处出处必有一处假，这一条就是把这类"底图各写一套"钉死。
    // java 级线程一并纳入（评审 A3 A-02/A-03：main 曾全表写编造的 0x7FFD00000000 + 8192K，
    // 靠 kind==='java' 跳过而无人守）；名字在 atMain 里查不到的（w1/w2、launcher）由按名查表天然放行，
    // w1/w2 另有 (5) 按 thr.log 实测钉住。
    (function () {
      var AM = (FACTS && FACTS.threads && FACTS.threads.atMain) || [];
      if (!AM.length) { note('V11 (9)：facts.threads.atMain 未就绪，线程栈地址未查'); return; }
      var byName = {}, q;
      for (q = 0; q < AM.length; q++) if (!byName[AM[q].name]) byName[AM[q].name] = AM[q];
      var checked = {}, wrong = [];
      for (q = 0; q < ST.length; q++) {
        var tl9 = ST[q].threads, z;
        for (z = 0; z < tl9.length; z++) {
          var t9 = tl9[z];
          if (!t9 || !t9.name) continue;
          var a9 = byName[t9.name];
          if (!a9 || !a9.stackHi) continue;
          var key = t9.tid + '@' + t9.stackBase;
          if (checked[key]) continue;
          checked[key] = 1;
          var hi = parseInt(a9.stackHi, 16);
          if (t9.stackBase !== hi)
            wrong.push(t9.name + '(' + t9.tid + ') 步 ' + q + ' 写 0x' + Number(t9.stackBase || 0).toString(16) +
              '，实测 ' + a9.stackHi);
          if (t9.stackKb !== undefined && a9.stackKb && t9.stackKb !== a9.stackKb)
            wrong.push(t9.name + '(' + t9.tid + ') 步 ' + q + ' stackKb=' + t9.stackKb + '，实测 ' + a9.stackKb);
        }
      }
      v11('线程 stackBase/stackKb == facts.threads.atMain 实测（' + Object.keys(checked).length + ' 个取值，含 java 级 main）',
        !!Object.keys(checked).length && !wrong.length,
        'V11：' + wrong.length + ' 处线程的栈地址与 facts.threads.atMain 不符 → ' + wrong.slice(0, 6).join('；'));
    })();
    note('V11 实值抽查已跑 ' + ran.length + ' 条：' + ran.join(' · '));

    // ---- V12 性能 ----
    // 预算只管"重放"这一段：V1–V11 的耗时随控制台与机器负载抖，拿它当性能守卫会天天误报
    // （浏览器里跑过一次 906ms 全红，而重放本身只有百来毫秒）。
    var t12 = Date.now();
    for (i = 0; i < frames.length; i++) JVM.buildState(frames, i);
    var msReplay = Date.now() - t12;
    assert(msReplay < 900, 'V12 ' + frames.length + ' 帧全量顺序重放 ' + msReplay + 'ms，超 900ms 预算');
    var ms = Date.now() - t0;
    note('V12 计时：352 帧重放 ' + msReplay + 'ms（预算 900ms）· 整轮 verify ' + ms + 'ms（不参与断言）');
    G.V12 = 'PASS';

    var groups = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'V10', 'V11', 'V12'];
    var msg = 'JVM verify: ' + frames.length + ' 帧 · 12 项断言 · ' + failures.length + ' 项失败（' + ms + 'ms）';
    (failures.length ? console.error : console.log)(msg);
    for (i = 0; i < groups.length; i++) {
      var gg = groups[i], gv = G[gg];
      if (gv !== 'SKIP') gv = failures.some(function (x) { return x.indexOf(gg + ' ') === 0; }) ? 'FAIL' : gv;
      if (gv === 'SKIP') console.log('  – ' + gg + ' SKIP（数据文件未就绪）');
      else if (gv === 'PENDING') console.log('  … ' + gg + ' PENDING（部分子项待数据落地）');
      else console.log('  ' + (gv === 'FAIL' ? '✗ ' : '✓ ') + gg + ' ' + (gv === 'PASS' ? 'ok' : gv));
    }
    for (i = 0; i < notes.length; i++) console.log('  · ' + notes[i]);
    for (i = 0; i < failures.length; i++) (console.error || console.log)(' ✗ ' + failures[i]);

    JVM.verify = { failures: failures, notes: notes, groups: G, frames: frames.length, ms: ms };
    return failures;
  }

  // V4 的"反证自检"：造一段已知栈深的字节码 + 三种故意错的格数（多一格 / 少一格 / 加法后没减），
  // 走与真帧完全同一条比对路径，确认它们**确实会被抓**；顺带把 category 2 与 dup 家族的形态钉死。
  // 报不出来的断言等于没有断言，所以这段永远跟着跑。
  function V4_selfTest() {
    var M = { name: 'selftest', descriptor: '(ID)V', maxLocals: 3, maxStack: 4, instrs: [
      { bci: 0, op: 'iload_1', size: 1, text: '0: iload_1' },
      { bci: 1, op: 'i2d', size: 1, text: '1: i2d' },
      { bci: 2, op: 'lload_2', size: 1, text: '2: lload_2' },
      { bci: 3, op: 'ladd', size: 1, text: '3: ladd' },
      { bci: 4, op: 'invokestatic', size: 3, text: '4: invokestatic #1 // Method Foo.bar:(D)I' },
      { bci: 7, op: 'pop', size: 1, text: '7: pop' },
      { bci: 8, op: 'return', size: 1, text: '8: return' }
    ], jumpTargets: {} };
    var sim = simMethod(M), bad = [];
    var want = { 0: 0, 1: 1, 2: 2, 3: 4, 4: 2, 7: 1, 8: 0 };
    Object.keys(want).forEach(function (b) {
      if (sim.depth[b] !== want[b]) bad.push('自证 bci ' + b + '：模拟器算出 ' + (sim.bad[b] || sim.depth[b]) + '，应为 ' + want[b]);
    });
    // 三种故意错的格数必须与模拟值不相等（= 会被真帧的同一条 assert 抓到）
    var wrong = [[3, 5, '多一格'], [4, 1, '少一格'], [7, 3, 'ladd 之后没减（还当两格 long 在栈上）']];
    wrong.forEach(function (w) {
      if (sim.depth[w[0]] === w[1]) bad.push('自证 bci ' + w[0] + '「' + w[2] + '」抓不到：模拟值也等于 ' + w[1]);
    });
    // 槽位规则（JVMS §4.3.3）：只有 J/D 占两格
    var cases = [['()V', 0], ['(I)V', 1], ['(II)V', 2], ['(J)V', 2], ['(D)I', 2], ['(Ljava/lang/String;II)V', 3],
                 ['(Ljava/lang/invoke/MethodHandles$Lookup;Ljava/lang/String;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/CallSite;', 3],
                 ['([Ljava/lang/String;)V', 1], ['([[BII)V', 3], ['(BJDC)I', 6]];
    cases.forEach(function (c) {
      var got = argSlots(c[0]);
      if (got !== c[1]) bad.push('自证 argSlots(' + c[0] + ') = ' + got + '，应为 ' + c[1]);
    });
    [['()V', 0], ['()D', 2], ['()J', 2], ['()Ljava/lang/String;', 1], ['()[B', 1], ['()I', 1]].forEach(function (c) {
      var got = retSlots(c[0]);
      if (got !== c[1]) bad.push('自证 retSlots(' + c[0] + ') = ' + got + '，应为 ' + c[1]);
    });
    // category 2 与 dup 家族形态
    var forms = [['dup2', [1, 1], 4], ['dup2', [2], 4], ['dup2', [1, 2], 5], ['dup', [1, 1], 3],
                 ['dup_x1', [1, 1], 3], ['pop2', [1, 1, 2], 2], ['pop2', [1, 1, 1], 1],
                 ['lcmp', [2, 2], 1], ['dadd', [2, 2], 2], ['iadd', [1, 1], 1], ['swap', [1, 1], 2]];
    forms.forEach(function (f) {
      var st = f[1].slice(), why = simStep(st, { op: f[0], text: f[0], operand: '' });
      if (why) bad.push('自证 ' + f[0] + '[' + f[1] + ']：' + why);
      else if (slots(st) !== f[2]) bad.push('自证 ' + f[0] + '[' + f[1] + ']：结果 ' + slots(st) + ' 槽，应为 ' + f[2]);
    });
    // cat2 之上的 dup/dup_x1 是非法形态，必须明确跳过而不是蒙一个数
    var ill = [['dup', [1, 2]], ['dup_x1', [2, 1]], ['dup_x2', [2, 1, 1]], ['dup2_x2', [1, 1, 2]]];
    ill.forEach(function (f) {
      var st = f[1].slice(), why = simStep(st, { op: f[0], text: f[0], operand: '' });
      if (!why) bad.push('自证 ' + f[0] + '[' + f[1] + ']：形态不合法却没跳过，算成了 ' + slots(st) + ' 槽');
    });
    // 评审 A5 的三个存活变异补上用例：dup2_x1 两种形态、cat2() 的判定面、multianewarray 必须拒绝算栈形
    // JVMS dup2_x1 只有两种形态：form1 = [cat1, cat2]、form2 = 三个 cat1；都是 3 槽进、5 槽出。
    // （[cat2, cat1] 不是合法形态 —— 我先按直觉写了它，被自己的实现挡回来了。）
    [['dup2_x1', [1, 2], 5], ['dup2_x1', [1, 1, 1], 5]].forEach(function (f) {
      var st = f[1].slice(), why = simStep(st, { op: f[0], text: f[0], operand: '' });
      if (why) bad.push('自证 ' + f[0] + '[' + f[1] + ']：合法形态却被跳过 —— ' + why);
      else if (slots(st) !== f[2]) bad.push('自证 ' + f[0] + '[' + f[1] + ']：结果 ' + slots(st) + ' 槽，应为 ' + f[2]);
    });
    [['// java/lang/Thread.group:Ljava/lang/ThreadGroup;', false], ['// Multi.counter:J', true],
     ['// Foo.d:D', true], ['// Foo.c:C', false], ['// Foo.n:I', false],
     ['// Foo.b:[B', false], ['// Foo.m:[[I', false], ['// Foo.s:Ljava/lang/String;', false]].forEach(function (c) {
      var got = cat2({ text: '3: getstatic #9 ' + c[0] });
      if (got !== c[1]) bad.push('自证 cat2(' + c[0] + ') = ' + got + '，应为 ' + c[1]);
    });
    var mmSt = [];
    var mmWhy = simStep(mmSt, { op: 'multianewarray', text: '9: multianewarray #2 dim 2', operand: '#2 dim 2' });
    if (!mmWhy) bad.push('自证 multianewarray：维度数写在指令第 2 字节里，模拟器不许自己算栈形（现在算成了 ' + slots(mmSt) + ' 槽）');
    // descriptor 解析：对象返回值必须整段截出来
    var dd = descOf({ text: '1: invokevirtual #176 // Method java/lang/Object.getClass:()Ljava/lang/Class;' });
    if (dd !== '()Ljava/lang/Class;') bad.push('自证 descOf 对象返回值 = ' + dd);
    return bad;
  }

  JVM.runVerify = run;
  // 把栈深模拟器露出去：test/merge.test.mjs 用它做无数据依赖的单元反证（槽位规则、dup 家族形态）。
  JVM.v4 = { argSlots: argSlots, retSlots: retSlots, descOf: descOf, simStep: simStep, simMethod: simMethod, slots: slots,
             takeSlots: takeSlots, cat2: cat2 };
  if (typeof document !== 'undefined') run();
})(typeof globalThis !== 'undefined' ? globalThis : this);
