// 阶段 s2-end（8 帧 / 步 190–197）：S2 的收图 —— ★ 同一条字节码、同一个 CP 项 #19、同一个 vtable 槽 11，
// 两轮取到两个不同 Method*（步 177 与 188 的记录并排）；describe/tag 的槽 13 同理；堆上对象分布与执行资源对账；
// 控制台两行结果。本阶段不重跑指令，只把 s2-run 已经写进 pc 的分派数据摆出来。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;

  function L(slot, name, sig, val) { return { slot: slot, name: name, sig: sig, val: val }; }
  function O(val, sig) { return { val: val, sig: sig }; }
  function F(klass, method, bci, locals, operands, cpRef, extra) {
    var f = { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
              cpRef: cpRef || null, returnBci: null, monitored: false };
    for (var k in (extra || {})) f[k] = extra[k];
    return f;
  }
  function st(frames, extraPc) {
    var t = frames[frames.length - 1];
    var pc = { thread: 'main', klass: t.klass, method: t.method, bci: t.bci, kind: 'java' };
    for (var k in (extraPc || {})) pc[k] = extraPc[k];
    return { upsert: [{ tid: 'main', state: 'RUNNABLE', pc: pc, frames: frames }] };
  }

  // ── 堆：s2-run 分配出来的 15 个对象（400B） ──────────────────────────────
  // 与 152-s2-run.js 的同一套口径：markWord 用 jol 实测的 0x0000000000000001 (non-biasable; age 0)，
  // String/[B 的 compressed klass 用 facts._provenance.objSizes.out 里没被截断的实测值（探针进程那次），
  // Shapes 系列的 klass id 仓库里没采到 → 只主张"不同的 klass"，数字留白。
  var MARK0 = '0x0000000000000001（non-biasable; age 0，jol 实测）';
  var KLASS_UNMEASURED = '0x…（未采到）';
  function shapeObj(off, cls, klassNote, fieldName, val) {
    return { addr: A(off), cls: cls, size: 24, gen: 'young', layout: [
      { off: 0, sz: 8, name: 'markWord', val: MARK0 },
      { off: 8, sz: 4, name: 'compressed klass', val: KLASS_UNMEASURED + klassNote },
      { off: 12, sz: 4, name: 'alignment gap', val: '—（double 要 8 对齐）' },
      { off: 16, sz: 8, name: fieldName, val: val } ] };
  }
  function strPair(soff, boff, text) {
    var n = text.length, bsz = 16 + Math.ceil(n / 8) * 8;
    return [
      { addr: A(soff), cls: 'java/lang/String', size: 24, gen: 'young', layout: [
        { off: 0, sz: 8, name: 'markWord', val: MARK0 },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x0000ec10（jol 实测值，取自探针进程）' },
        { off: 12, sz: 4, name: 'hash', val: '0（未算）' },
        { off: 16, sz: 1, name: 'coder', val: '0 = LATIN1' },
        { off: 17, sz: 1, name: 'hashIsZero', val: 'false' },
        { off: 18, sz: 2, name: 'alignment/padding gap', val: '—' },
        { off: 20, sz: 4, name: 'value', val: 'byte[]@0x' + boff.toString(16) } ] },
      { addr: A(boff), cls: '[B', size: bsz, gen: 'young', layout: [
        { off: 0, sz: 8, name: 'markWord', val: MARK0 },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x00006838（jol 实测值，取自探针进程）' },
        { off: 12, sz: 4, name: 'array length', val: String(n) },
        { off: 16, sz: bsz - 16, name: 'byte[' + n + ']', val: '"' + text + '"（正文 ' + n + 'B + 尾部填充 ' + (bsz - 16 - n) + 'B）' } ] }];
  }
  var NEW_OBJS = [
    { addr: A(0x2000), cls: '[LShapes$Shape;', size: 24, gen: 'young', layout: [
      { off: 0, sz: 8, name: 'markWord', val: MARK0 },
      { off: 8, sz: 4, name: 'compressed klass', val: KLASS_UNMEASURED + '（ArrayKlass）' },
      { off: 12, sz: 4, name: 'array length', val: '2' },
      { off: 16, sz: 4, name: '[0]', val: 'Circle@0x2018' },
      { off: 20, sz: 4, name: '[1]', val: 'Square@0x2030' } ] },
    shapeObj(0x2018, 'Shapes$Circle', '｜vtable[11]=Circle.area、[13]=Circle.tag', 'r', '2.0'),
    shapeObj(0x2030, 'Shapes$Square', '｜vtable[11]=Square.area、[13]=Square.tag', 'side', '3.0')
  ].concat(strPair(0x2048, 0x2060, 'circle'), strPair(0x2078, 0x2090, 'shape:circle'),
           strPair(0x20b0, 0x20c8, 'shape:circle 12.56636'), strPair(0x20f0, 0x2108, 'square'),
           strPair(0x2120, 0x2138, 'shape:square'), strPair(0x2158, 0x2170, 'shape:square 9.0'));
  var ALL_OBJS = R.objs.concat(NEW_OBJS);
  var USED_END = 2097152 + 0x190;                       // 400B 新对象，与 s2-run 末帧对齐

  // ── 两张 vtable（面板一次只展开 currentClass，对照靠 194 帧的 evidence 文本） ──
  function vt(target11, target13) {
    var a = [], i;
    var OBJ = ['getClass()Ljava/lang/Class;', 'hashCode()I', 'equals(Ljava/lang/Object;)Z', 'clone()Ljava/lang/Object;',
               'toString()Ljava/lang/String;', 'notify()V', 'notifyAll()V', 'wait(J)V', 'wait(JI)V', 'wait()V', 'finalize()V'];
    for (i = 0; i < 11; i++) a.push({ slot: i, self: 'java/lang/Object', m: OBJ[i] });
    a.push({ slot: 11, self: 'Shapes$Shape', m: 'area()D', target: target11, vtableIndex: 11 });
    a.push({ slot: 12, self: 'Shapes$Shape', m: 'describe()Ljava/lang/String;', target: 'Shapes$Shape.describe()（未覆写）' });
    a.push({ slot: 13, self: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: target13, miranda: true });
    return a;
  }
  var CIRCLE_K = { name: 'Shapes$Circle', flags: 'ACC_SUPER', cpCount: 31, classBytes: 470, superName: 'Shapes$Shape',
    fields: [{ name: 'r', sig: 'D', flags: '', offset: 16 }], size: 24,
    methods: [{ name: '<init>', desc: '(D)V', flags: '', codeLen: 10 },
              { name: 'area', desc: '()D', flags: '', codeLen: 14, vtableIndex: 11 },
              { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC', codeLen: 3 }],
    vtable: vt('Shapes$Circle.area()D', 'Shapes$Circle.tag()Ljava/lang/String;'),
    itable: [{ offset: 0, iface: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'Shapes$Circle.tag()Ljava/lang/String;' }] };
  var SQUARE_K = { name: 'Shapes$Square', flags: 'ACC_SUPER', cpCount: 29, classBytes: 460, superName: 'Shapes$Shape',
    fields: [{ name: 'side', sig: 'D', flags: '', offset: 16 }], size: 24,
    methods: [{ name: '<init>', desc: '(D)V', flags: '', codeLen: 10 },
              { name: 'area', desc: '()D', flags: '', codeLen: 10, vtableIndex: 11 },
              { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC', codeLen: 3 }],
    vtable: vt('Shapes$Square.area()D', 'Shapes$Square.tag()Ljava/lang/String;'),
    itable: [{ offset: 0, iface: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'Shapes$Square.tag()Ljava/lang/String;' }] };
  var SHAPE_K = { name: 'Shapes$Shape', flags: 'ACC_ABSTRACT ACC_SUPER', cpCount: 45, classBytes: 857,
    superName: 'java/lang/Object', interfaces: ['Shapes$Resolvable'], fields: [],
    methods: [{ name: '<init>', desc: '()V', flags: '', codeLen: 5 },
              { name: 'area', desc: '()D', flags: 'ACC_ABSTRACT', codeLen: null, vtableIndex: 11 },
              { name: 'describe', desc: '()Ljava/lang/String;', flags: '', codeLen: 10, vtableIndex: 12 }],
    vtable: vt('abstract → AbstractMethodError 入口', 'abstract（miranda 槽）') };
  var SHAPES_K = { name: 'Shapes', flags: 'ACC_PUBLIC ACC_SUPER', cpCount: 83, classBytes: 1382,
    methods: [{ name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 63, maxStack: 7, maxLocals: 6 },
              { name: 'print', desc: '(LShapes$Shape;)V', flags: 'ACC_STATIC', codeLen: 20, maxStack: 4, maxLocals: 1 }],
    cp: [{ idx: 19, kind: 'Methodref', text: 'Shapes$Shape.area:()D', state: 'resolved' },
         { idx: 13, kind: 'Methodref', text: 'Shapes$Shape.describe:()Ljava/lang/String;', state: 'resolved' }] };

  function f(opt) { opt.scene = 'shapes'; opt.phase = 's2-end'; return opt; }
  function J(line, expect, method, bci, cls) {
    var o = { kind: 'java', cls: cls || 'Shapes', line: line, expect: expect };
    if (method) { o.method = method; o.bci = bci; }
    return o;
  }
  // 见 152-s2-run.js 里 K 的注释：停在实测指令上的帧一律 kind:'byte'，不再用 kind:'java' 躲 V2/V3/V4。
  function K(line, bci, expect, method, cls) {
    return { kind: 'byte', cls: cls || 'Shapes', method: method || 'main', bci: bci, expect: expect, line: line };
  }
  // print 那一帧在两轮里的形状（回看用，不重跑）
  function printRound(tag, strAddr, sVal, target, dval) {
    return st([
      F('Shapes', 'main', 53, [L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040'),
        L(1, 'arr', '[LShapes$Shape;', 'Shape[]@0x2000'), L(2, '（迭代用引用）', '[LShapes$Shape;', 'Shape[]@0x2000'),
        L(3, '（长度）', 'I', '2'), L(4, '（下标 i）', 'I', tag), L(5, 's', 'LShapes$Shape;', sVal)], [], '#45'),
      F('Shapes', 'print', 8, [L(0, 's', 'LShapes$Shape;', sVal)],
        [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('String "' + strAddr + '"', 'Ljava/lang/String;'),
         O(sVal, 'LShapes$Shape;')], '#19')],
      { bci: 8, target: target, vtableIndex: 11, cpRef: '#19', dispatch: 'invokevirtual → vtable[11]', round: dval });
  }

  S.push(
    // ── 190 锚点：现场定格 ─────────────────────────────────────────────────
    {
      scene: 'shapes', phase: 's2-end', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J(27, 'for (Shape s : arr)'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 62, kind: 'java' },
      currentThread: 'main', threads: { upsert: [{ tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE',
        stackBase: 0x7239BB400000, stackKb: 1024,
        pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 62, kind: 'java' },
        frames: [F('Shapes', 'main', 62, [L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040'),
          L(1, 'arr', '[LShapes$Shape;', 'Shape[]@0x2000'), L(2, '（迭代用引用）', '[LShapes$Shape;', 'Shape[]@0x2000'),
          L(3, '（长度）', 'I', '2'), L(4, '（下标 i）', 'I', '2')], [], null)], nativeFrames: [] },
        R.threads[1], R.threads[2] ].concat(R.threads.slice(3)) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x2190), end: A(0x100000) }, used: USED_END, gcCount: 0, upsert: ALL_OBJS },
      mt: { loadedCount: 935, metaspaceUsedKb: 769, classSpaceUsedKb: 67, currentClass: 'Shapes$Circle',
            classes: R.classes.concat([SHAPES_K, SHAPE_K, CIRCLE_K, SQUARE_K,
                      { name: 'Shapes$Resolvable', flags: 'ACC_INTERFACE ACC_ABSTRACT', cpCount: 13, classBytes: 216,
                        methods: [{ name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC ACC_ABSTRACT', codeLen: null }] }]) },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: ['shape:circle 12.56636', 'shape:square 9.0'] },
      what: '两轮都跑完了：main 停在 `62: return`，控制台两行已经落定。本阶段不重跑指令，只把 s2-run 写进 pc 的两条分派记录并排摆出来。',
      why: '锚点把 s2-run 留在堆上的 15 个新对象（400B）与五张表全量带过来 —— 少一格就是错帧（V10）。此刻 VM 栈只剩 main 一帧、slot5 的 s 已出作用域，多态的两个候选对象并排躺在 Eden 里。',
      next: '先回看第一轮：步 177 那一帧的分派。',
      cite: 'javap -c -p Shapes.class（print bci 8 = invokevirtual #19）；sources.js 两轮 pc.target 记录；facts.objSizes（Circle/Square 各 24B 实测）'
    },
    // ── 191 第一轮记录 ─────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J(23, 'static void print', 'print', 8),
      threads: printRound('0', 'shape:circle', 'Circle@0x2018',
        'Shapes$Circle.area()D（vtable[11] 的分派结果）', '第一轮'),
      mt: { currentClass: 'Shapes$Circle', classes: [CIRCLE_K] },
      what: '第 1 轮（步 177 的记录）：`8: invokevirtual #19` + 被调对象 Circle@0x2018 自己的那个 klass（compressed klass 在第 8 字节，id 本仓库没采到）→ 它的 vtable[11] = Shapes$Circle.area()D → 12.56636。',
      why: '静态解析给出的目标是 Shapes$Shape.area —— 一个抽象方法，连 Code 属性都没有（117 帧）。真正决定去哪的是那一格里的 Method*。⚠ 这是回看帧、不是现场：src 停在 print 的 bci 8（步 177 那一刻），而此刻真跑的 main 已经停在 62: return（看 pc 面板/锚点帧），两个 bci 不是同一处 —— 本帧只是把 177 那一次的栈帧形状（PrintStream、拼好的字符串、this 三格，this 尚未弹走）搬回来重画一遍。',
      next: '同一格、第二轮：把 currentClass 换成 Square 看槽 11 的变化。',
      cite: '步 177 的 pc（target / vtableIndex / cpRef）；JVMS §5.4.3.3、§6.5 invokevirtual；槽位号推演（s2-layout 141–145 帧）'
    }),
    // ── 192 第二轮记录 ─────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J(23, 'static void print', 'print', 8),
      threads: printRound('1', 'shape:square', 'Square@0x2030',
        'Shapes$Square.area()D（vtable[11] 的分派结果）', '第二轮'),
      mt: { currentClass: 'Shapes$Square', classes: [SQUARE_K] },
      what: '第 2 轮（步 188 的记录）：同一条 `8: invokevirtual #19` + Square@0x2030 自己的那个 klass（同样未采到 id）→ 同一个 vtable[11] = Shapes$Square.area()D → 9.0。',
      why: '两帧的差别只有一处：被调对象的 compressed klass 不同（本仓库只实测过 Object 0x00000d68 / String 0x0000ec10 / [B 0x00006838 三个 id，Shapes 系列一个都没采，所以这里只主张"两个不同的 klass"、不写数字）。槽号、CP 下标、指令字节、bci 全都相同 —— 面板上把 currentClass 从 Circle 切到 Square，vtable 那一行的 target 就换了，这就是"多态"两个字的像素级形状。本帧与 191 帧一样是回看帧：src 在 print bci 8，真跑的 main 停在 62。',
      next: '★ 把两轮的三行数据并到一帧里。',
      cite: '步 188 的 pc（target / vtableIndex / cpRef）；JVMS §6.5 invokevirtual；分派目标推演（布局阶段依据）'
    }),
    // ── 193 ★ 并排对照：一条字节码、一个 CP 项、两个 Method* ───────────────
    f({
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'os', cls: 'Shapes', method: 'print', note: '同一调用点的两次分派并排' },
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 8, kind: 'java', cpRef: '#19',
            vtableIndex: 11, dispatch: 'invokevirtual #19 → vtable[11]',
            targets: ['Shapes$Circle.area()D @步177', 'Shapes$Square.area()D @步188'] },
      threads: printRound('1', 'shape:square', 'Square@0x2030',
        '两个候选：Shapes$Circle.area()D / Shapes$Square.area()D', '并排'),
      mt: { currentClass: 'Shapes$Square', classes: [SQUARE_K] },
      what: '★ 并排：同一条字节码（bci 8、3 字节）、同一个 CP 项（#19 = Methodref Shapes$Shape.area:()D）、同一个槽（vtable[11]）→ 两个不同 Method*（Circle.area / Square.area）。',
      why: '这是整个 S2 的靶心：字节码里没有"哪个实现"的信息，常量池里也没有（#19 指向的是抽象方法），槽号又是共用的 —— 唯一的变量是被调对象 klass 指向的那张表。所以两行输出的差别不在代码里，在数据的第 8 字节（compressed klass）里。',
      next: '再并排看 describe/tag 那两格：槽 12 同源、槽 13 分歧。',
      cite: '步 177 与步 188 的 pc 字段（target / vtableIndex / cpRef 可逐格对账，V11 的"S2 两次 invokevirtual"抽查就是这条）；JVMS §6.5 invokevirtual',
      evidence: { cmd: '并排：Shapes.print 的 bci 8（数据取自步 177 / 步 188）', out: [
        '                       步 177（第一轮）        步 188（第二轮）',
        '字节码                 8: invokevirtual #19    8: invokevirtual #19   ← 一字不差',
        'CP #19                 Methodref Shapes$Shape.area:()D（抽象，无 Code）',
        '被调对象               Circle@0x2018           Square@0x2030',
        'compressed klass       （id 未采集）             （id 未采集）        ← 只主张两者不同',
        'vtable 槽              [11]                    [11]                   ← 同一个槽',
        'Method*                Shapes$Circle.area()D   Shapes$Square.area()D  ← 两个目标',
        '返回（两格）           12.56636                9.0'] }
    }),
    // ── 194 第二个对照：describe(12) 与 tag(13) ────────────────────────────
    f({
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'os', cls: 'Shapes$Shape', method: 'describe', note: 'describe 的 invokevirtual #7 → 槽 13' },
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'describe', bci: 1, kind: 'java', cpRef: '#7',
            vtableIndex: 13, dispatch: 'invokevirtual #7 → vtable[13]（miranda 槽）',
            targets: ['Shapes$Circle.tag()String @步174', 'Shapes$Square.tag()String @步187'] },
      threads: st([
        F('Shapes', 'main', 53, [L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040'),
          L(1, 'arr', '[LShapes$Shape;', 'Shape[]@0x2000'), L(2, '（迭代用引用）', '[LShapes$Shape;', 'Shape[]@0x2000'),
          L(3, '（长度）', 'I', '2'), L(4, '（下标 i）', 'I', '1'), L(5, 's', 'LShapes$Shape;', 'Square@0x2030')], [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Square@0x2030')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Square@0x2030', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 1, [L(0, 'this', 'LShapes$Shape;', 'Square@0x2030')],
          [O('Square@0x2030（this，实际类型 Square）', 'LShapes$Shape;')], '#7')],
        { cpRef: '#7', vtableIndex: 13, dispatch: 'invokevirtual #7 → vtable[13]', target: 'Shapes$Square.tag()String（第二轮）' }),
      mt: { currentClass: 'Shapes$Circle', classes: [CIRCLE_K] },
      what: '第二个对照：describe 的 `1: invokevirtual #7` 打在槽 13（miranda 槽）上，两轮的 Method* 也不同（Circle.tag / Square.tag）；而 print 的 `4: invokevirtual #13 describe` 打在槽 12，两轮同一个 Method*（谁都没覆写 describe）。',
      why: '三格三种命运，全在同一张表里：槽 11 覆写分歧、槽 12 继承同源、槽 13 覆写分歧但源头是接口。itable 里那格（off 0 → tag）两轮都没被查询过 —— 整个 Shapes 场景的 javap 里一条 invokeinterface 都没有（148 帧实测），接口方法是被"类的 invokevirtual"送进 vtable 的。',
      next: '收图：堆上这一场景新增的 15 个对象。',
      cite: 'sources.js describe.instrs bci 1 + Shape.cp #7 Methodref；步 174 / 步 187 的 pc.target；JVMS §5.4.3.3（方法）与 §5.4.3.4（接口方法）、§6.5 invokevirtual / invokeinterface',
      evidence: { cmd: 'javap -c -p Shapes$Shape.class', out: [
        '  java.lang.String describe();',
        '    0: aload_0',
        '    1: invokevirtual #7   // Method Shapes$Shape.tag:()Ljava/lang/String;   ← invokevirtual，不是 invokeinterface',
        '    4: invokedynamic #13  // makeConcatWithConstants:(Ljava/lang/String;)Ljava/lang/String;',
        '    9: areturn' ] }
    }),
    // ── 195 堆上对象分布收图 ───────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm', mapsWindow: 'focus',
      src: { kind: 'os', cls: null, note: 'Eden 收图：本场景新增 15 个对象 / 400B' },
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 62, kind: 'java' },
      heap: { used: USED_END, gen: 'young', tlab: { top: A(0x2190) } },
      maps: { highlight: 'heap (anon)' },
      what: '堆面板收图：Shape[]@0x2000(24B) + Circle@0x2018(24B) + Square@0x2030(24B) = 72B，再加 6 组 String+[B 的 48/56/64/48/56/56 = 328B ⇒ 合计 400B，全部在 TLAB 里从 base+0x2000 连续排到 base+0x2190。',
      why: '地址顺序就是分配顺序 —— 指针碰撞不留碎片，这是"堆只长不掉"的可视化证据：400B 相对 1MB 的 region 连零头都不到，整个 S2 一次 GC 都没发生，15 个对象的 markWord 全是 unlocked / age 0（jol 实测那一格：0x0000000000000001 non-biasable）。六组的大小各不相同：byte[] 按"16B 头 + 正文 + 8 字节对齐"走，所以 6 字符→24B、12 字符→32B、16 字符→32B、21 字符→40B，"48/56/64 各两枚"这种说法是不成立的。字符串常量 "circle"/"square" 是 intern 过的，两个拼接结果则是每次新建（不 intern）。',
      next: '再对一次执行资源的账：栈深峰值、CP 解析计数、TLAB 余量。',
      cite: 'facts.heap（base 0xfc000000 / 64MB / region 1MB / Compressed Oops 32-bit）；facts.objSizes（Circle/Square 24B、String 24B、String.value 的 byte[12]=32B 实测）；对象数组尺寸按 16B 头 + 元素 ×4B 推演、byte[] 按 16B 头 + 1B/元素再 8 对齐推演（byte[12]=32B 那条实测可反推此式）',
      evidence: { cmd: 'GC.heap_info（-Xms64m -Xmx64m 末态口径）', out: [
        ' GC heap after  ->  used 2097552B / 67108864B',
        ' G1 Eden Space: 本场景新增 15 个对象，400B，全在同一个 1MB region 内',
        ' 无 GC 事件（design §十一：堆面板只长不掉）'] }
    }),
    // ── 196 执行资源收图 ───────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: '栈深峰值 / CP 解析计数 / TLAB 余量' },
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 62, kind: 'java' },
      threads: st([F('Shapes', 'main', 62, [L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040'),
        L(1, 'arr', '[LShapes$Shape;', 'Shape[]@0x2000'), L(2, '（迭代用引用）', '[LShapes$Shape;', 'Shape[]@0x2000'),
        L(3, '（长度）', 'I', '2'), L(4, '（下标 i）', 'I', '2')], [], null)]),
      mt: { currentClass: null, loadedCount: 935, metaspaceUsedKb: 769, classSpaceUsedKb: 67 },
      what: '执行资源三笔账：VM 栈最深 4 帧（main → print → describe → tag，步 174/187）；操作数栈峰值 7 格（步 157，正好等于 main 的 max_stack=7）；五个类的 CP 里被指令解析成直接引用的项：Shapes 的 #14/#33/#37/#40/#44/#7/#13/#19/#23/#27/#45、Shape 的 #7/#13、Circle 的 #1/#7/#15、Square 的 #1/#7/#13。',
      why: '解析是惰性的（JVMS §5.4.3）：一条指令第一次用到某个符号引用才写回直接引用，所以"哪些 CP 项被 resolved"就是执行路径的指纹。三条边界要说清：① #58（Class `[LShapes$Shape;`）不在名单里 —— 指令表里没有一条引用它（sources.js 的 main.instrs 逐条可查），它只被 main 的 StackMapTable（locals 第 2/3 格）与 LocalVariableTable（slot1 `arr` 的 sig）用到，而数组类是 anewarray 拿 #14 那个元素类现造的；② 三个 Double 常量（main 的 #35/#42、Circle 的 #13）也不在名单里 —— §5.4.3 对数值常量只是"立即解析成功并标记"，不产生直接引用；③ 第 2 轮并非零新增：Shapes 侧那批（#13/#19/#23/#27/#45）第 1 轮就 resolved 了，但 Shapes$Square 自己的 #1/#7/#13 是第二轮第一次被用到 —— 同一个调用点不需要再解析，需要换的只是被调对象的 klass。这两件事的差别，就是"解析"与"分派"的差别。TLAB 余量 = end − top，还剩 ~1MB，够跑完整个程序。',
      next: '控制台两行结果收尾，S2 结束。',
      cite: 'sources.js 各 cp 项与 instrs（本帧清单 = s2-run 里 mt.classes[].cp 出现过的 state:resolved 项，逐格可回查：#14@步154、#33@步156、#37@步158、Circle #1@步159/#7@步160/#15@步175、#40@步162、#44+Square #1/#7@步163、#7@步170、#13@步172、Shape #7@步173、Shape #13@步176、#19@步177、#45@步169、#23/#27@步181、Square #13@步187）；JVMS §5.4.3、§2.6.3',
      evidence: { cmd: '推演汇总（各帧 cite 的并集）', out: [
        '栈深峰值 4 帧：main → print → describe → tag（步 174 / 187）',
        '操作数栈峰值 7 格 = main 的 max_stack（步 157，两个 double 各占两格）',
        'resolved 名单：Shapes 11 项 / Shape 2 项 / Circle 3 项 / Square 3 项（Square 那三项只在第 2 轮才被用到）',
        '不入名单：#58（无指令引用）、#35/#42/Circle#13 三个 Double（数值常量不产生直接引用）'] }
    }),
    // ── 197 末帧：两行结果 ─────────────────────────────────────────────────
    f({
      tag: 'verified', layer: 'os', focus: 'term',
      src: { kind: 'os', cls: 'Shapes', method: null, note: 'S2 收尾：控制台两行' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'JavaThread::run 返回，main 退出' },
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm' }, frames: [] }] },
      term: { lines: ['shape:circle 12.56636', 'shape:square 9.0'] },
      what: 'S2 终点：控制台两行 `shape:circle 12.56636` / `shape:square 9.0`，来自同一批字节码、同一条 print 的 invokevirtual #19。main 的栈帧弹光，线程回到 VM 侧。',
      why: '两行数字本身没有教学价值，价值在上一帧那张并排表：字节码没变、CP 项没变、槽号没变，变的只有被调对象 klass 那张表里同一格的 Method*。这条不变-变关系是后面 S3（同一段字节码两条线程）与 S4（同一次调用跨语言边界）的地基。',
      next: 'S3 从新的锚点世界起步（JVM 已就绪，Multi 还没加载）。',
      cite: 'java -Xms64m -Xmx64m Shapes 实跑输出两行（V11 场景末帧抽查文本）；JVMS §6.5 invokevirtual',
      evidence: { cmd: 'java -Xms64m -Xmx64m Shapes', out: ['shape:circle 12.56636', 'shape:square 9.0'] }
    })
  );
})();
