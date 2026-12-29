// 帧表 → 全量 State（spec:impl §四）。全项目唯一的逻辑，刻意写成查表 + if/switch：
// 没有解析、没有回溯、没有依赖图；锚点全量 + 正向重放，不做撤销栈。

(function (root) {
  'use strict';

  var JVM = root.JVM = root.JVM || {};
  var ROWS = 12;
  var COLS = 80;

  function emptyChanged() {
    return { first: false, pc: false, threads: [], threadsDropped: [], threadSwitch: false,
             frames: false, operands: false, locals: false, cp: false,
             objs: [], objsDropped: [], mt: [], loadedCount: false,
             maps: [], mapsDropped: [], phys: [], term: false, gc: false };
  }

  function emptyState() {
    return {
      no: -1, scene: null, phase: null, src: null, what: '', why: '', next: '', cite: '',
      tag: 'verified', layer: 'jvms', focus: null, mapsWindow: 'all', arc: null,
      pc: null, currentThread: null, threads: [],
      heap: { base: null, size: 0, regionSize: 0, gen: null, tlab: { top: 0, end: 0 }, used: 0, gcCount: 0, objs: [] },
      mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0, currentClass: null, classes: [] },
      maps: { base: 0, mappings: [], highlight: null, mapsWindow: 'all' },
      phys: { bars: [] },
      // errs = 被判为 stderr 的**行号**数组（spec:ui §5.4「stderr 转红」）；exit = 退出码，帧给了才亮。
      term: { lines: blankLines(), cursor: { row: 0, col: 0 }, out: 0, errs: [], exit: undefined },
      evidence: null,
      changed: emptyChanged()
    };
  }

  function blankLines() {
    var a = [], i;
    for (i = 0; i < ROWS; i++) a.push('');
    return a;
  }

  function shallow(o) {
    var c = {}, k;
    for (k in o) c[k] = o[k];
    return c;
  }

  function deep(o) {
    var c = {}, k, v;
    for (k in o) {
      v = o[k];
      c[k] = (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v;
    }
    return c;
  }

  function upsert(list, key, item) {
    for (var i = 0; i < list.length; i++) {
      if (keyOf(list[i], key) === keyOf(item, key)) {
        var merged = shallow(list[i]);
        for (var k in item) merged[k] = item[k];
        list[i] = merged;
        return false;                       // false = 更新，true = 新增
      }
    }
    list.push(item);
    return true;
  }

  // maps 的 name 会重复（同一个 .so 的 r-xp/r--p/rw-p 三段），所以键是 name#perm。
  function keyOf(item, key) {
    if (key === 'name' && item.perm !== undefined) return item.name + '#' + item.perm;
    if (key === '__seg') return item.name + '#' + item.perm;
    return item[key];
  }

  function drop(list, key, names) {
    for (var i = list.length - 1; i >= 0; i--) {
      for (var j = 0; j < names.length; j++) {
        var k = keyOf(list[i], key);
        if (k === names[j] || list[i][key] === names[j] ||
            (key === '__seg' && list[i].name === names[j])) { list.splice(i, 1); break; }
      }
    }
  }

  function sortMappings(s) {
    s.maps.mappings.sort(function (a, b) { return (a.off || 0) - (b.off || 0); });
  }

  // 锚点帧必须是全量的：这里把它读成一个完整 State，之后的帧才允许只写增量。
  // 四条 upsert 通道一律走与 apply() 同一套 upsert/键：锚点里手写重复的同名段（name#perm）、
  // 同 addr 的对象、同 tid 的线程必须塌成一格，否则锚点会画出重复行，而增量帧不会 —— 
  // 两种"同一个世界"的画法不一致，跳步与顺序播放就会看到不同内容。
  function snapshot(frame) {
    var s = emptyState();
    s.no = frame.no;
    s.mode = frame.mode || null;
    s.scene = frame.scene || null;
    s.phase = frame.phase || null;
    s.tag = frame.tag || 'verified';
    s.layer = frame.layer || 'jvms';
    s.focus = frame.focus || null;
    s.mapsWindow = s.maps.mapsWindow = frame.mapsWindow || 'all';
    s.currentThread = frame.currentThread === undefined ? null : frame.currentThread;
    if (frame.src) s.src = shallow(frame.src);
    s.what = frame.what || '';
    s.why = frame.why || '';
    s.next = frame.next || '';
    s.cite = frame.cite || '';
    if (frame.pc) s.pc = deep(frame.pc);
    if (frame.evidence) s.evidence = deep(frame.evidence);

    var t = frame.threads || {};
    var tu = t.upsert || [];
    for (var i = 0; i < tu.length; i++) upsert(s.threads, 'tid', deep(tu[i]));

    var h = frame.heap || {};
    s.heap.base = h.base === undefined ? null : h.base;
    s.heap.size = h.size || 0;
    s.heap.regionSize = h.regionSize || 0;
    s.heap.gen = h.gen || null;
    s.heap.tlab = h.tlab ? shallow(h.tlab) : { top: 0, end: 0 };
    s.heap.used = h.used || 0;
    s.heap.gcCount = h.gcCount || 0;
    var ou = (h.upsert) || [];
    for (var j = 0; j < ou.length; j++) upsert(s.heap.objs, 'addr', deep(ou[j]));

    var m = frame.mt || {};
    s.mt.loadedCount = m.loadedCount || 0;
    s.mt.metaspaceUsedKb = m.metaspaceUsedKb || 0;
    s.mt.classSpaceUsedKb = m.classSpaceUsedKb || 0;
    s.mt.currentClass = m.currentClass || null;
    applyClasses(s, (m.classes || []), emptyChanged());

    var mp = frame.maps || {};
    s.maps.base = mp.base === undefined ? JVM.MAPS_BASE || 0 : mp.base;
    var su = mp.upsert || [];
    for (var r = 0; r < su.length; r++) upsert(s.maps.mappings, '__seg', deep(su[r]));
    sortMappings(s);
    s.maps.highlight = mp.highlight || null;
    s.arc = frame.arc || null;

    var pb = (frame.phys && frame.phys.upsert) || [];
    for (var z = 0; z < pb.length; z++) upsert(s.phys.bars, 'cat', deep(pb[z]));

    if (frame.term && frame.term.lines) {
      for (var y = 0; y < Math.min(ROWS, frame.term.lines.length); y++) s.term.lines[y] = frame.term.lines[y];
      var last = Math.min(ROWS, frame.term.lines.length) - 1;
      s.term.cursor = { row: last < 0 ? 0 : last, col: last < 0 ? 0 : frame.term.lines[last].length };
      for (var w = 0; w < s.term.lines.length; w++) s.term.out += s.term.lines[w].length;
    }
    // 锚点也是 term 的全量帧：errs（哪些行是 stderr）与 exit（退出码）都在这里起步。
    if (frame.term && frame.term.errs) mergeErrs(s.term, frame.term.errs);
    if (frame.term && (frame.term.exit !== undefined || frame.term.exitCode !== undefined))
      s.term.exit = frame.term.exit !== undefined ? frame.term.exit : frame.term.exitCode;
    s.changed = emptyChanged();
    s.changed.first = true;
    return s;
  }

  function putChar(v, ch) {
    if (ch === '\n') { enterLine(v); return; }
    if (ch === '\r') { v.cursor.col = 0; return; }
    if (v.cursor.col >= COLS) enterLine(v);
    var row = v.cursor.row;
    v.lines[row] = (v.lines[row].slice(0, v.cursor.col) + ch + v.lines[row].slice(v.cursor.col)).slice(0, COLS);
    v.cursor.col++;
    v.out++;
  }

  function enterLine(v) {
    v.cursor.row++;
    v.cursor.col = 0;
    if (v.cursor.row >= ROWS) {
      v.lines.shift();
      v.lines.push('');
      v.cursor.row = ROWS - 1;
      v.scrolled = (v.scrolled || 0) + 1;
      // 行号是**网格位置**：滚掉一行，被标成 stderr 的那些行号必须一起上移，
      // 否则红字会从第 3 行"留在原地"去染另一行 —— 转色转错行比不转更糟。
      if (v.errs && v.errs.length) {
        var moved = [], q;
        for (q = 0; q < v.errs.length; q++) if (v.errs[q] - 1 >= 0) moved.push(v.errs[q] - 1);
        v.errs = moved;
      }
    }
  }

  // 行号去重 + 升序：帧可以分几帧标不同的行，合并结果必须仍是"网格里的行号集合"。
  function mergeErrs(v, rows) {
    var set = {}, i;
    for (i = 0; i < (v.errs || []).length; i++) set[v.errs[i]] = 1;
    for (i = 0; i < (rows || []).length; i++) set[rows[i] | 0] = 1;
    var out = [], k;
    for (k in set) out.push(k | 0);
    v.errs = out.sort(function (a, b) { return a - b; });
  }

  // 一帧里的 term 语义固定为「先 put 再 enter」，与 boot-animation 的 VGA 一致；lines 只允许锚点用。
  // errs / exit 与 put/enter 同族：都是增量、粘住不回退（cls 清屏才把 errs 一起清掉）。
  function applyTerm(s, term) {
    var v = s.term, moved = false, i;
    if (term.exit !== undefined) v.exit = term.exit;
    else if (term.exitCode !== undefined) v.exit = term.exitCode;   // 帧写 exitCode 也认（ui-term 两种都读）
    if (term.cls) { v.lines = blankLines(); v.cursor = { row: 0, col: 0 }; v.out = 0; v.errs = []; return true; }
    if (term.lines) {
      v.lines = blankLines();
      for (i = 0; i < Math.min(ROWS, term.lines.length); i++) v.lines[i] = term.lines[i];
      v.cursor = { row: Math.max(0, term.lines.length - 1), col: term.lines.length ? term.lines[term.lines.length - 1].length : 0 };
      v.errs = [];                                       // 锚点是全量帧：errs 只能由它自己给
      if (term.errs) mergeErrs(v, term.errs);
      return true;
    }
    if (typeof term.put === 'string') {
      for (i = 0; i < term.put.length; i++) putChar(v, term.put.charAt(i));
      moved = true;
    }
    // 先按 put 落定的那一行标 errs，再执行 enter：行号因此永远指"本帧这段文字所在的网格行"，
    // 而 enter 若把屏幕上滚一格，上面那段 shift 会把这些行号一起带走。
    if (term.errs) mergeErrs(v, term.errs);
    if (term.enter) { enterLine(v); moved = true; }
    return moved;
  }

  // threads[].frames / nativeFrames 整数组重写，不做元素级增量（spec:impl §四 改动 3）。
  function applyThreads(s, th, ch) {
    var i, before = {}, t;
    for (i = 0; i < s.threads.length; i++) before[s.threads[i].tid] = s.threads[i];
    if (th.drop) { drop(s.threads, 'tid', th.drop); ch.threadsDropped = th.drop.slice(); }
    var ups = th.upsert || [];
    for (i = 0; i < ups.length; i++) {
      t = ups[i];
      var old = before[t.tid];
      upsert(s.threads, 'tid', deep(t));
      ch.threads.push(t.tid);
      if (t.frames) {
        ch.frames = true;
        if (!old || JSON.stringify(old.frames) !== JSON.stringify(t.frames)) {
          ch.operands = true; ch.locals = true; ch.cp = true;
        }
      }
      if (t.state && old && old.state !== t.state) ch.threadSwitch = true;
    }
  }

  function applyClasses(s, list, ch) {
    for (var i = 0; i < list.length; i++) {
      var item = list[i], found = null, k;
      for (k = 0; k < s.mt.classes.length; k++) if (s.mt.classes[k].name === item.name) found = s.mt.classes[k];
      if (!found) { s.mt.classes.push(deep(item)); }
      else {
        var merged = shallow(found);
        for (k in item) if (k !== 'cp') merged[k] = item[k];
        if (item.cp) {
          merged.cp = found.cp ? found.cp.slice() : [];
          for (var c = 0; c < item.cp.length; c++) upsert(merged.cp, 'idx', shallow(item.cp[c]));
          // 常量池天生按 idx 升序；后插的项排在后面会在 UI 上把 #7/#9 画反。
          merged.cp.sort(function (a, b) { return a.idx - b.idx; });
        }
        for (k = 0; k < s.mt.classes.length; k++) if (s.mt.classes[k].name === item.name) { s.mt.classes[k] = merged; break; }
      }
      if (ch.mt.indexOf(item.name) < 0) ch.mt.push(item.name);
    }
  }

  // 一帧补丁打到状态上。f 里没写的字段一律不动（focus/arc/evidence 例外：一次性）。
  function apply(s, f) {
    var ch = emptyChanged(), k, i;
    s.no = f.no;
    s.mode = f.mode || null;
    s.scene = f.scene || s.scene;
    s.phase = f.phase;
    if (f.tag) s.tag = f.tag;
    if (f.layer) s.layer = f.layer;
    s.focus = f.focus || null;
    s.arc = f.arc || null;
    s.maps.highlight = (f.maps && f.maps.highlight) || null;
    if (f.mapsWindow) { s.mapsWindow = s.maps.mapsWindow = f.mapsWindow; }
    if (f.src) s.src = shallow(f.src);
    if (f.what !== undefined) s.what = f.what;
    s.why = f.why || '';
    if (f.next !== undefined) s.next = f.next;
    if (f.cite !== undefined) s.cite = f.cite;
    s.evidence = f.evidence ? deep(f.evidence) : null;

    if (f.pc) {                              // PC 不存在"只改一半"：整体覆盖
      if (s.pc && f.pc.bci !== undefined && s.pc.bci !== f.pc.bci) ch.pc = true;
      if (s.pc && f.pc.klass && s.pc.klass !== f.pc.klass) ch.pc = true;
      if (!s.pc) ch.pc = true;
      s.pc = shallow(f.pc);
    }
    if (f.currentThread !== undefined) {
      if (f.currentThread !== s.currentThread) ch.threadSwitch = true;
      s.currentThread = f.currentThread;
    }

    if (f.threads) applyThreads(s, f.threads, ch);

    if (f.heap) {
      var h = f.heap;
      if (h.base !== undefined) s.heap.base = h.base;
      if (h.size !== undefined) s.heap.size = h.size;
      if (h.regionSize !== undefined) s.heap.regionSize = h.regionSize;
      if (h.gen !== undefined) s.heap.gen = h.gen;
      if (h.used !== undefined) s.heap.used = h.used;
      var previousGC = s.heap.gcCount;
      if (h.gcCount !== undefined) s.heap.gcCount = h.gcCount;
      if (h.gc && h.gc.count !== undefined) s.heap.gcCount = h.gc.count;
      if (h.tlab) s.heap.tlab = shallow(Object.assign(s.heap.tlab, h.tlab));
      if (h.dropAddrs) { drop(s.heap.objs, 'addr', h.dropAddrs); ch.objsDropped = h.dropAddrs.slice(); }
      var ou = h.upsert || [];
      for (i = 0; i < ou.length; i++) {
        upsert(s.heap.objs, 'addr', deep(ou[i]));
        ch.objs.push(ou[i].addr);
      }
      ch.gc = !!h.gc && s.heap.gcCount > previousGC;
    }

    if (f.mt) {
      var m = f.mt;
      if (m.loadedCount !== undefined) { ch.loadedCount = m.loadedCount !== s.mt.loadedCount; s.mt.loadedCount = m.loadedCount; }
      if (m.metaspaceUsedKb !== undefined) s.mt.metaspaceUsedKb = m.metaspaceUsedKb;
      if (m.classSpaceUsedKb !== undefined) s.mt.classSpaceUsedKb = m.classSpaceUsedKb;
      if (m.currentClass !== undefined) s.mt.currentClass = m.currentClass;
      if (m.classes) applyClasses(s, m.classes, ch);
    }

    if (f.maps) {
      if (f.maps.drop) { drop(s.maps.mappings, '__seg', f.maps.drop); ch.mapsDropped = f.maps.drop.slice(); }
      var su = f.maps.upsert || [];
      for (i = 0; i < su.length; i++) {
        upsert(s.maps.mappings, '__seg', deep(su[i]));
        ch.maps.push(su[i].name + '#' + su[i].perm);
      }
      sortMappings(s);
      for (var a = s.maps.mappings.length - 1; a >= 0; a--) {
        var seg = s.maps.mappings[a];
        if (seg.name === s.maps.highlight || ch.maps.indexOf(keyOf(seg, '__seg')) >= 0) {
          s.maps.center = seg.off || 0;
          break;
        }
      }
    }

    if (f.phys) {
      var pb = f.phys.upsert || [];
      for (i = 0; i < pb.length; i++) {
        upsert(s.phys.bars, 'cat', deep(pb[i]));
        ch.phys.push(pb[i].cat);
      }
    }

    if (f.term) ch.term = applyTerm(s, f.term);

    s.changed = ch;
    return s;
  }

  function indexOfNo(frames, no) {
    // 步号即下标（assignNos 之后 f.no === i；未赋值时 undefined 也按视同为 i）。
    if (no >= 0 && no < frames.length && (frames[no].no === no || frames[no].no === undefined)) return no;
    for (var i = 0; i < frames.length; i++) if (frames[i].no === no) return i;
    return -1;
  }

  function anchorIndex(frames, to) {
    for (var i = to; i >= 0; i--) if (frames[i].anchor) return i;
    return 0;
  }

  function buildState(frames, no) {
    var at = indexOfNo(frames, no);
    if (at < 0) throw new Error('没有步号 ' + no + '（共 ' + frames.length + ' 帧）');
    // no 就是下标（帧表不手写）；内联数组没跑过 assignNos 时在这儿自愈一次。
    if (frames[at].no === undefined) assignNos(frames);
    var start = anchorIndex(frames, at);
    var s = snapshot(frames[start]);
    for (var i = start + 1; i <= at; i++) apply(s, frames[i]);
    return s;
  }

  // no 一律由下标统一赋值：帧表里手写 no，四个 agent 并行插帧就会撞号。
  function assignNos(frames) {
    var list = frames || JVM.STEPS || [];
    // no 一律按下标赋值：帧表里手写 no 会被静默盖掉，多人并行插帧时必撞号。
    // 采集不能只认"第一次调用"（buildState 之类会在加载途中自愈式调用，那时帧表还不全），
    // 所以每次赋值都记一笔"自带 no 且与下标不符"的帧；正常帧被赋过值后 no === i，永不误报。
    JVM.HAND_NO = JVM.HAND_NO || [];
    for (var i = 0; i < list.length; i++) {
      if (Object.prototype.hasOwnProperty.call(list[i], 'no') && list[i].no !== i) JVM.HAND_NO.push(i + '=no:' + list[i].no);
      list[i].no = i;
    }
    return list.length;
  }
  JVM.assignNos = assignNos;

  JVM.emptyState = emptyState;
  JVM.snapshot = snapshot;
  JVM.apply = apply;
  JVM.buildState = buildState;
  JVM.STEPS = JVM.STEPS || [];
  JVM.ROWS = ROWS;
  JVM.COLS = COLS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
