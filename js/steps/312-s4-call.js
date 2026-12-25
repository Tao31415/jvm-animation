// 阶段 s4-call（16 帧 / 步 312–327）：invokestatic nativeAdd → 当前 JavaFrame 转成 native 帧 →
// 按 SysV AMD64 ABI 摆参数（env→rdi、jclass→rsi、a→edx、b→ecx）→ _thread_in_Java 切 _thread_in_native（脱离安全点）
// → 跳进 libjnidemo.so+0x1159（47B 函数体）→ eax=42 → 切回 _thread_in_Java → istore_1。
// 这一段是全项目的口径分水岭：316 帧起 Java 侧 PC 冻结、顶栏整套 chip 换成寄存器组（设计文档 §五 S4-C）。
// 规则 F1：313/314/315/327 是解释器派发帧，面板画"执行之前"；副作用一律打在下一帧。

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

  var TLAB0 = 0x1100, JN_TOP = 0x1130;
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
  var OBJS = R.objs.concat(strPair(0x1100, 0x1118, 'jnidemo'));

  var SYM = {};
  (SO.dynsyms || []).forEach(function (d) { if (d.name) SYM[d.name] = d; });
  var ADD_OFF = SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.value : 0x1159;
  var UP_OFF = SYM.Java_JniDemo_nativeUpper ? SYM.Java_JniDemo_nativeUpper.value : 0x1188;
  var ADD_SYM = 'Java_JniDemo_nativeAdd@libjnidemo.so+0x' + ADD_OFF.toString(16);
  // JNIEnv 的地址：全项目**一个都不填**（顶栏那一格恒为 —）。
  // 理由：facts 里没有任何 JNIEnv 的实测出处 —— 它是 wrapper 在 native C 帧里为**本线程**准备的指针，
  // 指向 libjvm 里的 static `JNINativeInterface_` 表；strace（只看 syscall）、readelf/nm（只看文件）、
  // jcmd/Thread.print（只看 Java 侧）三类取证都取不到它。旧版这里写的是 facts.so.base（= mappedBaseHex
  // 0x79ade3a4c000，libjnidemo.so 的装载基址），那是 .so 的 r--p 第一段、里面住的是 ELF 头，
  // 既不是 env 也不是函数表，借来当 JNIEnv 是编地址，故本轮清空（见报告 P1-e 条目 4）。
  var ENV = null;

  var K_JNIDEMO = { name: 'JniDemo', cpCount: 62, classBytes: 1098, major: 61,
    flags: 'ACC_PUBLIC ACC_SUPER', superName: 'java/lang/Object', interfaces: [], fields: [],
    methods: [
      { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 5, maxStack: 1, maxLocals: 1 },
      { name: 'nativeAdd', desc: '(II)I', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE', codeLen: null,
        binding: 'Java_JniDemo_nativeAdd', entryPoint: 'libjnidemo.so+0x' + ADD_OFF.toString(16), bound: '查找式已绑定' },
      { name: 'nativeUpper', desc: '(Ljava/lang/String;)Ljava/lang/String;', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE',
        codeLen: null, binding: 'Java_JniDemo_nativeUpper', entryPoint: null, bound: '未绑（要等 main 的 bci 13 解析 #21）' },
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC, ACC_STATIC', codeLen: 26, maxStack: 3, maxLocals: 2 },
      { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 6, maxStack: 1, maxLocals: 0 }],
    cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'resolved',
           resolvedTo: 'Method* → entry_point = libjnidemo.so+0x' + ADD_OFF.toString(16) },
         { idx: 13, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'unresolved' },
         { idx: 19, kind: 'String', text: 'hello from jni', state: 'unresolved' },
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
  var ARGS = { slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040（长度 0）' };
  function L(slot, name, sig, val) { return { slot: slot, name: name, sig: sig, val: val }; }
  function O(val, sig) { return { val: val, sig: sig }; }
  var A20 = O('20', 'I'), A22 = O('22', 'I');
  // 跨边界期间被冻住的那个 Java 帧：bci 4、两格实参还在原处（JVMS 的"实参归被调方消化"在动画里按调用点保留画法）
  var FROZEN = [fr('JniDemo', 'main', 4, [ARGS], [A20, A22], '#7')];

  // 主线程：Java 口径 / native 口径两种形状都用这一个函数出，避免写漏三件套（V8）
  function thread(w) {
    var o = w || {};
    var nat = o.state === 'NATIVE';
    return { tid: 'main', name: 'main', kind: 'java', state: o.state || 'RUNNABLE',
      stackBase: 0x7239BB400000, stackKb: 1024, jniState: o.jniState || (nat ? 'native' : 'Java'),
      pc: o.pc || { thread: 'main', klass: 'JniDemo', method: 'main', bci: o.bci === undefined ? null : o.bci, kind: 'java' },
      frames: o.frames || FROZEN, nativeFrames: o.nativeFrames || [] };
  }
  function natPc(extra) {
    var p = { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'native',
              sym: ADD_SYM, env: ENV, jclass: 'JniDemo（static native → 类而非实例）', frozen: true, handleTable: [] };
    for (var k in (extra || {})) p[k] = extra[k];
    return p;
  }
  var SO_SEGS = [ JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r-xp'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r--p'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'rw-p') ];
  function n(name) { return JT[name] === undefined ? '?' + name : JT[name]; }

  S.push(
    // ── 312 锚点：最后一帧 Java 口径 ───────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 8, expect: 'int n = nativeAdd', method: 'main', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [thread({ bci: 0, frames: [fr('JniDemo', 'main', 0, [ARGS], [], null)] })].concat(VM_THREADS) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: tlab(JN_TOP), used: used(JN_TOP), gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 939, metaspaceUsedKb: 762, classSpaceUsedKb: 64, currentClass: 'JniDemo', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings.concat(SO_SEGS) },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: '调用阶段开始：#7 已经 resolved 到 entry_point = libjnidemo.so+0x' + ADD_OFF.toString(16) + '，main 停在 bci 0 之前，栈上 0 格、VM 栈只有 main 一帧。',
      why: '锚点仍走 Java 口径（顶栏是 PC/操作数栈/局部表那一套 chip）。下一批帧要把它整套换掉，所以这里先把"换之前长什么样"钉住：一条 Java 帧、0 格栈、nativeFrames 为空。',
      next: '313 帧：0: bipush 20。',
      cite: 'sources.js methods["main:([Ljava/lang/String;)V"]（11 条指令 / maxStack 3 / maxLocals 2）；facts.so.dynsyms 的 nm -D 实测 value'
    },
    // ── 313 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 0, expect: 'bipush' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      threads: { upsert: [thread({ bci: 0, frames: [fr('JniDemo', 'main', 0, [ARGS], [], null)] })] },
      what: '`0: bipush 20`（2 字节指令，下一条在 bci 2）即将执行：栈上还是空的。',
      why: 'bipush 把无符号单字节实参扩展成 int 压栈 —— 局部表此刻只有 slot0=args（LocalVariableTable 实测 args 作用域 0–26），slot1 的 n 要到 bci 8 才进作用域，不能提前画。',
      next: '下一帧 20 已经在栈上，紧接着再压 22。',
      cite: 'sources.js main.instrs bci 0（bipush 20, size 2）；JVMS §6.5 bipush、§2.6.1'
    },
    // ── 314 ────────────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 2, expect: 'bipush' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 2, kind: 'java' },
      threads: { upsert: [thread({ bci: 2, frames: [fr('JniDemo', 'main', 2, [ARGS], [A20], null)] })] },
      what: '`2: bipush 22`：栈上第一格是刚压的 20。两个实参凑齐后 invokestatic 一次吞掉。',
      next: 'bci 4 的 invokestatic #7 —— 全项目唯一一次跨 JNI 边界的动作就在下一帧。',
      cite: 'sources.js main.instrs bci 2（bipush 22, size 2）；JVMS §2.11.1（实参按调用点顺序压栈）'
    },
    // ── 315：invokestatic 派发帧 ───────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 4, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 4, kind: 'java', cpRef: '#7' },
      threads: { upsert: [thread({ bci: 4, frames: [fr('JniDemo', 'main', 4, [ARGS], [A20, A22], '#7')] })] },
      what: '`4: invokestatic #7 // Method nativeAdd:(II)I`：栈上两格 int（20、22），#7 已解析到 Method*，其 entry_point 指向 .so 里 0x' + ADD_OFF.toString(16) + '。',
      why: '解释器到这里必须换路：没有 Code 属性就没有 code_length 可取，也就没有"下一条字节码"。Java 侧的 PC 从这一刻停止变化 —— 顶栏换口径不是画法选择，是事实。',
      next: '下一帧：当前 JavaFrame 被转成 native 帧，解释器交权给 wrapper。',
      cite: 'sources.js main.instrs bci 4 + cp #7 Methodref；JVMS §6.5 invokestatic、§2.11.1',
      evidence: { cmd: 'javap -c -p JniDemo.class', out: [
        '  public static void main(java.lang.String[]);', '    Code:',
        '       0: bipush        20', '       2: bipush        22',
        '       4: invokestatic  #7    // Method nativeAdd:(II)I', '       7: istore_1' ] }
    },
    // ── 316 ★跨过 JNI 边界的那一帧 ─────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'JniDemo', method: 'nativeAdd', note: 'JavaFrame → native 帧（entry_point 交权）' },
      pc: natPc({ sym: 'native wrapper → ' + ADD_SYM, args: '（还没摆）', ret: '—' }),
      arc: { from: 'libjvm.so', to: 'libjnidemo.so', label: 'call Java_JniDemo_nativeAdd' },
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'Java', pc: natPc({ sym: 'native wrapper → ' + ADD_SYM, args: '（还没摆）', ret: '—' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd (wrapper)', lib: 'libjvm.so', off: 0x006a10a0 }] })] },
      what: '★ 跨过 JNI 边界（本动画第 316 帧，全项目唯一一次）：解释器交权，VM 栈定格在 main/bci 4（两格实参留在原处），本地方法栈第一次出现帧。Java 侧 PC 从此不再变化。',
      why: '三件套同时到位才算跨过去：state=NATIVE、pc.kind=native、nativeFrames≥1，而 frames 保持冻结（V8 专查这套）。注意 jniState 这一帧还是 Java —— 状态位翻转发生在 321 帧，中间这几帧是 wrapper 在准备参数，此时线程仍在安全点体系内。',
      next: 'wrapper 要干的第一件事：把 Java 栈帧里的实参搬到 C 的寄存器约定上。',
      cite: 'JVMS §6.5 invokestatic（无 Code 时如何继续属实现层）；abstractAssembler.cpp 的 native entry / methodHandles 的 native wrapper（inferred）'
    },
    // ── 317 wrapper 的账 ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'nativeInterface.cpp', note: 'native wrapper：翻译调用约定 + 备 JNIEnv + 存返回槽' },
      pc: natPc({ sym: 'native wrapper → ' + ADD_SYM, args: '（正在摆）', ret: '—' }),
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'Java', pc: natPc({ sym: 'native wrapper → ' + ADD_SYM, args: '（正在摆）', ret: '—' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd (wrapper)', lib: 'libjvm.so', off: 0x006a10a0 }] })] },
      what: 'wrapper 的四笔账：① 建 C 栈帧并按调用者保存规则压寄存器；② 把 Java 帧里的实参按签名搬到 in/out 区；③ 造一个 JNIEnv（内含本线程的 JNIHandleBlock）；④ 在 Java 帧里留一个返回槽，等 eax/rax 回来填。',
      why: '这一切都发生在 libjvm 的 `native_entry` 里，而不是 .so 里 —— .so 看到的只是一个"符合 C ABI 的普通函数"。这也解释了为什么返回值能回到 Java 操作数栈：wrapper 负责把它写进留好的槽。libjvm 侧偏移未烘进 facts（示意值）。',
      next: '先看参数摆成什么样：SysV AMD64 的四个整数槽位。',
      cite: 'abstractAssembler.cpp 的 AbstractAssembler::make_native_method_entrypoint / nativeInterface.cpp 的 NativeFunction（inferred，未取 libjvm 符号表）'
    },
    // ── 318 ★ABI 摆参数 ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeAdd', note: 'SysV AMD64：rdi rsi rdx rcx' },
      pc: natPc({ args: 'rdi=env rsi=jclass rdx=20(a) rcx=22(b)', ret: '—' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'Java',
        pc: natPc({ args: 'rdi=env rsi=jclass rdx=20(a) rcx=22(b)', ret: '—' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd (wrapper)', lib: 'libjvm.so', off: 0x006a10a0 }] })] },
      what: '★ 参数摆位：`env`→**rdi**、`jclass`→**rsi**、`a`→**edx**、`b`→**ecx**，正好是 SysV AMD64 前四个整数参数槽（rdi/rsi/rdx/rcx/r8/r9）。顶栏从这一帧起整套换成寄存器组。',
      why: '关键点是"Java 的两个 int 参数挪到了第 3、4 个槽位"：C 侧签名前面还有两个隐式参数（JNIEnv* 与 jclass），这就是"跨过边界后记账方式换一套"最直白的证据 —— 参数不再住在栈帧的局部槽里，而是住在寄存器里。第 5 个起要走栈，float 走 xmm。',
      next: 'env 到底是个什么东西？—— 一个指针的指针。',
      cite: 'x86-64 psABI（System V AMD64 ABI）第 3 章调用约定：整数参数依次走 rdi/rsi/rdx/rcx/r8/r9；jni.h 的 JNIEnv_ 定义；facts.jniTable.entrySizeBytes=' + (F.jniTable ? F.jniTable.entrySizeBytes : 8),
      evidence: { cmd: 'cat jni/jnidemo.c', out: ['JNIEXPORT jint JNICALL Java_JniDemo_nativeAdd(JNIEnv *env, jclass c, jint a, jint b) {'] }
    },
    // ── 319 env 是什么 ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeAdd', note: 'JNIEnv_ → const JNINativeInterface_ **' },
      pc: natPc({ args: 'rdi=env（JNIEnv*）', ret: '—' }),
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'Java',
        pc: natPc({ args: 'rdi=env（JNIEnv*）', ret: '—' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd (wrapper)', lib: 'libjvm.so', off: 0x006a10a0 }] })] },
      what: '`JNIEnv *env` 是**指向指针的指针**：`*env` 才是那张函数表 —— 实测 234 项 × 每项 8 字节 = 1872 字节（extract-jni.mjs 从 jni.h 的 `struct JNINativeInterface_` 数出来的）。写 `(*env)->GetStringUTFChars(...)` 那两个星号就是这两层。顶栏的「JNIEnv」这一格本帧是 `—`，不是漏填。',
      why: '为什么要多一层间接：C 侧要用 `env->Foo(...)` 的调用形式就必须是"结构体指针 → 函数指针表"，而 C++ 侧的 jni.h 用内联的 `JNIEnv_` 成员函数把这两层吃掉，所以同一段代码在 .c 与 .cpp 里写法不同。env 本身是**每线程一个**，跨线程复用是未定义行为。至于它的**数值**：全项目 0 帧填过，因为 facts 里没有任何实测出处 —— 它是 wrapper 在本线程那个 C 帧里造的指针，指向 libjvm 里的 static 表；strace 只看 syscall、readelf/nm 只看文件、jcmd 只看 Java 侧，三类取证都够不到它（旧版这里借的是 `.so` 装载基址，那一段里住的是 ELF 头，属编地址，已删）。能钉死的只有"表有几格、每格几字节、第几格叫什么"这一整层，它来自 jni.h 本身。',
      next: 'rsi 的 jclass 又是哪个对象？',
      cite: 'facts.jniTable（list 234 项 / entrySizeBytes=8 / tableBytes=1872 / structLines=[214,773]，jni.h sha256 已烘进 facts）',
      evidence: { cmd: "node -e 'p facts.jniTable'（原始命令：extract-jni.mjs 数 jni.h 的 struct JNINativeInterface_）", out: [
        'header: ' + ((F.jniTable && F.jniTable.header && F.jniTable.header.path) || 'jni.h') + '，sha256 前 16 位 ' + String((F.jniTable && F.jniTable.header && F.jniTable.header.sha256) || '').slice(0, 16),
        'structLines = ' + JSON.stringify((F.jniTable && F.jniTable.structLines) || []) + '（表定义体的首末行）',
        'total=' + (F.jniTable ? F.jniTable.total : 234) + ' × entrySizeBytes=' + (F.jniTable ? F.jniTable.entrySizeBytes : 8) + ' → tableBytes=' + (F.jniTable ? F.jniTable.tableBytes : 1872) ] }
    },
    // ── 320 jclass ─────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'native', cls: 'JniDemo', method: 'nativeAdd', note: 'static native → 第二参数是 jclass' },
      pc: natPc({ args: 'rsi=jclass Class<JniDemo>@0x1000', ret: '—', jclass: 'Class<JniDemo>（不是 this）' }),
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'Java',
        pc: natPc({ args: 'rsi=jclass Class<JniDemo>@0x1000', ret: '—', jclass: 'Class<JniDemo>（不是 this）' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd (wrapper)', lib: 'libjvm.so', off: 0x006a10a0 }] })] },
      what: '第二个隐式参数：`static native` 拿到的是 **jclass**（JniDemo 的 Class 对象镜像）；如果 nativeAdd 是实例方法，同一个槽位放的就是 **this**（ jobject）。Java 侧的"有没有 this"被翻译成了 C 侧"第二个参数是类还是对象"。',
      why: '为什么 Java 的静态性要带到边界这边来：C 函数没有"我是哪个对象的方法"这个概念，只能靠参数传。nativeUpper 也是 static，所以那一阶段的 rsi 同样是 jclass。',
      next: '参数齐了，接下来这一步才是真正危险的：线程状态位。',
      cite: 'JNI 规范 §4（JNIEnv 与 jclass/jobject 第一/二参数约定）；JVMS §2.6.1（实例方法的 slot0=this）'
    },
    // ── 321 ★脱离安全点 ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeAdd', note: '_thread_in_Java → _thread_in_native' },
      pc: natPc({ args: 'rdi=env rsi=jclass rdx=20 rcx=22', ret: '—' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'native',
        pc: natPc({ args: 'rdi=env rsi=jclass rdx=20 rcx=22', ret: '—' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd', lib: 'libjnidemo.so', off: ADD_OFF }] })] },
      what: '★ 状态机翻到 **_thread_in_native**（顶栏「状态」chip 跟着变）：这一瞬间起，本线程不再被算进安全点的等待名单。',
      why: '两个理由叠在一起：(a) GC 不该等一段不跑字节码的 C 代码；(b) 解释器插的 safepoint polling（回边/调用点上的那个 test）在 native 代码里根本没有位置。代价是"native 期间不许碰 oop 字段"—— 只能走 JNI 句柄表，这条约束在 s4-env 里兑现。',
      next: 'VM 侧看到的是什么？_thread_in_native 线程怎么处理。',
      cite: 'thread.hpp 的 JavaThreadState 与 _thread_in_native；safepointSynchronize.cpp 的 begin()（inferred）；design §五 S4-C',
      evidence: { cmd: 'grep -n "_thread_in_native" thread.hpp', out: [
        'ThreadState 枚举里 _thread_in_native 与 _thread_in_native_trans 相邻，转状态时先 set 再查安全点' ] }
    },
    // ── 322 安全点视角的对照 ───────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepointSynchronize.cpp', note: 'begin()：_thread_in_native 的线程被直接放行' },
      pc: { thread: 'vm', klass: null, method: 'SafepointSynchronize::begin', bci: null, kind: 'vm',
            sym: 'SafepointSynchronize::begin@libjvm.so' },
      currentThread: 'vm',
      threads: { upsert: [{ tid: 'vm', state: 'RUNNABLE',
        pc: { thread: 'vm', klass: null, method: 'SafepointSynchronize::begin', bci: null, kind: 'vm',
              sym: 'SafepointSynchronize::begin@libjvm.so' } }] },
      what: '同一时刻的另一侧：若 VM Thread 正在 `SafepointSynchronize::begin()` 轮询报到，main 因为已是 _thread_in_native 而被归到"native 中"那一类 —— 不必停下，GC 可以继续跑。',
      why: '这不是"逃过一劫"，是精确 GC 的前提：栈上迭代（OopMap）只在 Java 帧上有意义，native 帧里的引用一律走句柄表，所以轮询器根本不看 main 的 VM 栈。对照 S3 的 4 帧安全点：那次 main 在 Java 里，只能乖乖 _at_safepoint。',
      next: '镜头回到 .so 内部：第一条机器指令。',
      cite: 'safepointSynchronize.cpp 的 begin()/安全点轮询与线程状态分类（inferred）；OopMap 是 HotSpot 的实现概念（JVMS 无对应章节）',
      // 不给 evidence：-XX:+PrintSafepointStatistics 在 JDK 17 已被移除（facts.flags 的整张转储里 grep 零命中），
      // 复算只能走 -Xlog:safepoint；而本项目没有采过带 safepoint 日志的 Multi/JniDemo 运行，所以这一帧只记机制。
    },
    // ── 323 跳进 .so ──────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeAdd', note: 'call → libjnidemo.so+0x1159' },
      pc: natPc({ sym: ADD_SYM + '（prologue）', args: 'rdi=env rsi=jclass rdx=20 rcx=22', ret: '—' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'native', pc: natPc({ sym: ADD_SYM + '（prologue）' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd', lib: 'libjnidemo.so', off: ADD_OFF }] })] },
      maps: { highlight: 'libjnidemo.so' },
      what: '指令指针真的进了 .so：`libjnidemo.so+0x' + ADD_OFF.toString(16) + '`（r-xp 那一页里的 .text，函数体实测 47 字节）。C 侧从一个标准序言开始（endbr64 / push rbp / mov rbp,rsp —— Ubuntu gcc 默认 -fcf-protection + -O0 的形状）。',
      why: 'Tab3 的"本地方法栈"这一栏从此有内容，而"VM 栈"那一栏停在 main/bci 4 不动（帧上标 frozen）。两侧同时存在、只有一侧在走 —— 这是本阶段最想让人看见的一张图。序言的具体指令本机没跑 objdump，属推演；能钉死的是 value=0x1159 与 size=47 这两个实测数。',
      next: '第一行 C 代码：g_calls++，写的是 rw-p 那一页里的 .bss。',
      cite: 'facts.so.dynsyms（readelf -sW --dyn-syms 实测 value=0x' + ADD_OFF.toString(16) + ' size=47）+ facts.so.sections（.text addr=0x1060 size=724）；指令形状属推演（inferred，未跑 objdump）',
      evidence: { cmd: 'readelf -sW --dyn-syms libjnidemo.so | grep nativeAdd', out: [
        SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.raw : '7: 0000000000001159  47 FUNC GLOBAL DEFAULT 14 Java_JniDemo_nativeAdd' ] }
    },
    // ── 324 g_calls++ ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 17, expect: 'g_calls++;' },
      pc: natPc({ sym: ADD_SYM + '（47B 函数体内）', ret: '—' }),
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'native', pc: natPc({ sym: ADD_SYM + '（47B 函数体内）' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd', lib: 'libjnidemo.so', off: ADD_OFF }] })] },
      maps: { highlight: 'libjnidemo.so' },
      what: '`g_calls++;`：一个 `.bss` 里的全局被 +1 —— 它不住在文件里（NOBITS，实测 .bss 24B），运行时才在 rw-p 那一页被清零分配。',
      why: '这一段是"JVM 完全管不着"的世界：没有句柄、没有卡表、没有写屏障，改一个全局变量就是普通 mov 加加。也正因为如此，任何 Java 对象引用都不能这样直接存在 C 的全局里 —— 想跨调用保存引用得用 NewGlobalRef（表第 ' + n('NewGlobalRef') + ' 项）。',
      next: '第二行才是函数存在的理由：return a + b。',
      cite: 'facts.so.sections（.bss NOBITS addr=0x4010 size=24 —— g_vm+g_calls 都无初值所以落这里；.data PROGBITS addr=0x4008 size=8 不装源文件变量）+ jnidemo.c:5（sources.js 实测行）',
      evidence: { cmd: 'size libjnidemo.so（text/data/bss 三栏；逐节版：size -A）', out: [
        'text   ' + (SO.textBytes || 1966), 'data   ' + (SO.dataBytes || 536), 'bss    ' + (SO.bssBytes || 24) ] }
    },
    // ── 325 return a + b ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'os', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jnidemo.c', file: 'jnidemo.c', line: 18, expect: 'return a + b;' },
      pc: natPc({ sym: ADD_SYM + '（return 之前）', args: 'rdx=20 rcx=22 → edx=42', ret: 'eax=42' }),
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'native',
        pc: natPc({ sym: ADD_SYM + '（return 之前）', args: 'rdx=20 rcx=22 → edx=42', ret: 'eax=42' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd', lib: 'libjnidemo.so', off: ADD_OFF }] })] },
      what: '`return a + b;`：`add %ecx, %edx` 之类的一条加法，结果按 ABI 规则放进 **eax** —— 42。',
      why: '注意整条链上没有任何一处"回到 Java 的账本"：值就躺在寄存器里，Java 帧上的返回槽还空着。等 wrapper 把 eax 零扩展后写回那个槽，操作数栈才会多出一格 —— 那是 327 帧的事。',
      next: '收尾三条：leave / ret，以及把状态位翻回 _thread_in_Java。',
      cite: 'x86-64 SysV ABI（整数返回值在 rax；jint 用低 32 位）+ jnidemo.c:16–19（sources.js）',
      evidence: { cmd: 'cat jni/jnidemo.c', out: [
        'JNIEXPORT jint JNICALL Java_JniDemo_nativeAdd(JNIEnv *env, jclass c, jint a, jint b) {',
        '    g_calls++;', '    return a + b;', '}' ] }
    },
    // ── 326 返回值出 .so ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'jnidemo.c', method: 'Java_JniDemo_nativeAdd', note: 'ret → wrapper 把 eax 写回 Java 帧的返回槽' },
      pc: natPc({ sym: 'ret ← ' + ADD_SYM, args: '—', ret: 'eax=42（jint 走 32 位）' }),
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'NATIVE', jniState: 'native',
        pc: natPc({ sym: 'ret ← ' + ADD_SYM, args: '—', ret: 'eax=42（jint 走 32 位）' }),
        nativeFrames: [{ sym: 'Java_JniDemo_nativeAdd (return)', lib: 'libjnidemo.so', off: ADD_OFF }] })] },
      maps: { highlight: 'libjnidemo.so' },
      what: '函数返回到 wrapper：wrapper 按方法签名把 eax 零扩展成 Java 的 int 格子，写进 main 帧的返回槽；本地方法栈的 .so 帧弹掉。',
      why: 'jint 是 32 位 → 只用 rax 的低 32 位（eax）；jobject/jstring 是 64 位句柄 → 用整个 rax。这个差别 s4-env 的 NewStringUTF 会给出对照，也是"标量进出"与"引用进出"在机器层唯一的区别。',
      next: '状态位翻回 _thread_in_Java —— 如果 VM 正在请求安全点，就在这一步被拦下。',
      cite: 'x86-64 SysV ABI 返回值规则；abstractAssembler.cpp 的 native return 路径（inferred）；facts.so.dynsyms 的 size=47B 函数体'
    },
    // ── 327 回到 Java：istore_1 之前 ──────────────────────────────────────
    {
      scene: 'jni', phase: 's4-call', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', method: 'main', bci: 7, expect: 'istore_1' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 7, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [thread({ state: 'RUNNABLE', jniState: 'Java',
        pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 7, kind: 'java' },
        frames: [fr('JniDemo', 'main', 7, [ARGS], [O('42', 'I')], null)], nativeFrames: [] })] },
      what: '口径切回 Java：VM 栈解冻（回到 1 帧）、nativeFrames 清空，操作数栈从两格实参变成一格返回值 42 —— 即将执行 `7: istore_1`。',
      why: '状态位是在 wrapper 的收尾处翻回 _thread_in_Java 的；如果那一刻有安全点请求在等，线程会停在 check_safepoints 报到（这个分支在 s4-return 的 345 帧展开）。局部槽位号是 1 不是 2：main 的 max_locals=2，slot0=args、slot1=n（LocalVariableTable 实测 n 的作用域从 bci 8 才开始）。',
      next: '阶段 s4-env：nativeUpper 走完整链路 —— 函数表、UTF-8 缓冲、局部引用表。',
      cite: 'sources.js main.instrs bci 7（istore_1, size 1）+ locals（args slot0 0–26 / n slot1 8–26）；JVMS §6.5 istore、§2.6.1'
    }
  );
})();
