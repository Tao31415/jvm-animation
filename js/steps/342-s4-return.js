// 阶段 s4-return（10 帧 / 步 342–351）：返回值出 .so（jint 走 eax、对象走整 64 位 rax）→ 返回过渡检查 →
// _thread_in_native 切回 _thread_in_Java（此刻若正请求安全点会停在 check_safepoints）→ 弹 native 帧 →
// iload_1 → invokedynamic 拼接（只点一层）→ invokevirtual println → write(1,…) → 控制台 `HELLO FROM JNI / 42`。
// 末帧收在 DestroyJavaVM → _exit(0)（facts.so.loadLibraryRun 的 exitCode 实测 0）。
// 规则 F1：346/347/349/350 是解释器派发帧，面板画它们执行之前；拼接产物与控制台行都打在下一帧。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.APP_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;
  var F = JVM.FACTS || {};
  var SO = F.so || {};
  var JT = (F.jniTable && F.jniTable.byName) || {};
  var VM_THREADS = JVM.VM_THREADS || [R.threads[1], R.threads[2]];

  var TLAB0 = 0x1100, UPPER_TOP = 0x11a0, CONCAT_TOP = 0x11e0;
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
  var JN = strPair(0x1100, 0x1118, 'jnidemo');
  var HELLO = strPair(0x1130, 0x1148, 'hello from jni');
  var UPPER = strPair(0x1168, 0x1180, 'HELLO FROM JNI');
  var CONCAT = strPair(0x11a0, 0x11b8, 'HELLO FROM JNI / 42');
  var OBJS = R.objs.concat(JN, HELLO, UPPER);

  var SYM = {};
  (SO.dynsyms || []).forEach(function (d) { if (d.name) SYM[d.name] = d; });
  var UP_OFF = SYM.Java_JniDemo_nativeUpper ? SYM.Java_JniDemo_nativeUpper.value : 0x1188;
  var ADD_OFF = SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.value : 0x1159;
  // JNIEnv 的地址不填（顶栏恒为 —）：facts 里没有任何实测出处，旧值借的是 .so 装载基址 = 编地址。
  // 详见 312-s4-call.js 顶部同名注释。
  var ENV = null;
  function n(name) { return JT[name] === undefined ? '?' : JT[name]; }

  var K_JNIDEMO = { name: 'JniDemo', cpCount: 62, classBytes: 1098, major: 61,
    flags: 'ACC_PUBLIC ACC_SUPER', superName: 'java/lang/Object', interfaces: [], fields: [],
    methods: [
      { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 5, maxStack: 1, maxLocals: 1 },
      { name: 'nativeAdd', entryPoint: 'libjnidemo.so+0x' + ADD_OFF.toString(16), bound: '已绑定', desc: '(II)I', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE', codeLen: null },
      { name: 'nativeUpper', entryPoint: 'libjnidemo.so+0x' + UP_OFF.toString(16), bound: '已绑定', desc: '(Ljava/lang/String;)Ljava/lang/String;', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE', codeLen: null },
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC, ACC_STATIC', codeLen: 26, maxStack: 3, maxLocals: 2 },
      { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 6, maxStack: 1, maxLocals: 0 }],
    cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'resolved' },
         { idx: 13, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'resolved' },
         { idx: 19, kind: 'String', text: 'hello from jni', state: 'resolved' },
         { idx: 21, kind: 'Methodref', text: 'JniDemo.nativeUpper:(Ljava/lang/String;)Ljava/lang/String;', state: 'resolved' },
         { idx: 25, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;', state: 'unresolved' },
         { idx: 29, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'unresolved' },
         { idx: 35, kind: 'String', text: 'jnidemo', state: 'resolved' },
         { idx: 37, kind: 'Methodref', text: 'java/lang/System.loadLibrary:(Ljava/lang/String;)V', state: 'resolved' },
         { idx: 54, kind: 'String', text: '\\u0001 / \\u0001', state: 'unresolved', note: 'BootstrapMethods[0] 的 recipe' }] };
  var CLASSES = R.classes.concat([K_JNIDEMO]);

  function fr(klass, method, bci, locals, operands, cpRef) {
    return { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
             cpRef: cpRef || null, returnBci: null, monitored: false };
  }
  function L(slot, name, sig, val) { return { slot: slot, name: name, sig: sig, val: val }; }
  function O(val, sig) { return { val: val, sig: sig }; }
  var ARGS = L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040（长度 0）');
  var N1 = L(1, 'n', 'I', '42');
  var PS = O('PrintStream@0x100200（System.out）', 'Ljava/io/PrintStream;');
  var STR_IN = O('String "hello from jni"@0x1130', 'Ljava/lang/String;');
  var STR_UP = O('String "HELLO FROM JNI"@0x1168（nativeUpper 的返回值）', 'Ljava/lang/String;');
  var INT42 = O('42', 'I');
  var STR_ALL = O('String "HELLO FROM JNI / 42"@0x11a0', 'Ljava/lang/String;');
  // 边界另一侧被冻住的那一帧：nativeUpper 还没返回，栈上是 (PrintStream, 参数 String)
  var FROZEN = [fr('JniDemo', 'main', 13, [ARGS, N1], [PS, STR_IN], '#21')];
  var H1 = ['[0] jstring → String@0x1130（参数 s）', '[1] jstring → String@0x1168 ← NewStringUTF'];

  function thread(w) {
    var o = w || {};
    var nat = o.state === 'NATIVE';
    return { tid: 'main', name: 'main', kind: 'java', state: o.state || 'RUNNABLE',
      stackBase: 0x7239BB400000, stackKb: 1024, jniState: o.jniState || (nat ? 'native' : 'Java'),
      pc: o.pc || { thread: 'main', klass: 'JniDemo', method: 'main', bci: (o.bci === undefined ? null : o.bci), kind: 'java' },
      frames: o.frames || FROZEN, nativeFrames: o.nativeFrames || [] };
  }
  function natPc(extra) {
    var p = { thread: 'main', klass: 'JniDemo', method: 'nativeUpper', bci: null, kind: 'native',
              sym: 'Java_JniDemo_nativeUpper@libjnidemo.so+0x' + UP_OFF.toString(16) + ' (return)',
              env: ENV, jclass: 'Class<JniDemo>（static native）', frozen: true, handleTable: H1, ret: 'rax=jstring（局部引用 [1]）' };
    for (var k in (extra || {})) p[k] = extra[k];
    return p;
  }
  function javaT(bci, operands, cpRef, locals) {
    return thread({ bci: bci, frames: [fr('JniDemo', 'main', bci, locals || [ARGS, N1], operands, cpRef)],
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: bci, kind: 'java', cpRef: cpRef || null } });
  }
  var SO_SEGS = [ JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r-xp'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r--p'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'rw-p') ];

  S.push(
    // ── 342 锚点：还在边界另一侧 ───────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', note: 'return 值正出 .so' },
      pc: natPc(),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', pc: natPc(),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeUpper', lib: 'libjnidemo.so', off: UP_OFF }] })].concat(VM_THREADS) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: tlab(UPPER_TOP), used: used(UPPER_TOP), gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 939, metaspaceUsedKb: 762, classSpaceUsedKb: 64, currentClass: 'JniDemo', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings.concat(SO_SEGS) },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: '收尾阶段开始，锚点刻意留在**还没跨回 Java** 的那一刻：rax 里是 jstring（局部引用表第 1 格），VM 栈仍冻结在 main/bci 13，两格局部引用都还活着。',
      why: '锚点全量：堆上三对 String（"jnidemo" / "hello from jni" / "HELLO FROM JNI"）一次带齐，段表含 .so 三段，线程整张端上。之所以从 native 口径起步，是因为这一阶段的主线就是"出去怎么回来"—— 回来的动作要发生在帧里，不能提前。',
      next: '先把两种返回值的差别钉住：eax 与 rax。',
      cite: 'facts.so.dynsyms（nativeUpper value=0x' + UP_OFF.toString(16) + '）；sources.js main.instrs bci 13/16；JNI 规范 §4 局部引用'
    },
    // ── 343 eax vs rax ────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', note: '两种返回值：jint 走 eax、引用走整 rax' },
      pc: natPc({ cmp: 'nativeAdd: eax=42（32 位） ‖ nativeUpper: rax=句柄 [1]（64 位）',
                  args: '—', ret: 'rax=jstring（高 32 位有意义！）' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', pc: natPc({ cmp: 'nativeAdd: eax=42 ‖ nativeUpper: rax=句柄 [1]', ret: 'rax=jstring（高 32 位有意义！）' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeUpper', lib: 'libjnidemo.so', off: UP_OFF }] })] },
      maps: { highlight: 'libjnidemo.so' },
      what: '★ 两次调用的返回值对照：`jint` 只被读低 32 位（eax=42，高半截是垃圾），`jstring` 要读完整 64 位 rax —— 里面是句柄表里的一个地址。',
      why: '这就是"标量进出"与"引用进出"在机器层的唯一区别：位宽不同、后续处理也不同（标量直接进 Java 栈槽；引用必须由 wrapper 从句柄解回 oop 再写进栈格，顺带做一次 is_oop 检查，CheckJNI 模式下更严）。',
      next: '先通过 native 返回时的过渡检查，再处理对象引用。',
      cite: 'x86-64 SysV ABI（返回值在 rax，整 64 位有效）；jnidemo.c 的两个签名（sources.js）；inferred：句柄解回 oop 的过程属实现层',
      evidence: { cmd: 'cat jni/jnidemo.c', out: [
        'JNIEXPORT jint   JNICALL Java_JniDemo_nativeAdd (JNIEnv *env, jclass c, jint a, jint b);',
        'JNIEXPORT jstring JNICALL Java_JniDemo_nativeUpper(JNIEnv *env, jclass c, jstring s);' ] }
    },
    // ── 344 返回过渡检查 ────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'templateInterpreterGenerator_x86.cpp', note: 'native_trans 检查' },
      pc: natPc({ sym: 'native_trans · safepoint / suspend check', ret: 'rax = jstring（仍为句柄）' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'native_trans', pc: natPc({ sym: 'native_trans · safepoint / suspend check', ret: 'rax = jstring（仍为句柄）' }), nativeFrames: [{ sym: 'native_trans', lib: 'libjvm.so' }] })] },
      what: '本地函数返回 jstring。线程先进入 _thread_in_native_trans，检查安全点和挂起请求。返回值仍是句柄。',
      why: '这里按 HotSpot 17 x86 解释器路径说明。线程完成过渡检查后才能安全恢复 Java 执行。',
      next: '切回 Java 状态，再复位句柄块并转换返回值。',
      cite: 'HotSpot 17 x86 · templateInterpreterGenerator_x86.cpp generate_native_entry'
    },
    // ── 345 ★check_safepoints 那一拦 ──────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'templateInterpreterGenerator_x86.cpp', note: '恢复 Java 状态与返回引用转换' },
      pc: natPc({ sym: 'JNIHandles::resolve', ret: '返回引用 → oop', handleTable: [] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'RUNNABLE', jniState: 'Java', pc: natPc({ sym: 'JNIHandles::resolve', ret: '返回引用 → oop', handleTable: [] }), nativeFrames: [] })] },
      what: '线程切回 _thread_in_Java。解释器复位 JNI 局部句柄块的分配位置，再把保存的返回句柄解析为 oop。',
      why: '复位分配位置没有立即覆盖返回句柄的内容。这是解释器内部的收尾顺序，调用方不能继续使用已结束调用的局部引用。',
      next: 'main 恢复到 BCI 16，栈上保留 PrintStream 和返回字符串。',
      cite: 'HotSpot 17 x86 · templateInterpreterGenerator_x86.cpp generate_native_entry',
      // 不给 evidence：本机没有 JDK 的 C++ 源码树可 grep（连 thread.cpp 都不在仓库里），而旧版这条写的
      // threadSolaris.cpp 随 Solaris 支持在 JDK 14 就被删了 —— 命令必然跑不通。状态机那一串名字属静态阅读。
    },
    // ── 346 回到 Java：iload_1 之前 ────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 16, expect: 'iload_1' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 16, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [javaT(16, [PS, STR_UP], null)] },
      what: '口径切回 Java：VM 栈解冻（1 帧、nativeFrames 清空），nativeUpper 的返回值压在了参数那一格的位置上 —— 栈上现在是 (PrintStream, String"HELLO FROM JNI"@0x1168)。即将执行 `16: iload_1`。',
      why: '调用消耗参数字符串，返回的 Java 引用占一个栈槽。下一条 iload_1 会把先前的整数结果压回栈。',
      next: 'bci 17 的 invokedynamic 要吞三格吐一格。',
      cite: 'sources.js main.instrs bci 16（iload_1, size 1）+ locals（n slot1 8–26）；JVMS §6.5 iload、§2.11.1'
    },
    // ── 347 三格凑齐（max_stack 上界） ─────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 17, expect: 'invokedynamic' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 17, kind: 'java', cpRef: '#25' },
      currentThread: 'main',
      threads: { upsert: [javaT(17, [PS, STR_UP, INT42], '#25')] },
      what: '`16: iload_1` 的效果：42 上栈 —— 栈深 3，正好是 main 的 max_stack=3 上界。现在站在 `17: invokedynamic #25, 0`。',
      why: '校验器为什么必须知道 max_stack：这一刻三格同时在场（一个引用 + 一个引用 + 一个 int）。JVMS §4.10.1 的"操作数栈高度"检查就是拿这一批格子对类型流的，超了就是 VerifyError。',
      next: '下一帧只点进拼接的"调用点"内部：BootstrapMethods 与配方字符串。',
      cite: 'sources.js main.instrs bci 17（invokedynamic #25,0 size 5）+ main.maxStack=3；JVMS §4.10.1、§6.5 invokedynamic'
    },
    // ── 348 拼接只点一层 ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', line: 9, method: 'main', bci: 17, endBci: 17, expect: 'invokedynamic' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 17, kind: 'java', cpRef: '#25' },
      currentThread: 'main',
      threads: { upsert: [javaT(17, [PS, STR_UP, INT42], '#25')] },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 25, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;', state: 'resolved' },
        { idx: 54, kind: 'String', text: '\\u0001 / \\u0001', state: 'resolved' }] }] },
      what: '往调用点里看一眼（只点一层）：#25 是 InvokeDynamic，指向 BootstrapMethods[0] = `StringConcatFactory.makeConcatWithConstants`，配方是常量池 #54 那个 `\\u0001 / \\u0001` —— 两个 \\u0001 就是"这里插一个参数"。',
      why: '第一次执行要跑引导方法建 CallSite，之后每次只是调一个 MethodHandle；LambdaForm 的内部按设计文档 §二 明确不展开。与 S2 的 print 那两处 invokedynamic 同构：javac 把 `+` 拼接全交给这一条指令，Java 层看不到 StringBuilder。',
      next: '拼接结果作为新对象出现在下一帧的堆上。',
      cite: 'sources.js JniDemo.cp #25 InvokeDynamic / #54 String "\\u0001 / \\u0001"（BootstrapMethods 属性实测）；JVMS §4.7.23、§6.5 invokedynamic',
      evidence: { cmd: 'javap -v -p JniDemo.class', out: [
        '  #25 = InvokeDynamic      #0:#26   // #0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;',
        '  #54 = String             #55      // \\u0001 / \\u0001' ] }
    },
    // ── 349 拼接效果 + println 之前 ────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-return', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 22, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 22, kind: 'java', cpRef: '#29' },
      currentThread: 'main',
      threads: { upsert: [javaT(22, [PS, STR_ALL], '#29')] },
      heap: { used: used(CONCAT_TOP), tlab: tlab(CONCAT_TOP), upsert: CONCAT },
      what: 'invokedynamic 落定：吞掉 (String, int) 两格、压回一格拼好的 "HELLO FROM JNI / 42"@0x11a0（+ byte[19]@0x11b8 = 24+40=64B，TLAB 第四次碰撞）。现在栈上两格，即将执行 `22: invokevirtual #29 // PrintStream.println`。',
      why: 'S4 的全部信息量在这一格里合流：这串字符的左半边来自 .so 里的 C 循环，右半边来自寄存器 eax 的那个 int。byte[19] 要 40B 是因为 19 字节向上取整到 8 的倍数（头 16 + 24）。',
      next: 'println 往下三层（println → writeln → write(1,…)）与 S1 同路，一帧带过。',
      cite: 'sources.js main.instrs bci 22 + cp #29 Methodref println；facts.objSizes["java/lang/String"]=24；JVMS §6.5 invokedynamic、§2.11.1',
      evidence: { cmd: 'javap -c -p JniDemo.class', out: [
        '      17: invokedynamic #25,  0  // InvokeDynamic #0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;',
        '      22: invokevirtual #29   // Method java/io/PrintStream.println:(Ljava/lang/String;)V' ] }
    },
    // ── 350 控制台落定 + return 之前 ───────────────────────────────────────
    {
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 29, state: 'resolved' }] }] },
      scene: 'jni', phase: 's4-return', tag: 'verified', layer: 'os', focus: 'term',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 25, expect: 'return' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 25, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [javaT(25, [], null)] },
      term: { put: 'HELLO FROM JNI / 42\n' },
      what: 'println 的三层走到最底下：`write(1, "HELLO FROM JNI / 42\\n", 20)` 落进控制台（strace 实测 seq 492），栈被弹空，main 停在 `25: return` 之前。',
      why: '这一帧是 F1 的收尾帧：src 指向 return，面板显示的却是上一条（invokevirtual）执行完的样子 —— 栈 0 格 + 屏幕上那一行。20 字节 = "HELLO FROM JNI"（14）+ " / "（3）+ "42"（2）+ 换行（1）= 19 个可见字符再加那一个 \n，一半来自 .so 里的那个 C 循环、一半来自寄存器 eax 里的那个 int。',
      next: '执行 main 的 return，结束本次进程。',
      cite: 'facts.syscallSeq.jni seq 492（write 的字节数 20 实测）+ facts.so.loadLibraryRun.stdoutBytes=20；sources.js main.instrs bci 25',
      evidence: { cmd: 'strace -e write java … JniDemo', out: ['492 write(1, "HELLO FROM JNI / 42\\n", 20) = 20'] }
    },
    // ── 351 S4 末帧：卸载与退出 ────────────────────────────────────────────
    {
      mode: '进程结束',
      scene: 'jni', phase: 's4-return', tag: 'inferred', layer: 'hotspot', focus: 'term',
      src: { kind: 'os', cls: null, note: 'JavaMain → DestroyJavaVM → exit(0)' },
      pc: { thread: 'main', kind: 'native', bci: null, sym: 'exit(0)' },
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'TERMINATED', jniState: null, pc: { thread: 'main', kind: 'native', bci: null, sym: 'exit(0)' }, frames: [], nativeFrames: [] })] },
      maps: { highlight: 'libjnidemo.so' },
      // 退出码走帧而不是让面板去猜末帧：数值直接取实测那条（facts.so.loadLibraryRun.exitCode，实测 0），
      // 不是推定。errs 一个都没用 —— 同一次跑的 facts.so.loadLibraryRun.stderr 是空串，没有红字可画。
      term: { exit: (SO.loadLibraryRun || {}).exitCode },
      what: 'main 返回，进程以退出码 0 结束。标准输出为 HELLO FROM JNI / 42。',
      why: '本例由应用类加载器加载库。若改由可回收的自定义类加载器加载，库卸载时才可能调用 JNI_OnUnload。导出该符号和正常退出都不能证明回调已执行。',
      next: '本场景结束，可重播两次本地调用。',
      cite: 'facts.so.loadLibraryRun · JNI Invocation API · JNI_OnUnload · NativeLibraries.java',
      evidence: { cmd: (SO.loadLibraryRun && SO.loadLibraryRun.cmd) || 'java -Djava.library.path=jni -Xms64m -Xmx64m JniDemo',
        out: [(SO.loadLibraryRun && SO.loadLibraryRun.stdout || 'HELLO FROM JNI / 42\n').replace('\n', '') + '   (exit ' + (SO.loadLibraryRun ? SO.loadLibraryRun.exitCode : 0) + ')'] }
    }
  );
})();
