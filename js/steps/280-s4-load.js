// 阶段 s4-load（18 帧 / 步 280–297）：<clinit> 里的 System.loadLibrary("jnidemo") → java.lang.System.loadLibrary
// 的 5 条真实字节码 → Runtime.loadLibrary0（native）→ JVM_LoadLibrary → os::dll_load → dlopen：
// openat + 三段 mmap（strace 实测 seq 473–479）→ 重定位 → JNI_OnLoad 返回 0x00010008 → FindClass 验签。
// 数据出处：sources.js（JniDemo <clinit>/java.lang.System loadLibrary 的 javap 表）、facts.so（readelf/nm 实测）、
// facts.jniTable（jni.h 数出来的下标）、facts.proc.maps 的 libjnidemo.so 五行、facts.syscallSeq.jni（strace）。
// 规则 F1：帧 N 指向"即将执行"的那一条，本帧各面板画它执行之前；副作用一律打在 N+1。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;
  var F = JVM.FACTS || {};
  var SO = F.so || {};
  var JT = (F.jniTable && F.jniTable.byName) || {};
  var VM_THREADS = JVM.VM_THREADS || [R.threads[1], R.threads[2]];

  // ── 堆：TLAB 从 base+0x1100 起（0x1040 是 main 的 String[] 实参，见 046-bootstrap 的底图） ──
  var TLAB0 = 0x1100;
  function used(top) { return 2097152 + (top - TLAB0); }
  function tlab(top) { return { top: A(top), end: A(0x100000) }; }
  function strPair(soff, boff, text) {
    var n = text.length, bsz = 16 + Math.ceil(n / 8) * 8;
    return [
      { addr: A(soff), cls: 'java/lang/String', size: 24, gen: 'young', layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（jol 实测：non-biasable; age 0）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x0000ec10（jol 实测 java.lang.String 的 klass id）' },
        { off: 12, sz: 4, name: 'hash', val: '0（未算）' },
        { off: 16, sz: 2, name: 'coder + hashIsZero', val: '0 (LATIN1) + false' },
        { off: 18, sz: 2, name: 'alignment gap', val: '—' },
        { off: 20, sz: 4, name: 'value', val: 'byte[]@0x' + boff.toString(16) } ] },
      { addr: A(boff), cls: '[B', size: bsz, gen: 'young', layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（jol 实测 byte[]：non-biasable; age 0）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x00006838（jol 实测 byte[] 的 klass id）' },
        { off: 12, sz: 4, name: 'array length', val: String(n) },
        { off: 16, sz: bsz - 16, name: 'byte[' + n + '] + padding', val: '"' + text + '"' } ] }];
  }
  // ldc #35 的两次分配效果（帧 282 落）：字符串常量 "jnidemo"
  var JN = strPair(0x1100, 0x1118, 'jnidemo');
  var JN_TOP = 0x1130;

  // ── 方法区：JniDemo 的方法表与常量池（全部来自 sources.js 的 javap -v -p 实测） ──
  var K_JNIDEMO = { name: 'JniDemo', cpCount: 62, classBytes: 1098, major: 61,
    flags: 'ACC_PUBLIC ACC_SUPER (0x0021)', superName: 'java/lang/Object', interfaces: [], fields: [],
    methods: [
      { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 5, maxStack: 1, maxLocals: 1 },
      { name: 'nativeAdd', desc: '(II)I', flags: 'ACC_PRIVATE ACC_STATIC ACC_NATIVE (0x010a)', codeLen: null },
      { name: 'nativeUpper', desc: '(Ljava/lang/String;)Ljava/lang/String;',
        flags: 'ACC_PRIVATE ACC_STATIC ACC_NATIVE (0x010a)', codeLen: null },
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 26, maxStack: 3, maxLocals: 2 },
      { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 6, maxStack: 1, maxLocals: 0 }],
    cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'unresolved' },
         { idx: 13, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'unresolved' },
         { idx: 19, kind: 'String', text: 'hello from jni', state: 'unresolved' },
         { idx: 21, kind: 'Methodref', text: 'JniDemo.nativeUpper:(Ljava/lang/String;)Ljava/lang/String;', state: 'unresolved' },
         { idx: 25, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;', state: 'unresolved' },
         { idx: 29, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'unresolved' },
         { idx: 35, kind: 'String', text: 'jnidemo', state: 'unresolved' },
         { idx: 37, kind: 'Methodref', text: 'java/lang/System.loadLibrary:(Ljava/lang/String;)V', state: 'unresolved' },
         { idx: 54, kind: 'String', text: '\\u0001 / \\u0001', state: 'unresolved' }] };
  var K_SYSTEM = { name: 'java/lang/System', cpCount: 802, flags: 'ACC_PUBLIC ACC_FINAL ACC_SUPER',
    methods: [{ name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 108 },
              { name: 'setOut0', desc: '(Ljava/io/PrintStream;)V', flags: 'ACC_PRIVATE STATIC NATIVE', codeLen: null },
              { name: 'loadLibrary', desc: '(Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 11, maxStack: 3, maxLocals: 1 }],
    cp: [{ idx: 101, kind: 'Methodref', text: 'jdk/internal/reflect/Reflection.getCallerClass:()Ljava/lang/Class;', state: 'resolved' },
         { idx: 337, kind: 'Methodref', text: 'java/lang/Runtime.getRuntime:()Ljava/lang/Runtime;', state: 'resolved' },
         { idx: 357, kind: 'Methodref', text: 'java/lang/Runtime.loadLibrary0:(Ljava/lang/Class;Ljava/lang/String;)V', state: 'unresolved' }] };
  var K_RUNTIME = { name: 'java/lang/Runtime', methods: [
    { name: 'loadLibrary0', desc: '(Ljava/lang/Class;Ljava/lang/String;)V', flags: 'ACC_PRIVATE ACC_NATIVE', codeLen: null }] };
  var CLASSES = R.classes.concat([K_JNIDEMO, K_SYSTEM, K_RUNTIME]);

  // ── 线程：主线程（JavaThread）+ 上游 018-meminit 建好的 6 条 VM/GC 线程，锚点整张端上 ──
  function fr(klass, method, bci, locals, operands, cpRef) {
    return { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
             cpRef: cpRef || null, returnBci: null, monitored: false };
  }
  function mainT(klass, method, bci, frames, w) {
    var o = w || {};
    return { tid: 'main', name: 'main', kind: 'java', state: o.state || 'RUNNABLE',
      stackBase: 0x7239BB400000, stackKb: 1024, jniState: o.jniState || 'Java',
      pc: o.pc || { thread: 'main', klass: klass, method: method, bci: bci, kind: o.pcKind || 'java' },
      frames: frames, nativeFrames: o.nativeFrames || [] };
  }
  function anchorThreads(frames, w) {
    return { upsert: [mainT(frames[0].klass, frames[0].method, frames[0].bci, frames, w)].concat(VM_THREADS) };
  }
  var ARGS = { slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040（长度 0）' };
  function L(slot, name, sig, val) { return { slot: slot, name: name, sig: sig, val: val }; }
  function O(val, sig) { return { val: val, sig: sig }; }

  // ── 段：libjnidemo.so 的三段（off/sizeKb 由 JVM.seg 从 facts.proc.maps 实测行取，V6 按 name+perm 回查） ──
  var SO_RX = JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r-xp');
  var SO_RO = JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r--p');
  var SO_RW = JVM.seg('libjnidemo.so', 'libjnidemo.so', 'rw-p');

  function n(name) { return JT[name] === undefined ? '?' + name : JT[name]; }
  var SYM = {};
  (SO.dynsyms || []).forEach(function (d) { if (d.name) SYM[d.name] = d; });
  function symAt(name) { var d = SYM[name]; return d ? name + '@libjnidemo.so+0x' + d.value.toString(16) : name + '@libjnidemo.so'; }

  S.push(
    // ── 280 锚点：S4 起步 ──────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 2, expect: 'static { System.loadLibrary' },
      pc: { thread: 'main', klass: 'JniDemo', method: '<clinit>', bci: 0, kind: 'java' },
      currentThread: 'main', threads: anchorThreads([fr('JniDemo', '<clinit>', 0, [], [], '#35')]),
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: tlab(TLAB0), used: used(TLAB0), gcCount: 0, upsert: R.objs },
      mt: { loadedCount: 939, metaspaceUsedKb: 762, classSpaceUsedKb: 64, currentClass: 'JniDemo', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'S4 起步：JniDemo 已加载链接完，`<clinit>` 停在 bci 0 即将执行第一条。此刻地址空间里**还没有 libjnidemo.so** —— 本场景的主事件就是把它映射进来。',
      why: '锚点全量：主线程（JavaThread）+ 018-meminit 建好的 6 条 VM/GC 线程（VM Thread、GC Thread#0、G1 Main Marker、G1 Conc#0、G1 Refine#0、G1 Service）全部端上，堆底图与 SEGS.ready 的段表整张继承。类初始化发生在第一次主动使用之前（JVMS 5.5），所以 main 的第一条指令还没跑。底图里那两个对象的 compressed klass 是空的，规矩在全片统一：jol 只采到 6 个样本、能用的 id 只有 4 个（`facts._provenance.objSizes.out` 实测 Object 0x00000d68 / Hello 0x01084208 / String 0x0000ec10 / [B 0x00006838，byte[12] 与 byte[0] 两段同一个 id），Thread 那一段在 @Contended 处就被截断了、根本没印出 klass 值 —— 所以 java.lang.Thread 与 java/lang/Class 那两格一律写 `0x…（未采到…）`，绝不借别类的 id；本场景自己新碰出来的只有 String 与 byte[]，画的全是实测 id（klass id 是**逐类常量**，同一类在任何进程里都不同值，ASLR 之下更不可能复算，能钉住的只有"jol 那一刻"的样本）。',
      next: '`<clinit>` 的 bci 0：ldc #35 // String jnidemo。',
      cite: 'javap -v -p JniDemo.class（class 1098B、major 61、CP 61 项、fields 0 / methods 5；<clinit> code_length 6）；sources.js <clinit>.instrs',
      evidence: { cmd: 'javap -c -p JniDemo.class', out: [
        '  static {};', '       0: ldc           #35   // String jnidemo',
        '       2: invokestatic  #37   // Method java/lang/System.loadLibrary:(Ljava/lang/String;)V',
        '       5: return' ] }
    },
    // ── 281 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: '<clinit>', bci: 0, expect: 'ldc' },
      pc: { thread: 'main', klass: 'JniDemo', method: '<clinit>', bci: 0, kind: 'java' },
      threads: { upsert: [mainT('JniDemo', '<clinit>', 0, [fr('JniDemo', '<clinit>', 0, [], [], '#35')])] },
      what: '`0: ldc #35 // String jnidemo`（2 字节，下一条在 bci 2）即将执行：操作数栈现在是空的，堆上也还没有这个字符串对象。',
      why: '`<clinit>` 的 max_locals=0（JVMS 4.6：类初始化方法没有参数、没有 this）、max_stack=1 —— 整段代码从头到尾栈上最多只有一格。这是全项目最小的一段真字节码，正好当 F1 的样板。',
      next: '下一帧栈上多一格 String：#35 此刻才在堆上实例化并 intern。',
      cite: 'sources.js methods["<clinit>:()V"]（instrs 3 条 / maxStack 1 / maxLocals 0 / cp #35 String "jnidemo"）；JVMS §6.5 ldc、§5.4.3'
    },
    // ── 282：ldc 的效果落在这一帧 ─────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: '<clinit>', bci: 2, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'JniDemo', method: '<clinit>', bci: 2, kind: 'java' },
      threads: { upsert: [mainT('JniDemo', '<clinit>', 2,
        [fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;'),], '#37')])] },
      heap: { used: used(JN_TOP), tlab: tlab(JN_TOP), upsert: JN },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 35, kind: 'String', text: 'jnidemo', state: 'resolved' }] }] },
      what: 'ldc 落定：堆上长出 String"jnidemo"@0x1100 + byte[7]@0x1118（24+24=48B，TLAB top 0x1100→0x1130），#35 从 unresolved 变 resolved；现在站在 `2: invokestatic #37`。',
      why: '字符串字面量在 class 文件里只是 Modified-UTF-8 字节，第一次 ldc 才建 String 对象并 intern 进堆里的字符串表（JDK 17 无永久代 —— 设计文档 §三 选型 1）。byte[7] 的 24B = 头 16 + 7 字节向上取整到 8 的倍数。',
      next: 'invokestatic 弹出这一格、压 java.lang.System.loadLibrary 的新栈帧。',
      cite: 'JVMS §5.1、§5.4.3（ldc 的字符串常量解析）；facts.objSizes["java/lang/String"]=24；字节数组尺寸按 UseCompressedOops + ObjectAlignmentInBytes=8（facts.flags）推演'
    },
    // ── 283：进 System.loadLibrary ─────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: 'loadLibrary:(Ljava/lang/String;)V', bci: 0, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'java/lang/System', method: 'loadLibrary', bci: 0, kind: 'java' },
      threads: { upsert: [mainT('java/lang/System', 'loadLibrary', 0, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 0, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')], [], '#337')])] },
      mt: { currentClass: 'java/lang/System', classes: [K_SYSTEM,
        { name: 'JniDemo', cp: [{ idx: 37, kind: 'Methodref', text: 'java/lang/System.loadLibrary:(Ljava/lang/String;)V', state: 'resolved' }] }] },
      what: 'callee 帧压上（VM 栈 2 帧）：System.loadLibrary 的局部表只有 slot0=libname，操作数栈空 —— 即将执行它的第 0 条 `invokestatic #337 // Runtime.getRuntime`。',
      why: '库名是 String 参数，被拷进新帧的 slot0（LocalVariableTable 实测 libname/slot0/作用域 0–11）。注意 JDK 17 的 System.loadLibrary 只做两件事：拿 Runtime 单例 + 拿**调用者的 Class**，权限判定发生在下面那层。',
      next: 'bci 3 的 getCallerClass 又要压一格。',
      cite: 'sources.js java.lang.System methods["loadLibrary:(Ljava/lang/String;)V"]（5 条指令 / code_length 11 / maxStack 3 / maxLocals 1 / locals libname slot0）；JVMS §2.6.1、§6.5 invokestatic'
    },
    // ── 284 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: 'loadLibrary:(Ljava/lang/String;)V', bci: 3, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'java/lang/System', method: 'loadLibrary', bci: 3, kind: 'java' },
      threads: { upsert: [mainT('java/lang/System', 'loadLibrary', 3, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 3, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')],
           [O('Runtime@0x…（getRuntime 单例，bootstrap 期就在堆上）', 'Ljava/lang/Runtime;')], '#101')])] },
      what: '`0: invokestatic #337` 的效果：栈上一格 Runtime 单例。现在站在 `3: invokestatic #101 // Reflection.getCallerClass`。',
      why: 'Runtime 单例不是这一帧分配的（`Runtime.theRuntime` 早在 System.<clinit>/VM.init 阶段就建好了）—— 所以堆面板这一帧一个新对象都不长，getstatic 只是取引用。这也是"读字段"与"分配"的差别。',
      next: '下一帧栈上两格：Runtime + 调用者的 Class。',
      cite: 'sources.js System.loadLibrary.instrs bci 0/3 + java.lang.System.cp #337 Methodref；JVMS §6.5 invokestatic、§2.11.1'
    },
    // ── 285 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: 'loadLibrary:(Ljava/lang/String;)V', bci: 6, expect: 'aload_0' },
      pc: { thread: 'main', klass: 'java/lang/System', method: 'loadLibrary', bci: 6, kind: 'java' },
      threads: { upsert: [mainT('java/lang/System', 'loadLibrary', 6, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 6, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')],
           [O('Runtime@0x…', 'Ljava/lang/Runtime;'), O('Class<JniDemo>@…（getCallerClass 的结果）', 'Ljava/lang/Class;')], null)],
        { pc: { thread: 'main', klass: 'java/lang/System', method: 'loadLibrary', bci: 6, kind: 'java', cpRef: null } }) ] },
      what: '`3: invokestatic #101` 的效果：getCallerClass 压回一个 Class 对象 —— 栈上两格。现在站在 `6: aload_0`（把 libname 再压上，凑第三个参数）。',
      why: 'getCallerClass 是 intrinsics，但动画按"它返回调用者的 Class"讲：栈帧里那个 Class 就是方法区里 JniDemo 的镜像（堆上 Class@0x1000 那一格是同类对象的画法）。JDK 用它做"谁在 loadLibrary"的权限判定 —— 传进来的 callerClass 一路带到 ClassLoader.loadLibrary0。',
      next: 'bci 7 的 invokevirtual 一次吞掉三格（max_stack=3 正好用满）。',
      cite: 'sources.js System.loadLibrary.instrs bci 6 + cp #101 Methodref getCallerClass；JVMS §2.11.1（栈格与 max_stack）'
    },
    // ── 286 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: 'loadLibrary:(Ljava/lang/String;)V', bci: 7, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'java/lang/System', method: 'loadLibrary', bci: 7, kind: 'java', cpRef: '#357' },
      threads: { upsert: [mainT('java/lang/System', 'loadLibrary', 7, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 7, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')],
           [O('Runtime@0x…（接收者）', 'Ljava/lang/Runtime;'), O('Class<JniDemo>@…（调用者的 Class）', 'Ljava/lang/Class;'),
            O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#357')])] },
      what: '三格凑齐（接收者 + 两个实参 = 3，正好等于 max_stack=3），即将执行 `7: invokevirtual #357 // Runtime.loadLibrary0:(Ljava/lang/Class;Ljava/lang/String;)V`。',
      why: 'invokevirtual 弹 3 格、压 0（返回 void）。Runtime.loadLibrary0 在 javap 里是 `ACC_PRIVATE ACC_NATIVE`：方法表里同样没有 Code 属性 —— 与 nativeAdd 完全同一种形状，S4 要讲的"没有 Code 怎么办"从这里就开始了，只是它绑的是 libjvm 里的 C++ 函数。',
      next: '下一帧跨进 JVM_LoadLibrary：Java 口径到此为止。',
      cite: 'sources.js System.loadLibrary.instrs bci 7 + java.lang.System.cp #357 Methodref loadLibrary0；JVMS §6.5 invokevirtual、§4.7.3',
      evidence: { cmd: 'javap -c -p java.lang.System | sed -n "/loadLibrary/,/^$/p"', out: [
        '  public static void loadLibrary(java.lang.String);', '       0: invokestatic  #337  // Runtime.getRuntime',
        '       3: invokestatic  #101  // Reflection.getCallerClass', '       6: aload_0',
        '       7: invokevirtual #357  // Method java/lang/Runtime.loadLibrary0:(Ljava/lang/Class;Ljava/lang/String;)V',
        '      10: return' ] }
    },
    // ── 287：JDK 自己的 native 方法 ────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'java/lang/Runtime', method: 'loadLibrary0', note: 'JVM_LoadLibrary@libjvm.so' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: 'Java_java_lang_Runtime_loadLibrary0 → JVM_LoadLibrary@libjvm.so', frozen: true },
      currentThread: 'main',
      threads: { upsert: [mainT(null, null, null, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 7, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')],
           [O('Runtime@0x…', 'Ljava/lang/Runtime;'), O('Class<JniDemo>@…（调用者的 Class）', 'Ljava/lang/Class;'),
            O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#357')],
        { state: 'NATIVE', jniState: 'native',
          pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
                sym: 'JVM_LoadLibrary@libjvm.so', frozen: true },
          nativeFrames: [{ sym: 'JVM_LoadLibrary', lib: 'libjvm.so', off: 0x006a10a0 },
                         { sym: 'Java_java_lang_Runtime_loadLibrary0', lib: 'libjvm.so', off: 0x00712c30 }] }) ] },
      what: '第一次跨 native：Java 帧冻结在 loadLibrary 的 bci 7，libjvm 里的 JNI 桩接住两个参数（env 与那个 jstring），转手交给 `JVM_LoadLibrary(JNIEnv* env, jstring jname)`。',
      why: '这一步还没到 JNI_OnLoad，但记账方式已经换了整套：解释器的 PC 不再变化（停在 bci 7），C++ 侧的调用帧另起一个本地方法栈。libjvm 内部的符号偏移没进 facts（只烘了 .so 的 nm 表），所以 off 是示意值 —— 本帧整条标 inferred。（第三个参数 `jboolean is_unsafe_anon` 是 JDK 22 的匿名模块加载（JEP 451/476）才加的，JDK 17 的签名里没有人家什么位置。）',
      next: 'CHECK_JNI_PENDING_EXCEPTION + 名字先要过一遍映射：libjnidemo.so。',
      cite: 'jvm.cpp 的 JVM_ENTRY(void, JVM_LoadLibrary(JNIEnv* env, jstring jname))（JDK 17 两参数版）；runtime/reflectOopDesc 的 JNI 桩（inferred，未取 libjvm 符号表）'
    },
    // ── 288：库名映射 ──────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'os_linux.cpp', note: 'os::dll_load：拼全路径逐个试' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: 'os::dll_load@libjvm.so', frozen: true },
      what: '名字在这一步被换掉：`jnidemo` → **`libjnidemo.so`**（前缀 lib、后缀 .so 是平台约定，`mapLibraryName` 拼的），然后按 caller 的 ClassLoader 已经加载过的表去重、再逐个候选目录拼绝对路径：`-Djava.library.path=/tmp/jvm-facts` → `$JAVA_HOME/lib/amd64` → 系统路径。',
      why: '"找不到库"这件事发生在 C 侧（dlopen 返回 NULL），报错却发生在 Java 侧（UnsatisfiedLinkError）—— 两侧口径都得画得出，不然会以为 Java 认识 .so 这个名字。实测的库路径见 facts.so.path。',
      next: '下一帧：dlopen 的第一步是 openat（strace 实测 seq 473/474）。',
      cite: 'os_linux.cpp 的 os::dll_load（Snprintf 拼 lib%s.so）；facts.so.loadLibraryRun.cmd 的 -Djava.library.path=/tmp/jvm-facts',
      evidence: { cmd: 'java … -Djava.library.path=/tmp/jvm-facts … JniDemo（加载成功后）', out: [
        SO.path ? SO.path + '  ' + SO.sizeBytes + ' bytes' : '/tmp/jvm-facts/libjnidemo.so',
        'mapLibraryName("jnidemo") = "libjnidemo.so"' ] }
    },
    // ── 289：openat ────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'dlopen → openat("/tmp/jvm-facts/libjnidemo.so")' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: '_dl_map_object / openat@libc.so.6', frozen: true },
      what: 'glibc 的 dlopen 先 `openat(AT_FDCWD, "/tmp/jvm-facts/libjnidemo.so", O_RDONLY)` 拿到 fd 4，紧接着又开一次（O_CLOEXEC）读 ELF 头 —— 15688 字节的文件、11 个 program header、4 个 PT_LOAD。',
      why: '这一帧开始进入"OS 眼里的加载"：JVM 只是提了个名字，路径解析、页对齐、权限设置全在内核和 ld.so 手里。strace 的 seq 号可以直接复算（facts.syscallSeq.jni），所以下面的 seq 都是实测。',
      next: '映射计划已经由 PT_LOAD 定死：R / R E / R / RW 四段 —— 先落第一段。',
      cite: 'facts.syscallSeq.jni seq 473–474（strace -e openat,mmap,mprotect,write）；facts.so.fileDesc + phdrCount=11',
      evidence: { cmd: 'strace -f java … JniDemo（节选）', out: [
        '473 openat(AT_FDCWD, "/tmp/jvm-facts/libjnidemo.so", O_RDONLY) = 4',
        '474 openat(AT_FDCWD, "/tmp/jvm-facts/libjnidemo.so", O_RDONLY|O_CLOEXEC) = 4' ] }
    },
    // ── 290：映射计划 ──────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'readelf -lW：4 个 PT_LOAD' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: '_dl_map_object_from_memory@libc.so.6', frozen: true },
      arc: { from: 'libjvm.so', to: 'libjnidemo.so', label: 'dlopen("libjnidemo.so")' },
      what: 'readelf -lW 的四个 PT_LOAD 就是待会儿的映射计划：`R 0x0+0x5f0` / `R E 0x1000+0x341` / `R 0x2000+0x13c` / `RW file 0x2df8 mem 0x3df8+0x230`（memsz 比 filesz 多 24B —— 那正是 .bss）。',
      why: '"文件里的布局"和"内存里的布局"是两回事：第四段 file 偏移 0x2df8 却要放到内存 0x3df8，中间空出来的一页是**页对齐**的代价 —— 这一段的 file offset 不是 4096 的整数倍（11768 % 4096 = 3576），而装载时 vaddr 必须按页对齐，glibc 只能把它整体往后挪一页。RELRO 是另一码事（seq 479 那条 mprotect 把 0x3000 那一页转回 PROT_READ）。`.bss` 在文件里不占字节（NOBITS），所以 memsz 560 比 filesz 536 多 24B —— 那 24B 住的才是 g_vm 与 g_calls 这类"没有初始值/只增不清零"的全局（有初值的才进 .data，而这文件里一个有初值的静态量都没有）。',
      next: '第一段 r--p 落下：ELF 头 + .rela.dyn + .rodata。',
      cite: 'facts.so.segments（readelf -lW 实测 11 个 phdr）+ facts.so.loadSegments + facts.so.sections（.text addr 0x1060 size 724 / .data 8B / .bss 24B）',
      evidence: { cmd: 'readelf -lW libjnidemo.so | grep -A5 LOAD', out: SO.loadSegments || [] }
    },
    // ── 291：第一段 r--p ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'os', focus: 'maps', mapsWindow: 'focus',
      src: { kind: 'os', cls: null, note: 'mmap(NULL,16424,PROT_READ) + mprotect RELRO' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: 'mmap@libc.so.6', frozen: true },
      currentThread: 'main',
      maps: { upsert: [SO_RO], highlight: 'libjnidemo.so' },
      phys: { upsert: [{ cat: 'Internal', reservedKb: (F.nmt && F.nmt.Internal && F.nmt.Internal.reservedKb) || 212,
        committedKb: (F.nmt && F.nmt.Internal && F.nmt.Internal.committedKb) || 212,
        note: 'dlopen 的映射与 glibc 结构；NMT 不记 .so 的账，这一格只在实测值附近' }] },
      what: '第一段落下：`mmap(NULL, 16424, PROT_READ, MAP_PRIVATE|MAP_DENYWRITE, fd 4, 0)`（strace seq 475，整个文件先只读映射）→ Tab2 里出现 `libjnidemo.so r--p`，4KB、file 偏移 0。',
      why: '16424 不是"15688 按页取整"（16424 % 4096 = 328，压根没对齐）—— 它是**四个 PT_LOAD 的内存跨度**：末段 vaddr 0x3df8 + memsz 0x230 = 0x4028 = 16424（facts.so.segments 实测）。glibc 的规矩是先把这条跨度整块 PROT_READ 映射进来，再用后面三次 MAP_FIXED（seq 476/477/478）按段把权限覆上去，所以文件尾 15688B 之后那 736B 只是落在 vaddr 空隙里的 .bss/对齐，不是文件内容。MAP_DENYWRITE 保证映射期间不能写这个文件。这一页里住的是 ELF 头、.rela.dyn（168B = 7 条重定位项）和 .rodata —— 重定位完成后 seq 479 会用 `mprotect(..., PROT_READ)` 把它们永久冻住（full RELRO），这是 GOT 覆写攻击的第一道闸。',
      next: '第二段：`mmap(0x…d5000, 4096, PROT_READ|PROT_EXEC, …, 0x1000)` —— 代码段。',
      cite: 'facts.syscallSeq.jni seq 475/479 + facts.proc.maps 的 libjnidemo.so r--p 行（4K、fileOff 0）+ facts.so.sections .rela.dyn size=168/entsize=24',
      evidence: { cmd: 'strace …（seq 475, 479）', out: [
        '475 mmap(NULL, 16424, PROT_READ, MAP_PRIVATE|MAP_DENYWRITE, 4, 0) = 0x7fecb63d4000',
        '479 mprotect(0x7fecb63d7000, 4096, PROT_READ) = 0' ] }
    },
    // ── 292：第二段 r-xp ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'os', focus: 'maps', mapsWindow: 'focus',
      src: { kind: 'os', cls: null, note: 'mmap(…,PROT_READ|PROT_EXEC,off 0x1000)' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: 'mmap@libc.so.6', frozen: true },
      maps: { upsert: [SO_RX], highlight: 'libjnidemo.so' },
      what: '第二段 `r-xp`（4KB，file 偏移 0x1000）：`.text` 就住在这里 —— 实测 0x1060 起 724 字节，四个导出函数全在里面。',
      why: '代码段与只读段分开映射不是"洁癖"：W^X 要求没有一页同时可写可执行，硬件的 NX 位才拦得住往代码里塞 shellcode。整个 .so 只有 15688B、映射却占 5 页 —— 因为映射的最小单位是一页，段边界必须按页对齐（所以每段都只有 4KB）。',
      next: '第三段：`mmap(…, PROT_READ|PROT_WRITE, off 0x2000)` —— .data/.bss。',
      cite: 'facts.syscallSeq.jni seq 476 + facts.proc.maps 的 libjnidemo.so r-xp 行（fileOff 4096）+ facts.so.sections .text addr=4192 size=724',
      evidence: { cmd: 'readelf -SW libjnidemo.so | egrep "Name|.text|.data|.bss"', out: [
        '[14] .text  PROGBITS 0000000000001060 001060 0002d4 00 AX 0 0 16',
        '[23] .data  PROGBITS 0000000000004008 003008 000008 00 WA 0 0 8',
        '[24] .bss   NOBITS   0000000000004010 003010 000018 00 WA 0 0 8' ] }
    },
    // ── 293：第三段 rw-p ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'os', focus: 'maps', mapsWindow: 'focus',
      src: { kind: 'os', cls: null, note: 'mmap(…,PROT_READ|PROT_WRITE,off 0x2000,8192)' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: 'mmap@libc.so.6', frozen: true },
      maps: { upsert: [SO_RW], highlight: 'libjnidemo.so' },
      what: '第三段 `rw-p`（8192 起映射，file 偏移 0x2000）：可写页里 `.data` 8B + `.bss` 24B —— 但**源文件那两个 static 全在 .bss**（`g_vm` 8B + `g_calls` 4B + 对齐余量），`.data` 那 8B 一个源文件变量都不装：jnidemo.c:4–5 两个声明都没有初值，按 C 的存储期规则零初始化对象归 .bss，`.data` 里是编译单元自带的东西（crtbegin 的 `__dso_handle` 一类，本轮 facts 只烘了 .dynsym 那 10 项、没烘 .symtab，所以这一格属静态阅读而非实测）—— 三段映射到齐，Tab2 里 libjnidemo.so 的三个格子都亮了。',
      why: '实测 maps 里这个 .so 其实占了五行（r--p×3 / r-xp×1 / rw-p×1）：同一个 4KB 页会因权限切分被拆成相邻行。面板按 name+perm 只能各留一条代表，所以画成三段 —— 这是显示口径的简化，V6 回查用的 name/perm 都是实测行里的原值。',
      next: '映射齐了，但符号地址还是"文件里的偏移"：要做重定位。',
      cite: 'facts.proc.maps（libjnidemo.so 五行实测：r--p@0、r-xp@4096、r--p@8192×2、rw-p@12288，各 4K）+ facts.so.segments 第四段 memsz-filesz=24',
      evidence: { cmd: "cat /proc/<pid>/maps | grep jnidemo", out: (F.proc && F.proc.maps || []).filter(function (m) {
        return /jnidemo/.test(m.name);
      }).slice(0, 5).map(function (m) {
        return '0x' + m.start.toString(16) + '-0x' + m.end.toString(16) + ' ' + m.perm + ' ' + m.fileOff + ' /tmp/jvm-facts/libjnidemo.so';
      }) }
    },
    // ── 294：重定位 + 导出符号 ─────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'ld.so 按 .rela.dyn 做重定位' },
      pc: { thread: 'main', klass: 'java/lang/Runtime', method: 'loadLibrary0', bci: null, kind: 'native',
            sym: '_dl_relocate_object@libc.so.6', frozen: true },
      what: '重定位跑完：`.rela.dyn` 的 7 项（168B/24）与 `.rela.plt` 的 1 项把"文件里的相对地址"改写成"映射基址 + 偏移"，动态符号表里四个导出函数因此各有一个能跳的地址。',
      why: 'ET_DYN（PIE）类型的 .so 没有固定装载地址 —— `nm` 给的 0x1119/0x1159/0x1188 都是**段内偏移**，真地址要加基址。这就是为什么 entry_point 这类字段在帧里一律写成 `libjnidemo.so+0x…` 而不是绝对地址（ASLR 每次跑都不同，见设计文档 §十 风险表）。',
      next: 'dlopen 的最后一步：查导出符号 JNI_OnLoad，查到就调。',
      cite: 'facts.so（elfClass=ELF64、type=DYN、entryPoint=0x0、shdrCount=29、.rela.dyn size 168 / .rela.plt size 24）+ facts.so.dynsyms 的 value/size',
      evidence: { cmd: 'nm -D --defined-only libjnidemo.so', out: (SO.symbols || []).map(function (s) {
        return (s.value < 0x10 ? '000000000000000' : '00000000000000') + s.value.toString(16) + ' T ' + s.name;
      }) }
    },
    // ── 295：JNI_OnLoad 被调 ───────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'JNI_OnLoad', note: 'dlopen 查找并调用导出符号' },
      pc: { thread: 'main', klass: null, method: 'JNI_OnLoad', bci: null, kind: 'native',
            sym: symAt('JNI_OnLoad'), env: null, frozen: true },
      currentThread: 'main',
      threads: { upsert: [mainT(null, null, null, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 7, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')],
           [O('Runtime@0x…', 'Ljava/lang/Runtime;'), O('Class<JniDemo>@…（调用者的 Class）', 'Ljava/lang/Class;'),
            O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#357')],
        { state: 'NATIVE', jniState: 'native',
          pc: { thread: 'main', klass: null, method: 'JNI_OnLoad', bci: null, kind: 'native',
                sym: symAt('JNI_OnLoad'), frozen: true },
          nativeFrames: [{ sym: 'JNI_OnLoad', lib: 'libjnidemo.so', off: SYM.JNI_OnLoad ? SYM.JNI_OnLoad.value : 0x1119 },
                         { sym: 'os::dll_load', lib: 'libjvm.so', off: 0x008a3f20 },
                         { sym: 'JVM_LoadLibrary', lib: 'libjvm.so', off: 0x006a10a0 }] }) ] },
      maps: { highlight: 'libjnidemo.so' },
      what: '`dlopen` 在返回前查导出符号 `JNI_OnLoad`（实测偏移 0x1119、大小 34 字节）并调用它：第一个实参是 **JavaVM\\***，第二个 reserved。',
      why: '这是 .so 与 VM 的唯一一次"我上线了"握手：整个进程只调一次，注册式绑定（RegisterNatives）只有在这里才有地方做。nativeFrames 这一帧有三层 —— Java 侧的两个栈帧还冻在下面，本地方法栈却已经叠了三层，Tab3 两栏同时涨。',
      next: 'C 侧把 vm 存进 g_vm，然后 return JNI_VERSION_1_8。',
      cite: 'os_linux.cpp 的 os::dll_load：dlopen 之后 dll_lookup("JNI_OnLoad") 命中就调它（静态阅读；jni.cpp 的 initialize_vm_lib 是 JNI 快速取字段那条路，不是这里的调用点）；facts.so.dynsyms（nm -D：JNI_OnLoad value=0x1119 size=34）；libjvm 侧 off 属示意（inferred）'
    },
    // ── 296：返回版本号 ────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 9, expect: 'return JNI_VERSION_1_8' },
      pc: { thread: 'main', klass: null, method: 'JNI_OnLoad', bci: null, kind: 'native',
            sym: symAt('JNI_OnLoad') + ' ret', ret: 'eax=0x00010008', frozen: true },
      currentThread: 'main',
      threads: { upsert: [mainT(null, null, null, [
        fr('JniDemo', '<clinit>', 2, [], [O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#37'),
        fr('java/lang/System', 'loadLibrary', 7, [L(0, 'libname', 'Ljava/lang/String;', 'String@0x1100')],
           [O('Runtime@0x…', 'Ljava/lang/Runtime;'), O('Class<JniDemo>@…（调用者的 Class）', 'Ljava/lang/Class;'),
            O('String "jnidemo"@0x1100', 'Ljava/lang/String;')], '#357')],
        { state: 'NATIVE', jniState: 'native',
          pc: { thread: 'main', klass: null, method: 'JNI_OnLoad', bci: null, kind: 'native',
                sym: symAt('JNI_OnLoad') + ' ret', ret: 'eax=0x00010008', frozen: true },
          nativeFrames: [{ sym: 'JNI_OnLoad (return)', lib: 'libjnidemo.so', off: SYM.JNI_OnLoad ? SYM.JNI_OnLoad.value : 0x1119 },
                         { sym: 'os::dll_load', lib: 'libjvm.so', off: 0x008a3f20 },
                         { sym: 'JVM_LoadLibrary', lib: 'libjvm.so', off: 0x006a10a0 }] }) ] },
      what: 'g_vm = vm 存进 **.bss**（jnidemo.c:4 那个无初值的 static 指针，见 293 帧）后 `return JNI_VERSION_1_8` —— eax = **0x00010008**。VM 拿它与自己支持的上限比：低于下限就 dlclose 回滚并报 UnsatisfiedLinkError。',
      why: '0x00010008 不是"版本号 1.8"的十进制，而是 (major<<16)|minor = 1<<16 | 8。jni.h 里那七个常量（1_1/1_2/1_4/1_6/1_8/9/10）是 extract-jni.mjs 从 #define 原样烘进 facts 的，所以这一帧的数字可复算。',
      next: '版本谈妥，VM 用 env->FindClass（函数表第 ' + n('FindClass') + ' 项）验一遍调用者类。',
      cite: 'facts.jniTable.jniVersionConsts（JNI_VERSION_1_8=0x00010008，jni.h:1979 实测行）+ jnidemo.c:9（sources.js）',
      evidence: { cmd: 'grep -n JNI_VERSION jni.h', out: (F.jniTable && F.jniTable.jniVersionDefines || []).slice(0, 7) }
    },
    // ── 297：FindClass 验签 + 回到 Java ────────────────────────────────────
    {
      scene: 'jni', phase: 's4-load', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: '<clinit>', bci: 5, expect: 'return' },
      pc: { thread: 'main', klass: 'JniDemo', method: '<clinit>', bci: 5, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [mainT('JniDemo', '<clinit>', 5, [fr('JniDemo', '<clinit>', 5, [], [], null)])] },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 37, kind: 'Methodref', text: 'java/lang/System.loadLibrary:(Ljava/lang/String;)V', state: 'resolved' }] }] },
      what: '握手到此结束（"验签"是 JNI 的约定用法而非必然：要绑实现就在 JNI_OnLoad 里 `functions[' + n('FindClass') + ']` FindClass("JniDemo") 再 RegisterNatives —— 本 .so 两样都没干）。一路返回：loadLibrary 的 `10: return`、<clinit> 的 `5: return` —— 本帧 PC 停在 <clinit> 的 return 之前，操作数栈已空。',
      why: '"没干"是可证的：facts.so.undefinedSymbols 只有 5 个 glibc 符号（__stack_chk_fail/__cxa_finalize/__gmon_start__/两个 _ITM_*），没有任何 JNI 函数被链接进来 —— 因为 JNIEnv 的调用一律走函数表、不产生链接符号。表索引全部实测：GetVersion=' + n('GetVersion') + '、FindClass=' + n('FindClass') + '、ThrowNew=' + n('ThrowNew') + '。invokestatic 返回 void，所以栈深 1→0；三层返回并成一帧。',
      next: '阶段 s4-bind：<clinit> 弹栈，main 即将按下第一条 —— 但两个 native 方法还没有 entry_point。',
      cite: 'facts.jniTable.byName（GetVersion=4 / FindClass=6 / ThrowNew=14 实测下标）+ facts.so.undefinedSymbols（nm -D --undefined-only 实测 5 项）；sources.js <clinit> bci 5 = return；JVMS §5.5 类初始化'
    }
  );
})();
