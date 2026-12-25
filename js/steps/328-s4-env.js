// 阶段 s4-env（14 帧 / 步 328–341）：nativeUpper 走完整链路 —— (*env)->GetStringUTFChars（函数表实测第 169 项、
// env 是指针的指针）→ malloc 出来的 UTF-8 缓冲 → char out[128] 在 native 栈上 → 逐字符转大写 →
// ReleaseStringUTFChars(170) → NewStringUTF(167) 回到 Java 堆 → 局部引用表随 HandleMark 进/出。
// 索引一律读 facts.jniTable.byName（extract-jni.mjs 从 jni.h 的 struct JNINativeInterface_ 数出来的实测值），不写死。
// 规则 F1：329/330/331 是解释器派发帧；332 之后全是 native 口径，Java 帧冻结在 bci 13。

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

  // ── 堆：TLAB 接着 s4-load 的 0x1130 往上碰 ──
  var TLAB0 = 0x1100, JN_TOP = 0x1130, HELLO_TOP = 0x1168, UPPER_TOP = 0x11a0;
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
  var OBJS = R.objs.concat(JN);

  var SYM = {};
  (SO.dynsyms || []).forEach(function (d) { if (d.name) SYM[d.name] = d; });
  var UP_OFF = SYM.Java_JniDemo_nativeUpper ? SYM.Java_JniDemo_nativeUpper.value : 0x1188;
  var ADD_OFF = SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.value : 0x1159;
  var UP_SYM = 'Java_JniDemo_nativeUpper@libjnidemo.so+0x' + UP_OFF.toString(16);
  // JNIEnv 的地址不填（顶栏恒为 —）：facts 里没有任何实测出处，旧值借的是 .so 装载基址 = 编地址。
  // 详见 312-s4-call.js 顶部同名注释。
  var ENV = null;

  function idx(name) { return JT[name]; }
  function n(name) { return JT[name] === undefined ? '?' : JT[name]; }
  function byteOff(name) { return idx(name) === undefined ? '?' : '0x' + (idx(name) * 8).toString(16); }

  var K_JNIDEMO = { name: 'JniDemo', cpCount: 62, classBytes: 1098, major: 61,
    flags: 'ACC_PUBLIC ACC_SUPER', superName: 'java/lang/Object', interfaces: [], fields: [],
    methods: [
      { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 5, maxStack: 1, maxLocals: 1 },
      { name: 'nativeAdd', desc: '(II)I', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE', codeLen: null,
        entryPoint: 'libjnidemo.so+0x' + ADD_OFF.toString(16), bound: '已绑并已执行一次' },
      { name: 'nativeUpper', desc: '(Ljava/lang/String;)Ljava/lang/String;', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE',
        codeLen: null, binding: 'Java_JniDemo_nativeUpper', entryPoint: 'libjnidemo.so+0x' + UP_OFF.toString(16), bound: '查找式已绑定' },
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC, ACC_STATIC', codeLen: 26, maxStack: 3, maxLocals: 2 },
      { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 6, maxStack: 1, maxLocals: 0 }],
    cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'resolved' },
         { idx: 13, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'resolved' },
         { idx: 19, kind: 'String', text: 'hello from jni', state: 'resolved' },
         { idx: 21, kind: 'Methodref', text: 'JniDemo.nativeUpper:(Ljava/lang/String;)Ljava/lang/String;', state: 'unresolved' },
         { idx: 25, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;', state: 'unresolved' },
         { idx: 29, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'unresolved' },
         { idx: 35, kind: 'String', text: 'jnidemo', state: 'resolved' },
         { idx: 37, kind: 'Methodref', text: 'java/lang/System.loadLibrary:(Ljava/lang/String;)V', state: 'resolved' },
         { idx: 54, kind: 'String', text: '\\u0001 / \\u0001', state: 'unresolved' }] };
  var CLASSES = R.classes.concat([K_JNIDEMO]);

  function fr(klass, method, bci, locals, operands, cpRef) {
    return { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
             cpRef: cpRef || null, returnBci: null, monitored: false };
  }
  function L(slot, name, sig, val) { return { slot: slot, name: name, sig: sig, val: val }; }
  function O(val, sig) { return { val: val, sig: sig }; }
  var ARGS = L(0, 'args', '[Ljava/lang/String;', 'String[]@0x1040（长度 0）');
  var N1 = L(1, 'n', 'I', '42');
  var PS = O('PrintStream@0x200（System.out）', 'Ljava/io/PrintStream;');
  var STR_IN = O('String "hello from jni"@0x1130', 'Ljava/lang/String;');
  // 跨边界期间被冻住的那一帧：bci 13、两格（PrintStream + 待传的 String）
  var FROZEN = [fr('JniDemo', 'main', 13, [ARGS, N1], [PS, STR_IN], '#21')];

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
              sym: UP_SYM, env: ENV, jclass: 'Class<JniDemo>（static native）', frozen: true, handleTable: [] };
    for (var k in (extra || {})) p[k] = extra[k];
    return p;
  }
  function natFrames(off) {
    return [{ sym: 'Java_JniDemo_nativeUpper', lib: 'libjnidemo.so', off: off === undefined ? UP_OFF : off }];
  }
  var SO_SEGS = [ JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r-xp'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r--p'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'rw-p') ];

  S.push(
    // ── 328 锚点：nativeAdd 已返回，istore_1 之前 ──────────────────────────
    {
      scene: 'jni', phase: 's4-env', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', line: 8, method: 'main', bci: 7, endBci: 7, expect: 'istore_1' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 7, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [thread({ bci: 7, frames: [fr('JniDemo', 'main', 7, [ARGS], [O('42', 'I')], null)] })].concat(VM_THREADS) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: tlab(JN_TOP), used: used(JN_TOP), gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 939, metaspaceUsedKb: 762, classSpaceUsedKb: 64, currentClass: 'JniDemo', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings.concat(SO_SEGS) },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'env 阶段开始：eax 的 42 已经躺在操作数栈上，`7: istore_1` 还没执行 —— 所以此刻局部表只有 slot0=args，slot1 还是空的。',
      why: '锚点全量：堆 = BASE_OBJS + "jnidemo" 那一对；段表 = SEGS.ready + .so 三段；线程 = main + 6 条 VM/GC 线程整张端上。#21（nativeUpper）此刻仍未解析 —— 惰性解析要等 bci 13 那次执行，而下一批帧要带着一个**对象**跨边界，那才是 JNI 真正要学的那套账。',
      next: 'istore_1 把 42 存进 slot1，然后 getstatic System.out。',
      cite: 'sources.js main.instrs（7: istore_1 / 8: getstatic #13 / 11: ldc #19 / 13: invokestatic #21）+ locals（n 的作用域 8–26）'
    },
    // ── 329 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 8, expect: 'getstatic' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 8, kind: 'java', cpRef: '#13' },
      threads: { upsert: [thread({ bci: 8, frames: [fr('JniDemo', 'main', 8, [ARGS, N1], [], '#13')] })] },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 13, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'resolved' }] }] },
      what: '`7: istore_1` 的效果：42 进了 slot1（作用域正好从 bci 8 开始），操作数栈清空。现在站在 `8: getstatic #13 // Field java/lang/System.out`。',
      why: '这一帧同时示范两件事：istore 弹一格写一槽（栈深 1→0），以及"局部表按作用域出现"—— n 只因为 bci 8 才够到 LocalVariableTable 里 start=8 那条记录才画得出来。',
      next: '下一帧栈上多一格 PrintStream（引导期就建好的那个 System.out）。',
      cite: 'sources.js main.locals（args slot0 0–26 / n slot1 8–26）+ cp #13 Fieldref；JVMS §6.5 istore、§2.6.1'
    },
    // ── 330 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 11, expect: 'ldc' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 11, kind: 'java', cpRef: '#19' },
      threads: { upsert: [thread({ bci: 11, frames: [fr('JniDemo', 'main', 11, [ARGS, N1], [PS], '#19')] })] },
      what: 'getstatic 落定：栈上一格 PrintStream@0x200（S1 里 System.<clinit> + setOut0 建好的那个，本帧不分配任何东西）。现在站在 `11: ldc #19 // String hello from jni`。',
      why: '#19 仍是 unresolved —— 字符串字面量要等第一次 ldc 才实例化并 intern，所以下一帧堆上才长出这一对对象。这与 282 帧的 "jnidemo" 完全同构。',
      next: 'ldc 之后栈上两格，正好是 nativeUpper 要的全部参数。',
      cite: 'sources.js main.instrs bci 8/11；JVMS §6.5 getstatic、§5.4.3 ldc 的字符串常量解析；JVM.READY.objs 的 java/io/PrintStream@0x200'
    },
    // ── 331 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 13, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 13, kind: 'java', cpRef: '#21' },
      threads: { upsert: [thread({ bci: 13, frames: [fr('JniDemo', 'main', 13, [ARGS, N1], [PS, STR_IN], '#21')] })] },
      heap: { used: used(HELLO_TOP), tlab: tlab(HELLO_TOP), upsert: HELLO },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 19, kind: 'String', text: 'hello from jni', state: 'resolved' },
        { idx: 21, kind: 'Methodref', text: 'JniDemo.nativeUpper:(Ljava/lang/String;)Ljava/lang/String;', state: 'resolved' }] }] },
      what: 'ldc #19 的效果：堆上长出 String"hello from jni"@0x1130 + byte[14]@0x1148（24+32=56B，TLAB top 0x1130→0x1168），#19/#21 都变 resolved；现在栈上两格，即将执行 `13: invokestatic #21`。',
      why: 'byte[14] 是 32B 而不是 30B：头 16 + 14 字节向上取整到 8 的倍数（ObjectAlignmentInBytes=8，压缩 oops 下 klass 只占 4B）。14 个字符全是 LATIN1，coder=0。',
      next: '这一次跨边界要带一个对象引用过去 —— 局部引用表要登场了。',
      cite: 'sources.js main.instrs bci 11/13 + cp #19/#21；facts.flags（UseCompressedOops/ObjectAlignmentInBytes）；facts.objSizes["java/lang/String"]=24',
      evidence: { cmd: 'javap -c -p JniDemo.class', out: [
        '      11: ldc           #19   // String hello from jni',
        '      13: invokestatic  #21   // Method nativeUpper:(Ljava/lang/String;)Ljava/lang/String;' ] }
    },
    // ── 332 跨进 nativeUpper ───────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', line: 21, expect: 'JNIEXPORT jstring JNICALL' },
      pc: natPc({ args: 'rdi=env rsi=jclass rdx=jstring（句柄，不是 char*）', ret: '—' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', pc: natPc({ args: 'rdi=env rsi=jclass rdx=jstring（句柄，不是 char*）', ret: '—' }),
        nativeFrames: natFrames() })] },
      what: '第二次跨边界：`Java_JniDemo_nativeUpper`（实测 +0x' + UP_OFF.toString(16) + '、函数体 428 字节，比 nativeAdd 的 47B 大将近十倍）。VM 栈冻结在 main/bci 13，状态位直接翻到 _thread_in_native。',
      why: '第三个参数 rdx 装的**不是** char*，也不是对象指针，而是一个 jstring —— JNI 局部引用。Java 侧一切就绪（两格实参还在冻结的帧上），C 侧却只能隔着句柄说话。',
      next: '先看清这个句柄从哪来：HandleMark 进栈。',
      cite: 'facts.so.dynsyms（Java_JniDemo_nativeUpper value=0x' + UP_OFF.toString(16) + ' size=428）；jnidemo.c:21（sources.js 实测行）',
      evidence: { cmd: 'cat jni/jnidemo.c', out: [
        'JNIEXPORT jstring JNICALL Java_JniDemo_nativeUpper(JNIEnv *env, jclass c, jstring s) {' ] }
    },
    // ── 333 HandleMark / 局部引用表 ────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', note: 'HandleMark 进入：JNIHandleBlock 建起来' },
      pc: natPc({ args: 'rdi=env rsi=jclass rdx=jstring', ret: '—',
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: 'rdi=env rsi=jclass rdx=jstring', ret: '—',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: natFrames() })] },
      what: 'wrapper 进 .so 之前先压一个 **HandleMark**：本线程的 JNIHandleBlock 从这里开始分配，jstring 参数占第 0 格。顶栏「局部引用表」chip 此刻是 ▒1。',
      why: '为什么非要有这张表：native 期间 GC 照样能跑（321 帧刚把线程从安全点名单里摘掉），对象可能被移动 —— 句柄表让 GC 只需改表项，而不必去改 C 的寄存器/栈。代价是"引用不能跨调用保存"：出了这个 HandleMark 句柄就作废，想留得要 NewGlobalRef（表第 ' + n('NewGlobalRef') + ' 项）。',
      next: '现在拿字符串内容：(*env)->GetStringUTFChars。',
      cite: 'JNI 规范 §4.1/§4.5（局部引用与 HandleMark 语义）；hotspot 的 JNIHandleBlock（inferred）；facts.jniTable.byName.NewGlobalRef=' + n('NewGlobalRef')
    },
    // ── 334 函数表寻址链 ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 22, expect: 'const char *u = (*env)' },
      pc: natPc({ args: 'rdi=env rsi=jstring s rdx=NULL', ret: '（执行中）',
                  table: { index: idx('GetStringUTFChars'), name: 'GetStringUTFChars',
                           byteOffset: idx('GetStringUTFChars') === undefined ? '?' : idx('GetStringUTFChars') * 8 },
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: 'rdi=env rsi=jstring s rdx=NULL', ret: '（执行中）',
                    table: { index: idx('GetStringUTFChars'), name: 'GetStringUTFChars' },
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: natFrames() })] },
      what: '`(*env)->GetStringUTFChars(env, s, NULL)` 展开成三步：① `*env` 取到 functions 表；② 数到第 **' + n('GetStringUTFChars') + '** 项（实测：extract-jni.mjs 从 jni.h 的 `struct JNINativeInterface_` 按成员顺序数的，表共 ' + (F.jniTable ? F.jniTable.total : 234) + ' 项 × ' + (F.jniTable ? F.jniTable.entrySizeBytes : 8) + 'B）；③ `call` 并把 env、s、NULL 按 ABI 摆进 rdi/rsi/rdx。',
      why: '表开头那 4 个 reserved 槽（实测 facts.jniTable.list 的索引 0–3 全是 reserved，不是三个）留着是为将来的表扩展和 C++ 侧内部字段占位 —— 表是 ABI，成员只能往后加、不能往前插，一旦占位掉就永远占着。也正因为有这 4 格，GetVersion 才恰好落在第 4 项、FindClass 在第 6 项。isCopy 那个出参传 NULL 表示"我不关心有没有拷贝" —— 但 JVM 完全可以真拷，这一点下一帧兑现。',
      next: '表里第 ' + n('GetStringUTFChars') + ' 项的返回值是一个 char*。',
      cite: 'facts.jniTable.byName.GetStringUTFChars=' + n('GetStringUTFChars') + '（字节偏移 ' + byteOff('GetStringUTFChars') + '）；jni.h structLines=' + JSON.stringify(F.jniTable ? F.jniTable.structLines : []),
      evidence: { cmd: "awk 'NR>=214 && NR<=773' jni.h | grep -n 'GetStringUTFChars'", out: [
        'GetStringUTFChars        index = ' + n('GetStringUTFChars') + '（tableBytes ' + (F.jniTable ? F.jniTable.tableBytes : 1872) + ' / 234 项）' ] }
    },
    // ── 335 UTF-8 缓冲（效果帧） ───────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', note: 'GetStringUTFChars → malloc 的 UTF-8 缓冲' },
      pc: natPc({ args: '—', ret: 'rax=char* "hello from jni\\0"（15B）', isCopy: 'NULL（不关心）',
                  table: { index: idx('GetStringUTFChars'), name: 'GetStringUTFChars' },
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: '—', ret: 'rax=char* "hello from jni\\0"（15B）',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: natFrames() })] },
      maps: { highlight: '[heap]' },
      phys: { upsert: [{ cat: 'Internal', reservedKb: (F.nmt && F.nmt.Internal && F.nmt.Internal.reservedKb) || 212,
        committedKb: (F.nmt && F.nmt.Internal && F.nmt.Internal.committedKb) || 212, note: 'JNI 字符串缓冲（malloc/brk 侧）' }] },
      what: '返回值 rax 指向一块**另外的内存**：14 个字符 + 结尾 0 = 15 字节的 UTF-8 缓冲，由 JVM 侧分配（Java 堆里存的是 byte[]，不是 NUL 结尾的 C 串，所以几乎必然要拷一份）。',
      why: '这就是 isCopy 存在的原因，也是"Release 之前别改内容"这条规矩的来源。malloc 涨的这 16B 画不成新段：facts.proc.maps 只在进程挂住时取过一次快照，[heap]（brk，实测 284KB）之后的增长无从回读，所以只落到 Tab1 的 NMT Internal 上，并整帧标 inferred。',
      next: 'C 侧要一个地方放结果：char out[128]。',
      cite: 'JNI 规范 GetStringUTFChars（可能返回拷贝，isCopy 出参）；facts.proc.maps 的 [heap] rw-p 行（284K）；facts.nmt.Internal',
      evidence: { cmd: "grep '\\[heap\\]' /proc/<pid>/maps", out: (F.proc && F.proc.maps || []).filter(function (m) {
        return m.name === '[heap]';
      }).slice(0, 2).map(function (m) { return m.perm + '  ' + m.sizeKb + 'K  (brk)' }) }
    },
    // ── 336 native 栈上的数组 ──────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 26, expect: 'char   out[128];' },
      pc: natPc({ args: 'u=char*', ret: 'out[128]（本帧的栈上数组）',
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: 'u=char*', ret: 'out[128]（本帧的栈上数组）',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeUpper', lib: 'libjnidemo.so', off: UP_OFF }] })] },
      maps: { highlight: 'thread (anon)' },
      what: '`jsize n = (*env)->GetStringUTFLength(env, s);`（表第 ' + n('GetStringUTFLength') + ' 项）与 `char out[128];` —— 这 128 字节全在 **.so 自己的 C 栈帧**里，跟 Java 的 VM 栈帧没有关系。',
      why: 'Tab2 里涨的是**main 这条 JavaThread 自己的栈**，段名 `thread (anon)`，不是任何 Java 侧区域，也不是 `[stack]`：Linux 上 `java` 的初始线程（tid == pid，`[stack]` 就是它的）在 JLI_Launch→ContinueInNewThread 里换了线程，之后一直 parked 在 pthread_join 上，HotSpot 根本不知道它（ps -T 数出 22 个内核任务、Thread.print 只有 21 条，差的就是它）—— 跑 JNI、跑解释器的 main JavaThread 是 JVM 自己 mmap 出来的一条 pthread，栈实测 1024KB（facts.threads.atMain[0] 的 stackLo/stackHi，与 flags.ThreadStackSize=1024 对上）。段表侧能独立对上这本账：`facts.proc.maps` 的 213 行里 `thread (anon)` 有 33 行 —— rw-p 20 行（13×1008K + 7×1024K）加 13 行 `---p` 16K 守护页，1008+16 正好是 1024K 那条栈的两半，而 20 行 rw-p 恰好等于同一个样板进程 NMT 数的 `thread=20`；`[stack]` 却只有 **1 行 132K** —— 132K 的段装不下一条 1024K 的线程栈，那 128B 的 C 局部数组自然也不在它上面。Tab3 的"VM 栈"那一栏此刻一动不动。这就是"边界之外没有 Java 栈帧"最实在的一张图：一个 C 局部数组就能占 128B，而 Java 侧一格都没多。',
      next: '循环开始：逐字符判断要不要减 32。',
      cite: 'jnidemo.c:25–27（sources.js 实测行）；facts.jniTable.byName.GetStringUTFLength=' + n('GetStringUTFLength') + '；facts.proc.maps 的 thread (anon) 行（rw-p 20 行 = 13×1008K + 7×1024K，另有 13 行 ---p 16K 守护页；main 的栈段名不是 [stack]）+ 同表唯一的 [stack] rw-p 132K 行（初始线程的栈，尺寸即反证）+ facts.nmt.variants.holdJniDemo.thread=20；facts.threads.atMain[0].{stackLo,stackHi,stackKb}；facts._provenance.threads.note（22 与 21 的差集 = 初始线程）'
    },
    // ── 337 转大写循环 ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'os', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 31, expect: "out[i] = (char)((ch >= '" },
      pc: natPc({ args: 'u="hello from jni" i=0..13', ret: 'out[] = "HELLO FROM JNI"（未加结尾 0）',
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: 'u="hello from jni" i=0..13', ret: 'out[] = "HELLO FROM JNI"',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeUpper (loop)', lib: 'libjnidemo.so', off: UP_OFF }] })] },
      what: '`out[i] = (char)((ch >= \'a\' && ch <= \'z\') ? ch - 32 : ch);` 跑 14 轮：空格不在 a–z 里所以原样保留 —— 结果 "HELLO FROM JNI"。整个循环 JVM 一次都没参与。',
      why: 'ASCII 大小写差 32 = 0x20，正好是 bit5，所以一次异或式减法就够（这也是为什么它只对拉丁字母成立：中文/重音字符得走 Character.toUpperCase 那一套）。顺带说明为什么这个 .so 里没有任何 JNIEnv 调用 —— 计算本身完全在 C 的边界内。',
      next: 'out[lim]=0 收尾，然后把 UTF-8 缓冲归还。',
      cite: 'jnidemo.c:29–33（sources.js 实测行，含 lim 的截断保护）；轮数由 GetStringUTFLength 的实测长度 14 推得（推演）'
    },
    // ── 338 ReleaseStringUTFChars ──────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 35, expect: '(*env)->ReleaseStringUTFChars' },
      pc: natPc({ args: 'rdi=env rsi=jstring rdx=char*', ret: '（缓冲已归还）',
                  table: { index: idx('ReleaseStringUTFChars'), name: 'ReleaseStringUTFChars' },
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: 'rdi=env rsi=jstring rdx=char*', ret: '（缓冲已归还）',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: natFrames() })] },
      maps: { highlight: '[heap]' },
      what: '`(*env)->ReleaseStringUTFChars(env, s, u)` —— 表第 **' + n('ReleaseStringUTFChars') + '** 项（紧挨着 169 后面那位）：把 335 帧那块 UTF-8 缓冲归还，rax 里的 char* 从此不许再用。',
      why: '成对出现是硬规矩：Get/Release 不配对就是 native 侧的内存泄漏，而 JVM 无法替你兜（它只能靠 CheckJNI 检查调用顺序）。注意句柄 [0] 还在 —— 归还的是缓冲区，不是那个 jstring 引用。',
      next: '最后一件事：把结果变成一个真正的 Java String。',
      cite: 'facts.jniTable.byName.ReleaseStringUTFChars=' + n('ReleaseStringUTFChars') + '（实测下标）；jnidemo.c:35（sources.js）'
    },
    // ── 339 NewStringUTF 调用 ──────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 36, expect: 'return (*env)->NewStringUTF' },
      pc: natPc({ args: 'rdi=env rsi=char* "HELLO FROM JNI"', ret: '（正在分配 Java String）',
                  table: { index: idx('NewStringUTF'), name: 'NewStringUTF' },
                  handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: 'rdi=env rsi=char* "HELLO FROM JNI"', ret: '（正在分配 Java String）',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）'] }),
        nativeFrames: natFrames() })] },
      what: '`return (*env)->NewStringUTF(env, out);` —— 表第 **' + n('NewStringUTF') + '** 项：这一次方向反了，从 C 的 Modified-UTF-8 走回 Java 堆。本帧堆上还没有新对象（F1：效果在 340 帧）。',
      why: '为什么 Java 侧要专门一个"从 char* 建 String"的入口：coder/LATIN1 的判定、byte[] 的长度与对齐、字符串表的 intern 都只有 JVM 自己能做；C 只能交一个 NUL 结尾的字节串。这也是本函数里第 **4** 次查函数表（jnidemo.c:22 GetStringUTFChars → :25 GetStringUTFLength → :35 ReleaseStringUTFChars → :36 NewStringUTF，源码顺序数下来就是 4 次），数出来的地址就是 ' + n('NewStringUTF') + ' 号 —— 428 字节的函数体里 call *%rax 这类表调用有 4 处，外加循环与栈操作；表调用的绝对字节数没跑过 objdump（属静态阅读 + 推演），钉得住的只有 facts.so.dynsyms 的 value=0x' + UP_OFF.toString(16) + ' 与 size=428。',
      next: '下一帧堆上长一对新对象，局部引用表多一格。',
      cite: 'facts.jniTable.byName.NewStringUTF=' + n('NewStringUTF') + '；jnidemo.c:36（sources.js）；JVMS §3.1（Modified-UTF-8）',
      evidence: { cmd: 'cat jni/jnidemo.c', out: [
        '    (*env)->ReleaseStringUTFChars(env, s, u);', '    return (*env)->NewStringUTF(env, out);' ] }
    },
    // ── 340 效果：回到 Java 堆 + 句柄表第 1 格 ─────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', note: 'NewStringUTF 的返回：jstring 句柄' },
      pc: natPc({ args: '—', ret: 'rax=jstring（局部引用 [1]）',
                  handleTable: ['[0] jstring → String@0x1130（参数 s）', '[1] jstring → String@0x1168 ← NewStringUTF'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: '—', ret: 'rax=jstring（局部引用 [1]）',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）', '[1] jstring → String@0x1168 ← NewStringUTF'] }),
        nativeFrames: natFrames() })] },
      heap: { used: used(UPPER_TOP), tlab: tlab(UPPER_TOP), upsert: UPPER },
      what: 'NewStringUTF 落定：Java 堆上长出 String"HELLO FROM JNI"@0x1168 + byte[14]@0x1180（24+32=56B），句柄挂进局部引用表第 1 格；rax 装的就是这格的引用值，不是对象指针。',
      why: '此刻堆上同时有"输入 hello from jni"与"输出 HELLO FROM JNI"两对 String —— 一次跨边界的字符串往返在堆上留下的全部痕迹。表第 0 格还活着，因为参数 s 的生命周期属于这个 HandleMark，不由 NewStringUTF 决定。',
      next: '收口：函数表全景 + 一次 JNI 调用一共查了几张表。',
      cite: 'jniutil.cpp 的 NewStringUTFImpl（inferred）；facts.objSizes["java/lang/String"]=24；对象尺寸按压缩 oops 推演'
    },
    // ── 341 函数表全景 ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-env', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeUpper', note: '本函数一共查了 4 次函数表' },
      pc: natPc({ args: '—', ret: 'rax=jstring（局部引用 [1]）',
                  table: { index: idx('NewStringUTF'), name: 'NewStringUTF', usedInThisCall: 4 },
                  handleTable: ['[0] jstring → String@0x1130（参数 s）', '[1] jstring → String@0x1168 ← NewStringUTF'] }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE',
        pc: natPc({ args: '—', ret: 'rax=jstring（局部引用 [1]）',
                    handleTable: ['[0] jstring → String@0x1130（参数 s）', '[1] jstring → String@0x1168 ← NewStringUTF'] }),
        nativeFrames: natFrames() })] },
      what: '全景对照：这一趟用了 ' + n('GetStringUTFChars') + '/' + n('GetStringUTFLength') + '/' + n('ReleaseStringUTFChars') + '/' + n('NewStringUTF') + ' 四项；整张表 ' + (F.jniTable ? F.jniTable.total : 234) + ' 项 × 8B = ' + (F.jniTable ? F.jniTable.tableBytes : 1872) + 'B，本场景还会用到的坐标是 GetVersion=' + n('GetVersion') + '、FindClass=' + n('FindClass') + '、ThrowNew=' + n('ThrowNew') + '、DeleteLocalRef=' + n('DeleteLocalRef') + '、RegisterNatives=' + n('RegisterNatives') + '。',
      why: '为什么编号能这么硬：它不是文档里的约定，而是 jni.h 里 struct 成员顺序的**事实**，由 extract-jni.mjs 数出来烘进 facts（含 jni.h 的 sha256）。换一份 JDK 头文件重跑抽取，帧里的数字会跟着变 —— V11 的值级抽查就盯这一条。',
      next: '阶段 s4-return：rax 怎么回到 Java 的操作数栈，以及 check_safepoints 那一拦。',
      cite: 'facts.jniTable（list/total/entrySizeBytes/tableBytes/header.sha256 全部实测）；design §七 事实基线表'
    }
  );
})();
