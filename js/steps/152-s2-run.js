// 阶段 s2-run（38 帧 / 步 152–189）：main 逐条 —— anewarray/new 的 TLAB 指针碰撞、ldc2_w 的 double 占两格、
// invokespecial <init>、aastore、invokestatic print、describe() 里的 invokevirtual tag、area() 走 vtable[11]、
// invokedynamic 拼接（只点一层）、println 上屏；第二轮换 Square。
// 数据全部来自 js/data/sources.js 的 instrs / locals / cp；操作数栈按 JVMS §2.11 手推（V4 复算）。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;

  var TLAB0 = 0x2000;                       // 本场景 TLAB 起点（下面几 KB 是引导期对象）
  function used(topOff) { return 2097152 + (topOff - TLAB0); }
  function tlab(topOff) { return { top: A(topOff), end: A(0x100000) }; }

  function L(slot, name, sig, val) { return { slot: slot, name: name, sig: sig, val: val }; }
  function O(val, sig) { return { val: val, sig: sig }; }
  // 一个 double 占两格：显式画两格，别糊成一格
  function D2(v) { return [O(v + '（低 32 位）', 'D'), O(v + '（高 32 位：同一 double 的第二格）', 'D')]; }
  function F(klass, method, bci, locals, operands, cpRef, extra) {
    var f = { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
              cpRef: cpRef || null, returnBci: null, monitored: false };
    for (var k in (extra || {})) f[k] = extra[k];
    return f;
  }
  // 主线程栈：frames 自底向上；pc 由栈顶推；分派目标写在 pc 上（V11 之后钉「同槽两目标」）
  function st(frames, extraPc) {
    var t = frames[frames.length - 1];
    var pc = { thread: 'main', klass: t.klass, method: t.method, bci: t.bci, kind: 'java' };
    for (var k in (extraPc || {})) pc[k] = extraPc[k];
    if (t.target && !pc.target) pc.target = t.target;
    if (t.vtableIndex !== undefined && pc.vtableIndex === undefined) pc.vtableIndex = t.vtableIndex;
    if (t.cpRef && !pc.cpRef) pc.cpRef = t.cpRef;
    return { upsert: [{ tid: 'main', state: 'RUNNABLE', pc: pc, frames: frames }] };
  }

  // ── 堆对象 ──────────────────────────────────────────────────────────────
  // markWord 一格统一用 facts._provenance.objSizes.out 里 jol 实测的那一行：Object / Hello / String /
  // byte[] 四个样本全是 0x0000000000000001 (non-biasable; age: 0) —— 低两位 01 = unlocked，
  // JDK 17 已删掉偏向锁，高 32 位没有任何出处，别再写 0x…0001_00000001 那种自造值。
  var MARK0 = '0x0000000000000001（non-biasable; age 0，jol 实测）';
  // compressed klass：只有 Object 0x00000d68 / String 0x0000ec10 / [B 0x00006838 是 jol 实测的（且出自
  // 探针那次进程，不是本次 Shapes 运行）；Shapes 系列一个都没采到 → 只主张"两个不同的 klass"，id 留白。
  var KLASS_UNMEASURED = '0x…（未采到）';
  function shapeObj(off, cls, klassNote, fieldName, val) {
    return { addr: A(off), cls: cls, size: 24, gen: 'young', layout: [
      { off: 0, sz: 8, name: 'markWord', val: MARK0 },
      { off: 8, sz: 4, name: 'compressed klass', val: KLASS_UNMEASURED + klassNote },
      { off: 12, sz: 4, name: 'alignment gap', val: '—（double 要 8 对齐）' },
      { off: 16, sz: 8, name: fieldName, val: val } ] };
  }
  var ARR = { addr: A(0x2000), cls: '[LShapes$Shape;', size: 24, gen: 'young', layout: [
    { off: 0, sz: 8, name: 'markWord', val: MARK0 },
    { off: 8, sz: 4, name: 'compressed klass', val: KLASS_UNMEASURED + '（[LShapes$Shape; 的 ArrayKlass）' },
    { off: 12, sz: 4, name: 'array length', val: '2' },
    { off: 16, sz: 4, name: '[0]', val: '—' },
    { off: 20, sz: 4, name: '[1]', val: '—' } ] };
  function arrWith(a, b) {
    var o = JSON.parse(JSON.stringify(ARR));
    o.layout[3].val = a; o.layout[4].val = b;
    return o;
  }
  // String 的逐字段偏移按 jol 实测段（facts._provenance.objSizes.out 的 @SEC java/lang/String）排：
  // hash@12、coder@16、hashIsZero@17、gap@18、value@20 —— 不是声明序，也不是"value@12"那种画法。
  // byte[] 同理按 @SEC …byte[12] 的实测形状：mark@0 / klass@8 / length@12 / 正文@16 + 8 字节对齐取整。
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
  var CIRCLE = shapeObj(0x2018, 'Shapes$Circle', '｜vtable 14 格，area 在 [11]', 'r', '0.0（未初始化）');
  var SQUARE = shapeObj(0x2030, 'Shapes$Square', '｜vtable 14 格，area 在 [11]', 'side', '0.0（未初始化）');
  var CIRCLE_R = shapeObj(0x2018, 'Shapes$Circle', '｜vtable 14 格，area 在 [11]', 'r', '2.0');
  var SQUARE_S = shapeObj(0x2030, 'Shapes$Square', '｜vtable 14 格，area 在 [11]', 'side', '3.0');

  // ── 局部表 ─────────────────────────────────────────────────────────────
  var ARGS = L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040（长度 0）');
  function mainLocals(level, sVal) {
    var a = [ARGS];
    if (level >= 1) a.push(L(1, 'arr', '[LShapes$Shape;', 'Shape[]@0x2000'));
    if (level >= 2) a.push(L(2, '（迭代用引用）', '[LShapes$Shape;', 'Shape[]@0x2000'));
    if (level >= 3) a.push(L(3, '（长度）', 'I', '2'));
    if (level >= 4) a.push(L(4, '（下标 i）', 'I', String(level - 4)));
    if (sVal) a.push(L(5, 's', 'LShapes$Shape;', sVal));
    return a;
  }

  function f(no, opt) { opt.scene = 'shapes'; opt.phase = 's2-run'; return opt; }
  function B(bci, expect) { return { kind: 'byte', cls: 'Shapes', method: 'main', bci: bci, expect: expect }; }
  function J(line, expect, method, bci, cls) {
    var o = { kind: 'java', cls: cls || 'Shapes', line: line, expect: expect };
    if (method) { o.method = method; o.bci = bci; }
    return o;
  }
  // K = 站在某一条**实测字节码**上的帧：一律 kind:'byte'，expect 写 javap 的助记符。
  // 这些帧早先被写成 kind:'java'，唯一动机是绕开 V4 的 argSlots 缺陷（带对象参数的 invokestatic
  // 被算成 −17 格、depthBefore 变负 → 整帧跳过反算）。缺陷已在 verify.js 修好，降级没有理由留下：
  // 保持 java 就等于自愿退出 V2 指令比对 / V3 连续性 / V4 栈深反算三张网。
  // line 仍然带着，但 kind:'byte' 下渲染层按 bciToLine[bci] 查 LineNumberTable 定 Java 行，不读它。
  function K(line, bci, expect, method, cls, endBci) {
    var o = { kind: 'byte', cls: cls || 'Shapes', method: method || 'main', bci: bci, expect: expect, line: line };
    if (endBci !== undefined && endBci !== null) o.endBci = endBci;   // 段尾：本帧派发 bci..endBci，整段效果落在下一帧
    return o;
  }

  // ── 五张类表（锚点全量用；槽位号推演依据见 s2-layout 141–145 帧） ─────────
  function vt(t11, t13) {
    var a = [], i;
    var OBJ = ['getClass()Ljava/lang/Class;', 'hashCode()I', 'equals(Ljava/lang/Object;)Z', 'clone()Ljava/lang/Object;',
               'toString()Ljava/lang/String;', 'notify()V', 'notifyAll()V', 'wait(J)V', 'wait(JI)V', 'wait()V', 'finalize()V'];
    for (i = 0; i < 11; i++) a.push({ slot: i, self: 'java/lang/Object', m: OBJ[i] });
    a.push({ slot: 11, self: 'Shapes$Shape', m: 'area()D', target: t11, vtableIndex: 11 });
    a.push({ slot: 12, self: 'Shapes$Shape', m: 'describe()Ljava/lang/String;', target: 'Shapes$Shape.describe()（未覆写）' });
    a.push({ slot: 13, self: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: t13, miranda: true });
    return a;
  }
  var TAG_IFACE = '()Ljava/lang/String;';
  var K_SHAPES = { name: 'Shapes', cpCount: 83, flags: 'ACC_PUBLIC ACC_SUPER',
    methods: [{ name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 63, maxStack: 7, maxLocals: 6 },
              { name: 'print', desc: '(LShapes$Shape;)V', flags: 'ACC_STATIC', codeLen: 20, maxStack: 4, maxLocals: 1 }],
    cp: [
      { idx: 7, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'unresolved' },
      { idx: 13, kind: 'Methodref', text: 'Shapes$Shape.describe' + TAG_IFACE, state: 'unresolved' },
      { idx: 14, kind: 'Class', text: 'Shapes$Shape', state: 'unresolved' },
      { idx: 19, kind: 'Methodref', text: 'Shapes$Shape.area:()D', state: 'unresolved' },
      { idx: 23, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;D)Ljava/lang/String;', state: 'unresolved' },
      { idx: 27, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'unresolved' },
      { idx: 33, kind: 'Class', text: 'Shapes$Circle', state: 'unresolved' },
      { idx: 35, kind: 'Double', text: '2.0d', state: 'unresolved' },
      { idx: 37, kind: 'Methodref', text: 'Shapes$Circle."<init>":(D)V', state: 'unresolved' },
      { idx: 40, kind: 'Class', text: 'Shapes$Square', state: 'unresolved' },
      { idx: 42, kind: 'Double', text: '3.0d', state: 'unresolved' },
      { idx: 44, kind: 'Methodref', text: 'Shapes$Square."<init>":(D)V', state: 'unresolved' },
      { idx: 45, kind: 'Methodref', text: 'Shapes.print:(LShapes$Shape;)V', state: 'unresolved' },
      { idx: 58, kind: 'Class', text: '[LShapes$Shape;', state: 'unresolved' }] };
  var K_SHAPE = { name: 'Shapes$Shape', cpCount: 45, flags: 'ACC_ABSTRACT ACC_SUPER', superName: 'java/lang/Object',
    interfaces: ['Shapes$Resolvable'], fields: [],
    methods: [{ name: '<init>', desc: '()V', flags: '', codeLen: 5 },
              { name: 'area', desc: '()D', flags: 'ACC_ABSTRACT', codeLen: null, vtableIndex: 11 },
              { name: 'describe', desc: TAG_IFACE, flags: '', codeLen: 10, maxStack: 1, maxLocals: 1, vtableIndex: 12 }],
    cp: [{ idx: 7, kind: 'Methodref', text: 'Shapes$Shape.tag' + TAG_IFACE, state: 'unresolved' },
         { idx: 13, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;)' + TAG_IFACE, state: 'unresolved' },
         { idx: 36, kind: 'String', text: 'shape:\\u0001', state: 'unresolved' }],
    vtable: vt('abstract → AbstractMethodError 入口', 'abstract（miranda 槽）') };
  var K_CIRCLE = { name: 'Shapes$Circle', cpCount: 31, flags: 'ACC_SUPER', superName: 'Shapes$Shape', interfaces: [],
    fields: [{ name: 'r', sig: 'D', flags: '', offset: 16 }], size: 24,
    methods: [{ name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 },
              { name: 'area', desc: '()D', flags: '', codeLen: 14, maxStack: 4, maxLocals: 1, vtableIndex: 11 },
              { name: 'tag', desc: TAG_IFACE, flags: 'ACC_PUBLIC', codeLen: 3, maxStack: 1, maxLocals: 1, vtableIndex: 13 }],
    cp: [{ idx: 1, kind: 'Methodref', text: 'Shapes$Shape."<init>":()V', state: 'unresolved' },
         { idx: 7, kind: 'Fieldref', text: 'Shapes$Circle.r:D', state: 'unresolved' },
         { idx: 13, kind: 'Double', text: '3.14159d', state: 'unresolved' },
         { idx: 15, kind: 'String', text: 'circle', state: 'unresolved' }],
    vtable: vt('Shapes$Circle.area()D', 'Shapes$Circle.tag' + TAG_IFACE),
    itable: [{ offset: 0, iface: 'Shapes$Resolvable', m: 'tag' + TAG_IFACE, target: 'Shapes$Circle.tag' + TAG_IFACE }] };
  var K_SQUARE = { name: 'Shapes$Square', cpCount: 29, flags: 'ACC_SUPER', superName: 'Shapes$Shape', interfaces: [],
    fields: [{ name: 'side', sig: 'D', flags: '', offset: 16 }], size: 24,
    methods: [{ name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 },
              { name: 'area', desc: '()D', flags: '', codeLen: 10, maxStack: 4, maxLocals: 1, vtableIndex: 11 },
              { name: 'tag', desc: TAG_IFACE, flags: 'ACC_PUBLIC', codeLen: 3, maxStack: 1, maxLocals: 1, vtableIndex: 13 }],
    cp: [{ idx: 1, kind: 'Methodref', text: 'Shapes$Shape."<init>":()V', state: 'unresolved' },
         { idx: 7, kind: 'Fieldref', text: 'Shapes$Square.side:D', state: 'unresolved' },
         { idx: 13, kind: 'String', text: 'square', state: 'unresolved' }],
    vtable: vt('Shapes$Square.area()D', 'Shapes$Square.tag' + TAG_IFACE),
    itable: [{ offset: 0, iface: 'Shapes$Resolvable', m: 'tag' + TAG_IFACE, target: 'Shapes$Square.tag' + TAG_IFACE }] };
  var K_IFACE = { name: 'Shapes$Resolvable', cpCount: 13, flags: 'ACC_INTERFACE ACC_ABSTRACT', classBytes: 216,
    methods: [{ name: 'tag', desc: TAG_IFACE, flags: 'ACC_PUBLIC ACC_ABSTRACT', codeLen: null }] };
  var CLASSES = R.classes.concat([K_SHAPES, K_SHAPE, K_CIRCLE, K_SQUARE, K_IFACE]);

  S.push(
    // ── 152 锚点 ───────────────────────────────────────────────────────────
    {
      scene: 'shapes', phase: 's2-run', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J(26, 'Shape[] arr'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: null, kind: 'java' },
      currentThread: 'main', threads: { upsert: R.threads },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: tlab(TLAB0), used: used(TLAB0), gcCount: 0, upsert: R.objs },
      mt: { loadedCount: 935, metaspaceUsedKb: 769, classSpaceUsedKb: 67, currentClass: 'Shapes', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: '链接与布局都定下来了，`Shapes.main` 即将按下第 0 条指令。锚点把五个 InstanceKlass（含 vtable/itable）与 TLAB 起点 base+0x2000 全量带过来。',
      why: '从这一帧起才真跑字节码。main 的 max_stack=7、max_locals=6 是 s2-load 第 115 帧实测的两条上界，本阶段每一帧的操作数栈都不会越过 7。',
      next: '0: iconst_2 —— 数组长度先上栈。',
      cite: 'javap -c -p -l Shapes.class（sources.js methods["main:([Ljava/lang/String;)V"]：36 条指令 / lineNumberTable 26→0、27→31、28→62 / jumpTargets 42→62、59→39）'
    },
    // ── 153 ────────────────────────────────────────────────────────────────
    f(153, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(0, 'iconst_2'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 0, kind: 'java' },
      threads: st([F('Shapes', 'main', 0, [ARGS], [], null)]),
      what: '`0: iconst_2`：把常量 2 压栈（栈上第 1 格）。它是紧跟其后的 anewarray 的数组长度。',
      next: 'bci 1 的 anewarray #14 要消耗这一格，换回一个 Shape[2] 的引用。',
      cite: 'sources.js main bci 0 = iconst_2；JVMS §6.5 iconst'
    }),
    // ── 154 ────────────────────────────────────────────────────────────────
    f(154, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(1, 'anewarray'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 1, kind: 'java' },
      threads: st([F('Shapes', 'main', 1, [ARGS], [O('2', 'I')], '#14')]),
      what: '`1: anewarray #14`（3 字节，下一条在 bci 4）：#14 是 Class 项 `Shapes$Shape`，弹掉栈上的长度，压回一个长度为 2 的 `Shape[]` 引用。',
      why: 'anewarray 只建数组对象、不填元素 —— 元素是后面两次 aastore 写进去的。元素类型是 Shape（静态类型），这才有"数组协变"和 aastore 的运行时类型检查。',
      next: '下一帧堆上长出 Shape[]@0x2000：TLAB 指针第一次碰撞。',
      cite: 'sources.js main instrs bci 1（size 3）+ Shapes.cp #14 Class Shapes$Shape；JVMS §6.5 anewarray、§2.4 与 §5.3.3（数组类的创建）',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 14, kind: 'Class', text: 'Shapes$Shape', state: 'resolved' }] }] }
    }),
    // ── 155 ────────────────────────────────────────────────────────────────
    f(155, {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: K(26, 4, 'dup', 'main', 'Shapes', 6),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 4, kind: 'java' },
      threads: st([F('Shapes', 'main', 4, [ARGS], [O('Shape[]@0x2000', '[LShapes$Shape;')], null)]),
      heap: { used: used(0x2018), tlab: tlab(0x2018), upsert: [ARR] },
      what: '数组对象已在堆上：markWord 8B + compressed klass 4B + length 4B + 2 个压缩 oop ×4B = 24B；TLAB 的 top 从 base+0x2000 撞到 base+0x2018。此刻即将执行 `4: dup`。',
      why: '指针碰撞（bump-the-pointer）：Eden 是连续块，分配只是 `ret = top; top += size`，一条加法和一次边界比较，不加锁也不翻空闲链表 —— 这就是 TLAB 存在的全部理由（每个 JavaThread 一段私有 top/end）。24B 是按压缩 oops（facts.flags.UseCompressedOops=true）推演的：对象数组头 16B + 2×4B，本身已 8 对齐，无需尾部填充。顺带一个否定证据：数组对象的类不是解析常量池 #58（`[LShapes$Shape;`）来的 —— 指令表里没有任何一条引用 #58（它只出现在 main 的 StackMapTable 里），HotSpot 是拿 #14 那个元素类现造出 ArrayKlass 的，所以 #58 到此仍是 unresolved。',
      next: '下一帧：dup（复制数组引用，两次 aastore 各要用掉一份）与紧随的 iconst_0、new #33 一起落 —— 栈上四格，Circle@0x2018 刚碰出来。',
      cite: 'JVMS §6.5 anewarray；facts.flags（UseCompressedOops / ObjectAlignmentInBytes=8）；sources.js Shapes.main 的 instrs（无一条 operand 是 #58）+ cp #58 Class "[LShapes$Shape;"；数组尺寸与 TLAB 行为属实现层推演（design §七）',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 58, kind: 'Class', text: '[LShapes$Shape;', state: 'unresolved' }] }] }
    }),
    // ── 156 ────────────────────────────────────────────────────────────────
    f(156, {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: K(26, 9, 'dup', 'main', 'Shapes', 10),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 9, kind: 'java' },
      threads: st([F('Shapes', 'main', 9, [ARGS],
        [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'), O('0', 'I'),
         O('Circle@0x2018（未初始化）', 'LShapes$Circle;')], '#33')]),
      heap: { used: used(0x2030), tlab: tlab(0x2030), upsert: [CIRCLE] },
      what: '`5: iconst_0 / 6: new #33` 两条的效果：索引 0 上栈、Circle@0x2018 分配出来（top 0x2018 → 0x2030，第二次碰撞 24B）。此刻栈上四格，即将执行 `9: dup`。',
      why: 'new 只分配、不初始化：字段 r 此刻还是 0.0，markWord 是 unlocked/age 0。这就是 JVMS 允许"未初始化引用"短暂留在栈上的窗口 —— 校验器要求它必须马上被 invokespecial 消费掉（§4.9.2），否则 VerifyError。',
      next: 'bci 10 的 ldc2_w #35 要一次压两格 —— double 是 category 2。',
      cite: 'sources.js main instrs bci 5/6/9 + cp #33 Class Shapes$Circle；JVMS §6.5 new、§4.9.2 结构性约束；facts.objSizes["Shapes$Circle"]=24',
      mt: { currentClass: 'Shapes$Circle', classes: [{ name: 'Shapes', cp: [{ idx: 33, kind: 'Class', text: 'Shapes$Circle', state: 'resolved' }] }] }
    }),
    // ── 157 ★ double 占两格 ───────────────────────────────────────────────
    f(157, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(26, 13, 'invokespecial #37'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 13, kind: 'java', cpRef: '#37' },
      threads: st([F('Shapes', 'main', 13, [ARGS],
        [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'), O('0', 'I'),
         O('Circle@0x2018', 'LShapes$Circle;'), O('Circle@0x2018', 'LShapes$Circle;')].concat(D2('2.0d')), '#37')]),
      what: '★ `10: ldc2_w #35 // double 2.0d` 一条指令压两格：栈深从 5 涨到 7（正好顶到 max_stack=7），而 bci 从 10 跳到 13 —— 指令本身 3 字节。',
      why: 'JVMS §2.11.1：long/double 是 category 2 常量，各占两个连续栈格，任何一条指令都不能只碰其中一半。常量池同理：#35 是 Double，#36 因此是空号（113 帧对过账）。局部表也是一个规矩：Circle.<init> 的 max_locals=3，因为参数 r 占了 slot1+slot2。',
      next: 'bci 13 的 invokespecial #37 会把 this + 两格 double 一共三格吞进 Circle.<init> 的新栈帧。',
      cite: 'sources.js main bci 10（ldc2_w，size 3）+ cp #35 Double 2.0d / #36 缺号 + methods["<init>:(D)V"].maxLocals=3；JVMS §2.11.1、§6.5 ldc2_w',
      evidence: { cmd: 'javap -c -p Shapes.class（Shapes.main 的前 17 条）', out: [
        ' 0: iconst_2', ' 1: anewarray     #14   // class Shapes$Shape', ' 4: dup', ' 5: iconst_0',
        ' 6: new           #33   // class Shapes$Circle', ' 9: dup',
        '10: ldc2_w        #35   // double 2.0d', '13: invokespecial #37   // Method Shapes$Circle."<init>":(D)V', '16: aastore' ] }
    }),
    // ── 158 ────────────────────────────────────────────────────────────────
    f(158, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Circle', method: '<init>', bci: 0, expect: 'aload_0' },
      pc: { thread: 'main', klass: 'Shapes$Circle', method: '<init>', bci: 0, kind: 'java',
            target: 'Shapes$Circle.<init>(D)V', cpRef: '#37' },
      threads: st([
        F('Shapes', 'main', 13, [ARGS], [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'),
          O('0', 'I'), O('Circle@0x2018', 'LShapes$Circle;')], '#37'),
        F('Shapes$Circle', '<init>', 0, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018'), L(1, 'r', 'D', '2.0')], [], '#1')]),
      what: 'invokespecial 的栈帧切换：新帧压栈，局部表 slot0=this、slot1+slot2=r（double 两格），操作数栈是空的。main 那一帧剩 4 格 —— 三格已经被 callee 拿走。',
      why: '这就是"传参"的物理动作：调用方的栈格被拷进被调方的局部槽，两个 double 格一起搬。LocalVariableTable 实测 r 就在 slot1，签名 D。',
      next: '构造器第一件事不是写 r，而是先 aload_0 再 invokespecial 父类 <init>。',
      cite: 'sources.js methods["<init>:(D)V"] 的 locals（slot0 this / slot1 r:D）与 instrs；JVMS §2.6.1、§6.5 invokespecial',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 37, kind: 'Methodref', text: 'Shapes$Circle."<init>":(D)V', state: 'resolved' }] }] }
    }),
    // ── 159 ────────────────────────────────────────────────────────────────
    f(159, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Circle', method: '<init>', bci: 1, endBci: 5, expect: 'invokespecial' },
      pc: { thread: 'main', klass: 'Shapes$Circle', method: '<init>', bci: 1, kind: 'java',
            target: 'Shapes$Shape.<init>()V（invokespecial：专到，不查 vtable）', cpRef: '#1' },
      threads: st([
        F('Shapes', 'main', 13, [ARGS], [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'),
          O('0', 'I'), O('Circle@0x2018', 'LShapes$Circle;')], '#37'),
        F('Shapes$Circle', '<init>', 1, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018'), L(1, 'r', 'D', '2.0')],
          [O('Circle@0x2018', 'LShapes$Circle;')], '#1')]),
      what: '`1: invokespecial #1 // Shapes$Shape."<init>":()V`：this 压栈，即将调父类构造器 —— 而父类构造器又 invokespecial Object.<init>。三层 <init> 在这一帧一次走完。',
      why: 'invokespecial 的分派方式与 invokevirtual 相反：链接期解析出的 Method* 就是目标，运行时不查 vtable（150 帧推过为什么：查了就会永远回到 Circle.<init>）。子类实际类型是 Circle 也不影响这一跳。',
      next: '回来之后 `4: aload_0 / 5: dload_1 / 6: putfield #7` 才真正写 r。',
      cite: 'sources.js Circle.cp #1 = Methodref Shapes$Shape."<init>":()V；JVMS §6.5 invokespecial、§5.4.3.3',
      mt: { classes: [{ name: 'Shapes$Circle', cp: [{ idx: 1, kind: 'Methodref', text: 'Shapes$Shape."<init>":()V', state: 'resolved' }] }] }
    }),
    // ── 160 ────────────────────────────────────────────────────────────────
    f(160, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(11, 6, 'putfield #7', '<init>', 'Shapes$Circle'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: '<init>', bci: 6, kind: 'java', cpRef: '#7' },
      threads: st([
        F('Shapes', 'main', 13, [ARGS], [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'),
          O('0', 'I'), O('Circle@0x2018', 'LShapes$Circle;')], '#37'),
        F('Shapes$Circle', '<init>', 6, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018'), L(1, 'r', 'D', '2.0')],
          [O('Circle@0x2018', 'LShapes$Circle;')].concat(D2('2.0')), '#7')]),
      what: '`4: aload_0 / 5: dload_1 / 6: putfield #7 // Field r:D`（这 4、5 两条是纯搬栈，并成一帧）：栈上凑齐"对象引用 + 两格 double"三格，putfield 一口吞掉。',
      why: 'putfield 的字段偏移来自 136 帧排出来的表：#7 解析后是 `Circle.r`，偏移 16。写这个字段不产生新对象，只是把 8 字节搬进 0x2018+16。栈深 3 → 0，正好是 max_stack=3 的上界。',
      next: 'bci 9 的 return 弹掉这一帧，把 4 格还给 main。',
      cite: 'sources.js Circle.instrs bci 4/5/6 + cp #7 Fieldref Shapes$Circle.r:D；JVMS §6.5 putfield、§2.11.1',
      mt: { classes: [{ name: 'Shapes$Circle', cp: [{ idx: 7, kind: 'Fieldref', text: 'Shapes$Circle.r:D', state: 'resolved' }] }] }
    }),
    // ── 161 ────────────────────────────────────────────────────────────────
    f(161, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(26, 16, 'aastore', 'main', 'Shapes', 23),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 16, kind: 'java' },
      threads: st([F('Shapes', 'main', 16, [ARGS],
        [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'), O('0', 'I'),
         O('Circle@0x2018', 'LShapes$Circle;')], null)]),
      heap: { upsert: [CIRCLE_R] },
      what: 'Circle.<init> 返回（帧弹出），main 的操作数栈回到 4 格；对象里的 r 已经是 2.0。紧接着 `16: aastore` 要把这个圆塞进数组第 0 格。',
      why: 'aastore 一次弹三格：arrayref、index、value。这里 arrayref 与 value 都是"更早的 dup 留下来的副本" —— javac 用 dup 把引用复制给构造器和数组各一份，这就是 156/157 帧栈上两格同一个 Circle@0x2018 的来由。',
      next: '下一帧 arr[0] 填上 Circle@0x2018，栈上只剩一份数组引用。',
      cite: 'sources.js main instrs bci 13 → 16（invokespecial size 3）；JVMS §6.5 aastore、§2.11.1'
    }),
    // ── 162 ────────────────────────────────────────────────────────────────
    f(162, {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: K(26, 26, 'invokespecial #44', 'main', 'Shapes', 30),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 26, kind: 'java', cpRef: '#42' },
      threads: st([F('Shapes', 'main', 26, [ARGS],
        [O('Shape[]@0x2000', '[LShapes$Shape;'), O('Shape[]@0x2000', '[LShapes$Shape;'), O('1', 'I'),
         O('Square@0x2030', 'LShapes$Square;'), O('Square@0x2030', 'LShapes$Square;')].concat(D2('3.0d')), '#44')]),
      heap: { used: used(0x2048), tlab: tlab(0x2048), upsert: [SQUARE, arrWith('Circle@0x2018', '—')] },
      what: '`17: dup / 18: iconst_1 / 19: new #40 / 22: dup / 23: ldc2_w #42 // double 3.0d` 一口气走完（与 Circle 那五条同构，故并成一帧）：Square@0x2030 分配出来，TLAB 第三次碰撞 top → base+0x2048。',
      why: '两个对象在堆上紧邻、中间没有空隙 —— 这正是指针碰撞的前提：Eden 内不回收，所以空闲空间必然连续。arr[0] 此刻已经是 Circle@0x2018（上一帧的 aastore 落的）。',
      next: 'bci 26 的 invokespecial #44 进 Square.<init>，参数 3.0d 又是两格。',
      cite: 'sources.js main instrs bci 17..26 + cp #40 Class Shapes$Square / #42 Double 3.0d（#43 空号）；JVMS §6.5 new',
      mt: { currentClass: 'Shapes$Square', classes: [{ name: 'Shapes', cp: [
        { idx: 40, kind: 'Class', text: 'Shapes$Square', state: 'resolved' },
        { idx: 44, kind: 'Methodref', text: 'Shapes$Square."<init>":(D)V', state: 'unresolved' }] }] }
    }),
    // ── 163 ────────────────────────────────────────────────────────────────
    f(163, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(26, 31, 'aload_1', 'main', 'Shapes', 37),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 31, kind: 'java' },
      threads: st([F('Shapes', 'main', 31, mainLocals(1), [], null)]),
      heap: { used: used(0x2048), upsert: [SQUARE_S, arrWith('Circle@0x2018', 'Square@0x2030')] },
      what: 'Square 的 <init> 与第二次 aastore 同构，一帧带过（`26 invokespecial / 29 aastore / 30 astore_1`）：side=3.0 写好、arr[1]=Square@0x2030、数组引用被存进 slot1，栈又空了。',
      why: '此刻局部表只有 args(0) 与 arr(1) —— LocalVariableTable 实测 arr 的作用域从 bci 31 才开始，正好是这一帧之后的那一条。循环要用的 slot2/3/4 还没被写过，别提前画。',
      next: '进 for 循环头 bci 39（StackMapTable 的 full_frame 就落在那）。',
      cite: 'sources.js main instrs bci 29/30 + locals（args slot0 end63、arr slot1 start31、s slot5 start51 end56）与 stackMap 文本；Square.cp #1 Methodref Shapes$Shape."<init>":()V / #7 Fieldref Shapes$Square.side:D（这两项是 26 那次 invokespecial 进 Square.<init> 才解析的，与 Circle 的 159/160 两帧同构）；JVMS §4.7.4、§2.6.1',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 44, kind: 'Methodref', text: 'Shapes$Square."<init>":(D)V', state: 'resolved' }] },
                      { name: 'Shapes$Square', cp: [{ idx: 1, kind: 'Methodref', text: 'Shapes$Shape."<init>":()V', state: 'resolved' },
                                                   { idx: 7, kind: 'Fieldref', text: 'Shapes$Square.side:D', state: 'resolved' }] }] }
    }),
    // ── 164 ────────────────────────────────────────────────────────────────
    f(164, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(27, 39, 'iload 4', 'main', 'Shapes', 41),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 39, kind: 'java' },
      threads: st([F('Shapes', 'main', 39, mainLocals(4), [], null)]),
      what: '循环脚手架（31..37 一帧带过：aload_1/astore_2 把数组再存一份到 slot2，aload_2/arraylength/istore_3 取长度 2 进 slot3，iconst_0/istore 4 让 i=0）：现在站在 bci 39 的循环头。',
      why: '为什么"数组要存两份"（slot1 和 slot2）：增强 for 被脱成经典 for，编译器不敢假定 slot1 之后还有人用，就在 slot2 另存一份迭代用 —— 这是 javac 的形状，不是 JVM 的机制。此刻 StackMapTable 里那一格 full_frame 写得很明白：locals = [String[], Shape[], Shape[], int, int]、stack = []，正好和这一帧的图对上。',
      next: 'bci 41/42 要比较 i 与长度。',
      cite: 'sources.js main.stackMap（offset_delta 39 的 full_frame，locals 五格 / stack 空）+ bciToLine 39→27；JVMS §4.7.4、§2.6.1',
      evidence: { cmd: 'javap -c -l Shapes.class（StackMapTable + LocalVariableTable）', out: [
        '    StackMapTable: number_of_entries = 2',
        '      frame_type = 255 /* full_frame */  offset_delta = 39',
        '      locals = [ class "[Ljava/lang/String;", class "[LShapes$Shape;", class "[LShapes$Shape;", int, int ]',
        '      stack = []',
        '  LocalVariableTable: 0 args / 31 arr / 51 s' ] }
    }),
    // ── 165 ────────────────────────────────────────────────────────────────
    f(165, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(27, 42, 'if_icmpge 62'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 42, kind: 'java' },
      threads: st([F('Shapes', 'main', 42, mainLocals(4), [O('0（i）', 'I'), O('2（长度）', 'I')], null)]),
      what: '`39: iload 4 / 41: iload_3 / 42: if_icmpge 62`：栈上两格 int，比较 0 ≥ 2 为假 → 不跳，落到 bci 45 的循环体。',
      why: 'if_icmpge 弹两格、压 0（栈深 2 → 0），跳转目标 62 是 facts.jumpTargets 里登记为 42→[62] 的实测边；另一条边 59→[39] 是回边。V3 就是拿这两条边核我的跳跃帧的。',
      next: 'bci 45 从数组里取元素。',
      cite: 'sources.js main.jumpTargets {"42":[62],"59":[39]} + instrs bci 39/41/42；JVMS §6.5 if_icmpge',
      mt: {}
    }),
    // ── 166 ────────────────────────────────────────────────────────────────
    f(166, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(27, 45, 'aload_2', 'main', 'Shapes', 46),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 45, kind: 'java' },
      threads: st([F('Shapes', 'main', 45, mainLocals(4), [], null)]),
      what: '`45: aload_2`：即将把迭代用的数组引用（slot2 那份副本）压回栈 —— 执行前栈是空的，执行后栈深 1。',
      next: 'bci 46 压下标 4、48 的 aaload 取值。',
      cite: 'sources.js main instrs bci 45；JVMS §6.5 aload_2'
    }),
    // ── 167 ────────────────────────────────────────────────────────────────
    f(167, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(27, 48, 'aaload'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 48, kind: 'java' },
      threads: st([F('Shapes', 'main', 48, mainLocals(4), [O('Shape[]@0x2000', '[LShapes$Shape;'), O('0（i）', 'I')], null)]),
      what: '`46: iload 4` 把下标 0 压栈（并入本帧），现在栈上是 (arrayref, index)，`48: aaload` 要弹两格、压回那一格的引用。',
      why: 'aaload 取出的是引用，静态类型由数组元素类型决定 —— 也就是 `Shapes$Shape`。这一刻 JVM 只知道"一个 Shape"，不知道它是圆：这就是多态的输入端。',
      next: 'bci 49 的 astore 5 把它存进 slot5。',
      cite: 'sources.js main instrs bci 46/48；JVMS §6.5 aaload、§4.10.2.4（数组元素类型）'
    }),
    // ── 168 ────────────────────────────────────────────────────────────────
    f(168, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(27, 49, 'astore', 'main', 'Shapes', 51),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 49, kind: 'java' },
      threads: st([F('Shapes', 'main', 49, mainLocals(4), [O('Circle@0x2018（静态类型 Shapes$Shape）', 'LShapes$Shape;')], null)]),
      what: '`48: aaload` 的效果：栈上是 Circle@0x2018，但它的签名写的是 `LShapes$Shape;`。`49: astore 5` 马上把它存进 slot5。',
      why: '注意 slot5 而不是 slot2：局部槽位是编译器分的，s 排在 for 的脚手架后面。这个引用对象在堆里只有一个（0x2018），"静态类型 Shape / 实际类型 Circle"只是类型系统的一句话 —— 对象自己的 compressed klass 一直指着 Circle 的 InstanceKlass，分派看的是它。',
      next: 'bci 51/53：aload 5 → invokestatic print。',
      cite: 'sources.js main.instrs bci 49 + locals（s: slot5, sig LShapes$Shape;, start 51 end 56）；JVMS §2.6.1、§6.5 astore',
      mt: {}
    }),
    // ── 169 ────────────────────────────────────────────────────────────────
    f(169, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(27, 53, 'invokestatic #45'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 53, kind: 'java', cpRef: '#45' },
      threads: st([F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [O('Circle@0x2018', 'LShapes$Shape;')], '#45')]),
      what: '`51: aload 5 / 53: invokestatic #45 // Method Shapes.print:(LShapes$Shape;)V`（两条并一帧）：s 上栈，即将静态调用 print。',
      why: 'invokestatic 没有接收者、没有 vtable —— 方法在链接期就定死了。这一帧之后栈深从 1 变 0（弹掉参数），新帧压上。',
      next: 'print 的第一条是 getstatic #7：取 System.out。',
      cite: 'sources.js main.instrs bci 51/53 + cp #45 Methodref Shapes.print:(LShapes$Shape;)V；JVMS §6.5 invokestatic',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 45, kind: 'Methodref', text: 'Shapes.print:(LShapes$Shape;)V', state: 'resolved' }] }] }
    }),
    // ── 170 ────────────────────────────────────────────────────────────────
    f(170, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes', method: 'print', bci: 0, expect: 'getstatic' },
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 0, kind: 'java', cpRef: '#7' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 0, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')], [], '#7')]),
      what: 'print 的帧压上（栈深 2）：局部 slot0 = s = Circle@0x2018，操作数栈空，即将执行 `0: getstatic #7 // Field java/lang/System.out`。',
      why: '静态方法的局部表从参数开始、没有 this —— 这是它和实例方法在帧形状上的唯一区别。System.out 早在 bootstrap 阶段就由 setOut0 放进堆了，getstatic 只是取引用。',
      next: '下一帧栈上多一格 PrintStream，s 随后被 aload_0 压上。',
      cite: 'sources.js methods["print:(LShapes$Shape;)V"]（maxStack 4 / maxLocals 1 / instrs 8）；JVMS §2.6.1、§6.5 getstatic',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 7, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'resolved' }] }] }
    }),
    // ── 171 ────────────────────────────────────────────────────────────────
    f(171, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes', method: 'print', bci: 3, expect: 'aload_0' },
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 3, kind: 'java' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 3, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')], [O('PrintStream@0x200', 'Ljava/io/PrintStream;')], '#7')]),
      what: 'getstatic 的效果：栈上一格 PrintStream@0x200（堆面板里那个引导期就在的 PrintStream）。即将 `3: aload_0` 把 s 压上。',
      why: '控制台那一格不是新对象：PrintStream 是 S1 的 System.<clinit> + setOut0 建好的，S2 只是又一次 getstatic 取引用 —— 这也是每个场景的锚点都带着它的原因。',
      next: 'bci 4：invokevirtual #13 describe —— 第一次真正的虚分派。',
      cite: 'sources.js print.instrs bci 0/3；JVM.READY.objs 里的 java/io/PrintStream@0x200；JVMS §6.5 aload_0'
    }),
    // ── 172 ★ 第一次 invokevirtual ─────────────────────────────────────────
    f(172, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes', method: 'print', bci: 4, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 4, kind: 'java',
            target: 'Shapes$Shape.describe()Ljava/lang/String;（静态解析目标）', cpRef: '#13' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Circle@0x2018', 'LShapes$Shape;')], '#13')]),
      what: '`4: invokevirtual #13 // Method Shapes$Shape.describe:()Ljava/lang/String;`：栈上 (PrintStream, Shape 引用)，#13 静态解析到 Shapes$Shape.describe。',
      why: 'describe 在 Shape 的 vtable[12]，Circle/Square 谁都没覆写它 → 两轮的 Method* 相同。这一格和 177 帧的 #19（area，槽 11，两轮不同）是同一条方法链上的对照：同一个 print、同一个 klass，一个必分派、一个虚分派。',
      next: '下一帧压出 describe 的新栈帧，this = Circle@0x2018。',
      cite: 'sources.js print.instrs bci 4 + Shapes.cp #13 Methodref Shapes$Shape.describe:()Ljava/lang/String;；JVMS §5.4.3.3、§6.5 invokevirtual',
      mt: { classes: [{ name: 'Shapes', cp: [{ idx: 13, kind: 'Methodref', text: 'Shapes$Shape.describe:()Ljava/lang/String;', state: 'resolved' }] }] }
    }),
    // ── 173 ★ describe 里的 tag ────────────────────────────────────────────
    f(173, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Shape', method: 'describe', bci: 1, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'describe', bci: 1, kind: 'java',
            target: 'Shapes$Shape.tag()Ljava/lang/String; → vtable[13]（miranda 槽）', cpRef: '#7', vtableIndex: 13 },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Circle@0x2018', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 1, [L(0, 'this', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('Circle@0x2018（this，实际类型 Circle）', 'LShapes$Shape;')], '#7')]),
      what: 'describe 的 `1: invokevirtual #7 // Shapes$Shape.tag:()Ljava/lang/String;` —— 助记符是 invokevirtual，不是 invokeinterface（148 帧实测过）。栈深 1：只有一个 this。',
      why: '被调者是 this、静态类型是 Shapes$Shape（一个类），所以 javac 引用类的方法；解析沿"Shape → 父接口 Resolvable"找到 tag，落到 Shape 的 vtable[13]（布局阶段补的 miranda 槽）。itable 在这一格根本没参与 —— 接口方法一旦被类继承并在类上调用，走的就是 vtable。',
      next: '下一帧压 tag 的新栈帧；槽 13 里此刻是 Circle.tag。',
      cite: 'sources.js describe.instrs bci 1 + Shape.cp #7 Methodref Shapes$Shape.tag:()Ljava/lang/String;；JVMS §5.4.3.3 第 4 步、§6.5 invokevirtual',
      mt: { currentClass: 'Shapes$Shape', classes: [{ name: 'Shapes$Shape', cp: [{ idx: 7, kind: 'Methodref', text: 'Shapes$Shape.tag:()Ljava/lang/String;', state: 'resolved' }] }] }
    }),
    // ── 174 ────────────────────────────────────────────────────────────────
    f(174, {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Circle', method: 'tag', bci: 0, expect: 'ldc' },
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'tag', bci: 0, kind: 'java',
            target: 'Shapes$Circle.tag()Ljava/lang/String;（vtable[13] 的分派结果）', vtableIndex: 13, cpRef: '#15' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Circle@0x2018', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 1, [L(0, 'this', 'LShapes$Shape;', 'Circle@0x2018')], [], '#7'),
        F('Shapes$Circle', 'tag', 0, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018')], [], '#15')]),
      mt: { currentClass: 'Shapes$Circle', classes: [{ name: 'Shapes$Circle',
        vtable: K_CIRCLE.vtable, itable: K_CIRCLE.itable }] },
      what: '栈深 4 帧（main → print → describe → tag）。分派已经发生完：解释器读 Circle 的 vtable[13] 拿到 Shapes$Circle.tag 的 Method*，压了新栈帧；describe 那一帧的操作数栈此刻是空的（this 已被弹掉）。',
      why: '为什么 describe 的栈是 0 格：invokevirtual 弹出接收者，新帧把它当 slot0。"多态"在图上就这么点动静 —— 一次数组下标，没有二分、没有遍历继承链。itable 里那格 off 0 → Circle.tag 同时存在，但这条调用点没查它。',
      next: '`0: ldc #15 // String circle`：常量池里的字符串字面量此刻才实例化。',
      cite: 'JVMS §6.5 invokevirtual 的运行时分派、§5.4.6；槽位号推演（见 s2-layout 141–145 帧的依据）'
    }),
    // ── 175 ────────────────────────────────────────────────────────────────
    f(175, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Circle', method: 'tag', bci: 2, expect: 'areturn' },
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'tag', bci: 2, kind: 'java', cpRef: '#15' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Circle@0x2018', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 1, [L(0, 'this', 'LShapes$Shape;', 'Circle@0x2018')], [], '#7'),
        F('Shapes$Circle', 'tag', 2, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018')],
          [O('String "circle"@0x2048', 'Ljava/lang/String;')], '#15')]),
      heap: { used: used(0x2078), tlab: tlab(0x2078), upsert: strPair(0x2048, 0x2060, 'circle') },
      what: '`0: ldc #15 // String circle` 的效果：堆上长出 String"circle"@0x2048 + byte[6]@0x2060（数组头 16B + 正文 6B = 22，按 8 对齐到 24 ⇒ 尾部填充 2B），引用压栈；tag 只剩一条 areturn。',
      why: '字符串字面量是惰性实例化的：class 文件里只有 Modified-UTF-8 字节，第一次 ldc 才在堆上建 String、并 intern 进堆里的字符串表（JDK 17 的字符串常量池在堆，不在元空间 —— 设计文档 §三 选型 1）。第二次调 tag 时 #15 已 resolved，不会再分配。',
      next: 'areturn 把这格还给 describe，接下去是 invokedynamic 的拼接。',
      cite: 'sources.js Circle.cp #15 String "circle" + tag.instrs（0 ldc / 2 areturn）；JVMS §5.1、§5.4.3、§6.5 ldc；facts.objSizes["java/lang/String"]=24 与 ["java/lang/String.value byte[12]"]=32（同一次 jol 实测：16B 头 + 12B 正文 → 28 → 补齐 32，故 byte[6] = 16 + 8 = 24）',
      mt: { classes: [{ name: 'Shapes$Circle', cp: [{ idx: 15, kind: 'String', text: 'circle', state: 'resolved' }] }] }
    }),
    // ── 176 ────────────────────────────────────────────────────────────────
    f(176, {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: K(6, 4, 'invokedynamic #13', 'describe', 'Shapes$Shape'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'describe', bci: 4, kind: 'java', cpRef: '#13' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Circle@0x2018', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 4, [L(0, 'this', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('String "circle"@0x2048（tag 的返回值）', 'Ljava/lang/String;')], '#13')]),
      what: '`4: invokedynamic #13, 0`：将把"shape:" 与刚返回的 "circle" 拼起来 —— 只点一层，不展开 LambdaForm / StringConcatFactory 的内部。',
      why: 'invokedynamic 的调用点是"常量池里的动态调用点 + BootstrapMethods 表第 0 项"，配方是 Shape 常量池 #36 那个 `shape:\\u0001`（\u0001 是一个占位符）。第一次执行要跑引导方法建 CallSite，之后每次只是调一个 MethodHandle；本动画按"一条指令一次拼接"画。',
      next: '下一帧的栈上是拼好的 "shape:circle"@0x2078（describe 的 areturn 与 print 的 aload_0 一起落）。',
      cite: 'sources.js Shape.cp #13 InvokeDynamic makeConcatWithConstants:(Ljava/lang/String;)Ljava/lang/String; / #36 String "shape:\\u0001"；JVMS §6.5 invokedynamic、§4.7.23 BootstrapMethods',
      evidence: { cmd: 'javap -v -p Shapes$Shape.class', out: [
        '   #13 = InvokeDynamic  #0:#14  // #0:makeConcatWithConstants:(Ljava/lang/String;)Ljava/lang/String;',
        '   #36 = String         #37     // shape:\\u0001' ] },
      mt: { classes: [{ name: 'Shapes$Shape', cp: [
        { idx: 13, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;)Ljava/lang/String;', state: 'resolved' }] }] }
    }),
    // ── 177 ★ 第二次 invokevirtual：area ───────────────────────────────────
    f(177, {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: K(23, 8, 'invokevirtual #19', 'print'),
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 8, kind: 'java',
            target: 'Shapes$Circle.area()D（vtable[11] 解析结果；静态解析目标是 Shapes$Shape.area）', vtableIndex: 11, cpRef: '#19' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 8, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('String "shape:circle"@0x2078', 'Ljava/lang/String;'),
           O('Circle@0x2018', 'LShapes$Shape;')], '#19')]),
      heap: { used: used(0x20b0), tlab: tlab(0x20b0), upsert: strPair(0x2078, 0x2090, 'shape:circle') },
      what: '`8: invokevirtual #19 // Method Shapes$Shape.area:()D` —— ★ 第一次：同一个 #19、同一个槽 11，此刻取到的是 Shapes$Circle.area。栈上三格（PrintStream、拼好的字符串、this），正好 max_stack=4 的下沿。',
      why: '静态解析只确定"目标是 Shapes$Shape.area"（抽象方法），运行时分派看 Circle@0x2018 的 klass → vtable[11]。describe 的帧已经弹掉、拼接结果 @0x2078 与它的 byte[]@0x2090（12 字符 → 32B）留在 Eden 里。',
      next: '下一帧压 Circle.area 的栈帧，操作数栈空。',
      cite: 'sources.js print.instrs bci 8 + Shapes.cp #19 Methodref Shapes$Shape.area:()D；JVMS §6.5 invokevirtual；槽位号推演',
      mt: { currentClass: 'Shapes$Circle', classes: [{ name: 'Shapes', cp: [{ idx: 19, kind: 'Methodref', text: 'Shapes$Shape.area:()D', state: 'resolved' }] }] }
    }),
    // ── 178 ────────────────────────────────────────────────────────────────
    f(178, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Circle', method: 'area', bci: 0, endBci: 4, expect: 'ldc2_w' },
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'area', bci: 0, kind: 'java',
            target: 'Shapes$Circle.area()D', vtableIndex: 11, cpRef: '#13' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 8, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('String "shape:circle"@0x2078', 'Ljava/lang/String;')], '#19'),
        F('Shapes$Circle', 'area', 0, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018')], [], '#13')]),
      what: 'Circle.area 的帧压上（第 3 层），this 从 print 的栈上被弹走：`0: ldc2_w #13 // double 3.14159d` —— 又是 3 字节指令、又是压两格。',
      why: '3.14159 这个常量住在 Shapes$Circle 自己的常量池 #13（#14 是空号）。area 的 max_stack=4：pi 两格 + r 两格同时在场的那一刻就是 4。',
      next: 'bci 3/4 把 this 与 r 取上来。',
      cite: 'sources.js Circle methods["area:()D"]（maxStack 4 / instrs 8，bci 0 = ldc2_w #13）+ cp #13 Double 3.14159d；JVMS §2.11.1、§6.5 ldc2_w'
    }),
    // ── 179 ────────────────────────────────────────────────────────────────
    f(179, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(12, 7, 'dmul', 'area', 'Shapes$Circle', 12),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'area', bci: 7, kind: 'java', cpRef: '#7' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 8, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('String "shape:circle"@0x2078', 'Ljava/lang/String;')], '#19'),
        F('Shapes$Circle', 'area', 7, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018')],
          [O('3.14159（低 32 位）', 'D'), O('3.14159（高 32 位）', 'D'),
           O('2.0（r，低 32 位）', 'D'), O('2.0（r，高 32 位）', 'D')], '#7')]),
      what: '`3: aload_0 / 4: getfield #7 // Field r:D`（并一帧）：现在栈上四个格子都是 double 的半格 —— pi 两格、r 两格，`7: dmul` 正好吞掉它们。',
      why: 'getfield 的偏移 16 就是 136 帧排出来的那个 r。这里没有 vtable 什么事 —— area 的方法体已经确定，字段访问是硬偏移。',
      next: 'dmul 一次 → 再来一遍 aload_0/getfield/dmul。',
      cite: 'sources.js Circle.area.instrs bci 3/4/7；JVMS §6.5 getfield、§2.11.1'
    }),
    // ── 180 ────────────────────────────────────────────────────────────────
    f(180, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(12, 13, 'dreturn', 'area', 'Shapes$Circle'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'area', bci: 13, kind: 'java' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 8, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('String "shape:circle"@0x2078', 'Ljava/lang/String;')], '#19'),
        F('Shapes$Circle', 'area', 13, [L(0, 'this', 'LShapes$Circle;', 'Circle@0x2018')],
          [O('12.56636（低 32 位）', 'D'), O('12.56636（高 32 位）', 'D')], null)]),
      what: '`8: aload_0 / 9: getfield #7 / 12: dmul` 走完：两次 dmul 各弹四格压两格，栈上剩 12.56636 的两格 —— `13: dreturn` 就要把它们还给调用者。',
      why: '3.14159 × 2.0 × 2.0 = 12.56636（IEEE 754 双精度，控制台按 %g 风格截到这个值 —— 实际输出就是 s2-end 要收的那一行）。dreturn 弹两格，所以 print 那一帧随后会多出两格。',
      next: '下一帧 area 弹栈、print 栈上多出 2 格 double，紧接 invokedynamic 拼接。',
      cite: 'sources.js Circle.area.instrs bci 8/9/12/13；JVMS §6.5 dmul、§6.5 dreturn、§2.11.1'
    }),
    // ── 181 ────────────────────────────────────────────────────────────────
    f(181, {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: K(23, 16, 'invokevirtual #27', 'print'),
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 16, kind: 'java', cpRef: '#27' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(4, 'Circle@0x2018'), [], '#45'),
        F('Shapes', 'print', 16, [L(0, 's', 'LShapes$Shape;', 'Circle@0x2018')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'),
           O('String "shape:circle 12.56636"@0x20b0', 'Ljava/lang/String;')], '#27')]),
      heap: { used: used(0x20f0), tlab: tlab(0x20f0), upsert: strPair(0x20b0, 0x20c8, 'shape:circle 12.56636') },
      what: '`11: invokedynamic #23, 0`（配方 `\\u0001 \\u0001`，把 describe 的字符串与 area 的 double 拼成一行）与随之而来的 `16: invokevirtual #27 // PrintStream.println`：栈上又回到两格。',
      why: '拼接产物 String@0x20b0 + byte[21]@0x20c8（21 字符 → 头 16 + 24 = 40B）落在 TLAB 里，是这一轮最后一个新对象。println 的 (String) 重载内部还要走 writeln / write(1,…) —— 那是 S1 已经走过的三层，本阶段一帧带过。',
      next: '下一帧：控制台出现第一行，print 返回、main 回到 bci 56。',
      cite: 'sources.js print.instrs bci 11/16 + Shapes.cp #23 InvokeDynamic / #72 String "\\u0001 \\u0001" / #27 Methodref println；JVMS §6.5 invokedynamic',
      evidence: { cmd: 'javap -v -p Shapes.class', out: [
        '  #23 = InvokeDynamic  #0:#24  // #0:makeConcatWithConstants:(Ljava/lang/String;D)Ljava/lang/String;',
        '  #72 = String         #73     // \\u0001 \\u0001' ] },
      mt: { classes: [{ name: 'Shapes', cp: [
        { idx: 23, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;D)Ljava/lang/String;', state: 'resolved' },
        { idx: 27, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'resolved' }] }] }
    }),
    // ── 182 第一行上屏 ─────────────────────────────────────────────────────
    f(182, {
      tag: 'verified', layer: 'os', focus: 'term',
      src: { kind: 'os', cls: 'Shapes', method: 'print', note: 'println → writeln → write(1,…)' },
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 56, kind: 'java' },
      threads: st([F('Shapes', 'main', 56, mainLocals(4), [], null)]),
      term: { put: 'shape:circle 12.56636\n' },
      what: 'print 的 `19: return` 弹栈、main 回到 bci 56；第一行结果通过 write(1, "shape:circle 12.56636\\n", 22) 落到控制台。',
      why: 'F1 的收尾帧：src.kind 是 os，不指向指令，专门用来把 println 的效果落完。main 的局部表里 slot5 的 s 作用域到 bci 56 为止（LocalVariableTable 实测 start 51 end 56），所以下一轮它会重新装一个 Square。',
      next: '56: iinc 4, 1 —— 下标加一。',
      cite: 'sources.js main.instrs bci 56 + locals s（start 51 / end 56）；strace 的 write(1,…) 口径同 S1；JVMS §6.5 return'
    }),
    // ── 183 ────────────────────────────────────────────────────────────────
    f(183, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(56, 'iinc'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 56, kind: 'java' },
      threads: st([F('Shapes', 'main', 56, mainLocals(4), [], null)]),
      what: '`56: iinc 4, 1`：直接把 slot4 那个 int 加 1，不经过操作数栈 —— 这就是 iinc 的形状，也是"局部表可以被指令直接改"的唯一例子。',
      why: '栈深在这一条前后都是 0（iinc 的净效果为 0），改的是局部槽：slot4 从 0 变 1。V4 的栈模拟器对 iinc 也是这么记的。',
      next: 'bci 59 的 goto 跳回循环头 39。',
      cite: 'sources.js main.instrs bci 56（iinc 4, 1，size 3）；JVMS §6.5 iinc、§2.11.1'
    }),
    // ── 184 ────────────────────────────────────────────────────────────────
    f(184, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(59, 'goto'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 59, kind: 'java' },
      threads: st([F('Shapes', 'main', 59, mainLocals(5), [], null)]),
      what: '`59: goto 39`：回边。跳完这一帧，pc 就落在 39 的循环头（V3 认可的边就是 facts.jumpTargets 里的 59→[39]）。',
      why: '第二轮的 s 还没取：此刻 slot4 = 1、slot3 = 2，比较仍然不成立。堆与栈的形状和第一轮一模一样 —— 唯一会变的是 aaload 取出来的那个引用。',
      next: '下一帧直接落进第二轮的 invokestatic：45..51 那几条与第一轮逐条同构，一帧带过。',
      cite: 'sources.js main.jumpTargets {"59":[39]} + instrs bci 59；JVMS §6.5 goto'
    }),
    // ── 185 第二轮入 print ─────────────────────────────────────────────────
    f(185, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(53, 'invokestatic'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 53, kind: 'java', cpRef: '#45' },
      threads: st([F('Shapes', 'main', 53, mainLocals(5, 'Square@0x2030'), [O('Square@0x2030', 'LShapes$Shape;')], '#45')]),
      what: '第二轮：`39 iload 4 / 41 iload_3 / 42 if_icmpge`（1 < 2，仍不跳）→ `45 aload_2 / 46 iload 4 / 48 aaload / 49 astore 5` 取到 Square@0x2030 → `51 aload 5 / 53 invokestatic #45`。这六条与第一轮同构，并成一帧。',
      why: '同一个 slot5、同一个 invokestatic、同一条字节码；换的只是那格引用从 Circle@0x2018 变成 Square@0x2030 —— 也就是对象第 8 字节那一格 compressed klass 从"Circle 的 InstanceKlass"换成"Square 的 InstanceKlass"（这两个 id 本仓库没采到，facts 的 jol 段只覆盖了 Object/String/[B，所以这里只主张"两个不同的 klass"，不写数字）。分派的全部输入就在这里。',
      next: '进 print 的第二轮：getstatic #7。',
      cite: 'sources.js main.instrs bci 39..53（jumpTargets 42→62 本轮仍不取）；JVMS §6.5 aaload、§6.5 invokestatic'
    }),
    // ── 186 ────────────────────────────────────────────────────────────────
    f(186, {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: K(6, 1, 'invokevirtual #7', 'describe', 'Shapes$Shape'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'describe', bci: 1, kind: 'java',
            target: 'Shapes$Shape.tag()Ljava/lang/String; → vtable[13]', vtableIndex: 13, cpRef: '#7' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(5, 'Square@0x2030'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Square@0x2030')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Square@0x2030', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 1, [L(0, 'this', 'LShapes$Shape;', 'Square@0x2030')],
          [O('Square@0x2030（this，实际类型 Square）', 'LShapes$Shape;')], '#7')]),
      what: '第二轮的 print → describe 已经压好（`0 getstatic / 3 aload_0 / 4 invokevirtual describe / 0 aload_0` 四条与第一轮逐条同构，并成一帧）：现在又站在 describe 的 `1: invokevirtual #7 tag`，this 是 Square@0x2030。',
      why: '同一条指令、同一个 CP 项 #7、同一个槽 13 —— 但 Square 的 vtable[13] 里躺的是 Shapes$Square.tag。上一轮的 itable 那格（off 0 → Circle.tag）与这一轮的（off 0 → Square.tag）同样各不相干：本轮还是没人查 itable。',
      next: '下一帧压 Square.tag 的栈帧。',
      cite: 'sources.js describe.instrs bci 1 + Shape.cp #7；JVMS §6.5 invokevirtual；槽位号推演（布局 141–145 帧）',
      mt: { currentClass: 'Shapes$Square', classes: [{ name: 'Shapes$Square', vtable: K_SQUARE.vtable, itable: K_SQUARE.itable }] }
    }),
    // ── 187 ────────────────────────────────────────────────────────────────
    f(187, {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'byte', cls: 'Shapes$Square', method: 'tag', bci: 0, expect: 'ldc' },
      pc: { thread: 'main', klass: 'Shapes$Square', method: 'tag', bci: 0, kind: 'java',
            target: 'Shapes$Square.tag()Ljava/lang/String;（vtable[13] 的分派结果）', vtableIndex: 13, cpRef: '#13' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(5, 'Square@0x2030'), [], '#45'),
        F('Shapes', 'print', 4, [L(0, 's', 'LShapes$Shape;', 'Square@0x2030')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('Square@0x2030', 'LShapes$Shape;')], '#13'),
        F('Shapes$Shape', 'describe', 1, [L(0, 'this', 'LShapes$Shape;', 'Square@0x2030')], [], '#7'),
        F('Shapes$Square', 'tag', 0, [L(0, 'this', 'LShapes$Square;', 'Square@0x2030')], [], '#13')]),
      what: '`0: ldc #13 // String square` —— Square 的 tag 压在它自己常量池的 #13，Circle 压在 #15：两个不同的下标、同一个方法名。',
      why: 'CP 编号是每类各编各的（128 帧对过账），所以"同一个 CP 项"这种说法只在同一个方法体内成立 —— 到 193 帧的比较帧会看到 #19 在两轮的 klass 上取到两个 Method*，那才是"同一个 CP 项"的正确用法。',
      next: 'areturn 之后：拼出 "shape:square"，再回到 print 调 area。',
      cite: 'sources.js Square.cp #13 String "square" vs Circle.cp #15 String "circle"；JVMS §5.1、§6.5 ldc',
      mt: { classes: [{ name: 'Shapes$Square', cp: [{ idx: 13, kind: 'String', text: 'square', state: 'resolved' }] }] }
    }),
    // ── 188 ★ 第二次 invokevirtual：area ───────────────────────────────────
    f(188, {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: K(23, 8, 'invokevirtual #19', 'print'),
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: 8, kind: 'java',
            target: 'Shapes$Square.area()D（vtable[11] 解析结果；静态解析目标仍是 Shapes$Shape.area）', vtableIndex: 11, cpRef: '#19' },
      threads: st([
        F('Shapes', 'main', 53, mainLocals(5, 'Square@0x2030'), [], '#45'),
        F('Shapes', 'print', 8, [L(0, 's', 'LShapes$Shape;', 'Square@0x2030')],
          [O('PrintStream@0x200', 'Ljava/io/PrintStream;'), O('String "shape:square"@0x2120', 'Ljava/lang/String;'),
           O('Square@0x2030', 'LShapes$Shape;')], '#19')]),
      heap: { used: used(0x2158), tlab: tlab(0x2158), upsert: strPair(0x20f0, 0x2108, 'square').concat(strPair(0x2120, 0x2138, 'shape:square')) },
      what: '★ 第二次 `8: invokevirtual #19`：字节码一字不差、CP 项还是 #19、槽还是 11，取到的 Method* 换成了 Shapes$Square.area。',
      why: '中间那些与第一轮同构的指令（tag 的 areturn、describe 的 invokedynamic + areturn、print 的 aload_0）并进这一帧落效果：堆上多出 String "square"@0x20f0 + byte[6]@0x2108、"shape:square"@0x2120 + byte[12]@0x2138。这一帧就是 177 帧的镜像 —— 两帧的 (cpRef, vtableIndex) 完全相同、pc.target 不同，s2-end 的对照帧只搬这两格数据。',
      next: '下一帧：Square.area 的 dreturn，9.0 两格。',
      cite: 'sources.js print.instrs bci 8 + Shapes.cp #19；JVMS §6.5 invokevirtual；分派目标与槽位推演（布局 144/145 帧）',
      mt: { currentClass: 'Shapes$Square', classes: [{ name: 'Shapes$Square', vtable: K_SQUARE.vtable }] }
    }),
    // ── 189 末帧：第二行上屏 + 循环退出 ───────────────────────────────────
    f(189, {
      tag: 'inferred', layer: 'os', focus: 'term',
      src: { kind: 'os', cls: 'Shapes', method: 'main', note: 'Square.area → 拼接 → println → return' },
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: 62, kind: 'java' },
      threads: st([F('Shapes', 'main', 62, mainLocals(6), [], null)]),
      heap: { used: used(0x2190), tlab: tlab(0x2190), upsert: strPair(0x2158, 0x2170, 'shape:square 9.0') },
      term: { put: 'shape:square 9.0\n' },
      what: '尾巴一帧落完：Square.area 的 `8: dmul / 9: dreturn` 得 9.0（3.0×3.0，没有 π），print 拼接 + println 上第二行；main 回到 56 → 59 → 39 → `42 if_icmpge 62` 这回收真（i=2 ≥ 2）→ `62: return`。',
      why: '为什么 Square 的 area 只有 6 条指令、10 字节而 Circle 是 8 条 14 字节：少了 ldc2_w 那个常量乘数（127 帧对过账）。两轮共用同一批字节码，控制台两行的差别全在 vtable[11]/[13] 那两格的 Method* 上。',
      next: '阶段 s2-end：把两轮的 #19 与槽 11 并排摆出来，收堆上的图。',
      cite: 'sources.js Square.area.instrs（6 条 / code_length 10）+ main.jumpTargets 42→62；java Shapes 实跑输出两行',
      evidence: { cmd: 'java -Xms64m -Xmx64m Shapes', out: ['shape:circle 12.56636', 'shape:square 9.0'] }
    })
  );
})();
