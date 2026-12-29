// 阶段 s4-bind（14 帧 / 步 298–311）：nativeAdd 是 ACC_NATIVE —— 方法表里没有 Code 属性（299 帧专门画空框）；
// 名称查找先尝试短名，再尝试长名。此处只预览，执行与绑定留到 BCI 4 和 13。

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

  // ── 堆：与 s4-load 同一把尺子（TLAB 从 base+0x1100 起，本阶段不分配） ──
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

  // ── .so 的导出符号（nm -D 实测：value 是段内偏移，size 是函数体字节数） ──
  var SYM = {};
  (SO.dynsyms || []).forEach(function (d) { if (d.name) SYM[d.name] = d; });
  function hex(n) { return '0x' + n.toString(16); }
  function entryOf(name) { return hex(SYM[name] ? SYM[name].value : (name === 'Java_JniDemo_nativeAdd' ? 0x1159 : 0x1188)); }

  // ── 方法区：JniDemo 的方法表（flags/描述符/有没有 Code 全部实测自 sources.js） ──
  var ADD = { name: 'nativeAdd', desc: '(II)I', flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE', codeLen: null,
              attributes: ['descriptor', 'flags'], binding: 'Java_JniDemo_nativeAdd' };
  var UPPER = { name: 'nativeUpper', desc: '(Ljava/lang/String;)Ljava/lang/String;',
                flags: 'ACC_PRIVATE, ACC_STATIC, ACC_NATIVE', codeLen: null,
                attributes: ['descriptor', 'flags'], binding: 'Java_JniDemo_nativeUpper' };
  var MAIN_M = { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC, ACC_STATIC', codeLen: 26,
                 maxStack: 3, maxLocals: 2, attributes: ['Code(26B)', 'LineNumberTable', 'LocalVariableTable'] };
  var K_JNIDEMO = { name: 'JniDemo', cpCount: 62, classBytes: 1098, major: 61,
    flags: 'ACC_PUBLIC ACC_SUPER (0x0021)', superName: 'java/lang/Object', interfaces: [], fields: [],
    methods: [
      { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 5, maxStack: 1, maxLocals: 1, attributes: ['Code(5B)', 'LineNumberTable', 'LocalVariableTable'] },
      ADD, UPPER, MAIN_M,
      { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 6, maxStack: 1, maxLocals: 0, attributes: ['Code(6B)', 'LineNumberTable'] }],
    cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'unresolved' },
         { idx: 13, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'unresolved' },
         { idx: 19, kind: 'String', text: 'hello from jni', state: 'unresolved' },
         { idx: 21, kind: 'Methodref', text: 'JniDemo.nativeUpper:(Ljava/lang/String;)Ljava/lang/String;', state: 'unresolved' },
         { idx: 25, kind: 'InvokeDynamic', text: '#0:makeConcatWithConstants:(Ljava/lang/String;I)Ljava/lang/String;', state: 'unresolved' },
         { idx: 29, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'unresolved' },
         { idx: 35, kind: 'String', text: 'jnidemo', state: 'resolved' },
         { idx: 37, kind: 'Methodref', text: 'java/lang/System.loadLibrary:(Ljava/lang/String;)V', state: 'resolved' },
         { idx: 54, kind: 'String', text: '\\u0001 / \\u0001', state: 'unresolved' }] };
  var K_LOADER = { name: 'java/lang/ClassLoader', cpCount: 400, flags: 'ACC_ABSTRACT', methods: [
    { name: 'loadLibrary0', desc: '(Ljava/lang/Class;Ljava/lang/String;)V', flags: 'package-private' }] };
  var CLASSES = R.classes.concat([K_JNIDEMO, K_LOADER]);
  // mt.classes 的 methods 是整数组重写（merge.js 只对 cp 按 idx 合并），所以要 patch 也必须整张给。
  function allMeths(patch) {
    var out = [], i, k, m;
    for (i = 0; i < K_JNIDEMO.methods.length; i++) {
      m = K_JNIDEMO.methods[i];
      if (patch && patch[m.name]) {
        m = (function () { var c = {}; for (k in m) c[k] = m[k]; for (k in patch[m.name]) c[k] = patch[m.name][k]; return c; })();
      }
      out.push(m);
    }
    return out;
  }

  // ── 线程 ──
  function fr(klass, method, bci, locals, operands, cpRef) {
    return { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
             cpRef: cpRef || null, returnBci: null, monitored: false };
  }
  var ARGS = { slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040（长度 0）' };
  function mainT(bci, frames, w) {
    var o = w || {};
    return { tid: 'main', name: 'main', kind: 'java', state: o.state || 'RUNNABLE',
      stackBase: 0x7239BB400000, stackKb: 1024, jniState: o.jniState || 'Java',
      pc: o.pc || { thread: 'main', klass: 'JniDemo', method: 'main', bci: bci, kind: 'java' },
      frames: frames, nativeFrames: o.nativeFrames || [] };
  }
  var SO_SEGS = [ JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r-xp'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'r--p'),
                  JVM.seg('libjnidemo.so', 'libjnidemo.so', 'rw-p') ];
  function n(name) { return JT[name] === undefined ? '?' + name : JT[name]; }

  S.push(
    // ── 298 锚点 ───────────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 8, expect: 'int n = nativeAdd' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [mainT(0, [fr('JniDemo', 'main', 0, [ARGS], [], null)])].concat(VM_THREADS) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: tlab(JN_TOP), used: used(JN_TOP), gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 939, metaspaceUsedKb: 762, classSpaceUsedKb: 64, currentClass: 'JniDemo', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings.concat(SO_SEGS) },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: '捆绑阶段开始：`<clinit>` 已 return、main 停在 bci 0 之前（栈空、局部表只有 args），libjnidemo.so 的三段映射已在地址空间里 —— 但两个 native 方法的 entry_point 还是空的。',
      why: '锚点全量：堆上是 BASE_OBJS + "jnidemo" 那一对（24+24B），段表是 SEGS.ready 再加 .so 三段（off/perm 全部来自 facts.proc.maps 实测行），线程整张端上。本阶段讲的就是"方法表里的 native 标志怎么变成一个能跳的地址"。',
      next: '先看 nativeAdd 在方法表里长什么样。',
      cite: 'javap -v -p JniDemo.class（methods 5 项 / fields 0 / CP 61 项）；facts.so.dynsyms（nm -D 实测符号表）'
    },
    // ── 299 ★空 Code 属性帧 ────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'java', cpRef: '#7' },
      mt: { currentClass: 'JniDemo', classes: [{ name: 'JniDemo', methods: allMeths() }] },
      what: '★ `nativeAdd` 的方法表项：name_index/descriptor_index/(II)I/flags=0x010a（ACC_PRIVATE|ACC_STATIC|ACC_NATIVE）——**attribute_count 里没有 Code**。左列右列同时高亮：字节码那一列是一个空框「ACC_NATIVE：方法表里没有 Code 属性」。',
      why: 'JVMS §4.7.3 的原话是"除非方法是 abstract 或 native，否则它的 Code 属性必须存在"。所以解释器走到这里取不到 code_length、max_stack、max_locals —— 连"该分配多大的栈帧"都无法从 class 文件算出，只能换一套记账方式。这就是本场景的分水岭。',
      next: '把它和 main 的属性表并排看一眼。',
      cite: 'javap -v -p JniDemo.class methods[1]：descriptor (II)I、flags (0x010a) ACC_PRIVATE, ACC_STATIC, ACC_NATIVE；JVMS §4.6、§4.7.3',
      evidence: { cmd: 'javap -v -p JniDemo.class', out: [
        '  private static native int nativeAdd(int, int);', '    descriptor: (II)I',
        '    flags: (0x010a) ACC_PRIVATE, ACC_STATIC, ACC_NATIVE',
        '    该方法只输出 descriptor 与 flags 两行 —— javap 无 Code 可印' ] }
    },
    // ── 300 属性表对照 ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'java', cpRef: '#7' },
      mt: { classes: [{ name: 'JniDemo', methods: allMeths() }] },
      what: '同一个 class 文件里的三种方法并排：`main` 带 Code(26B)+LineNumberTable+LocalVariableTable；`nativeAdd`/`nativeUpper` 只有 descriptor+flags；`<clinit>` 带 Code(6B)、`<init>` 带 Code(5B)。类里 5 个方法、fields_count=0。',
      why: '为什么校验器不管 native 方法：JVMS §4.9.2 的操作数栈类型检查是**对 Code 属性**做的，没有 Code 就没有可校验的东西 —— 类型安全在这里交给"你自己写的 C 要保证别乱来"（这也是 JNI 检查模式存在的原因）。',
      next: '再看第二个 native：形状完全一样。',
      cite: 'sources.js JniDemo.methods 全部 5 项（native 两项 codeLength 0 / instrs 空）；JVMS §4.9.2、§4.6',
      evidence: { cmd: 'javap -v -p JniDemo.class | grep -E "flags|descriptor"', out: [
        '  private static native int nativeAdd(int, int);      → flags 0x010a，无 Code',
        '  private static native java.lang.String nativeUpper(java.lang.String); → flags 0x010a，无 Code',
        '  public static void main(java.lang.String[]);        → flags 0x0009，Code length 26' ] }
    },
    // ── 301 第二个 native ──────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 5, expect: 'private static native String', method: 'nativeUpper' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeUpper', bci: null, kind: 'java', cpRef: '#21' },
      mt: { classes: [{ name: 'JniDemo', methods: allMeths() }] },
      what: '`nativeUpper`：描述符 `(Ljava/lang/String;)Ljava/lang/String;`、同样 0x010a、同样没有 Code —— 但它的参数与返回值都是**引用**，捆绑时短名就够用（没有重载），跨边界时却要经过局部引用表。',
      why: '两个 native 方法被刻意设计成对照组：一个纯标量（讲 ABI 与 eax）、一个带对象（讲 JNIEnv 函数表与句柄）。同一个类里的两个方法，跨过边界后要学的记账方式是两套。',
      next: '链接（解析）#7：注册式还是查找式？',
      cite: 'sources.js JniDemo.methods["nativeUpper:(Ljava/lang/String;)Ljava/lang/String;"]（native true / codeLength 0 / instrs []）；JVMS §4.7.3'
    },
    // ── 302 解析时机 ───────────────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', line: 8, method: 'main', bci: 0, expect: 'bipush' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'unresolved' }] }] },
      what: '预览惰性路径。main 尚未执行，#7 和 #21 都未解析。BCI 4 与 13 的两条 invokestatic 将分别触发首次调用。',
      why: '规范允许提前解析。此例将解析安排在首次使用处，以便分别观察符号引用解析与本地实现绑定。',
      next: '先区分方法解析和函数查找。',
      cite: 'JVMS §5.4.3.3 方法解析、§5.6 本地方法绑定',
      evidence: { cmd: 'javap -v -p JniDemo.class', out: ['   #7 = Methodref          #8.#9      // JniDemo.nativeAdd:(II)I'] }
    },
    // ── 303 HotSpot 的捆绑路径 ─────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'nativeLookup.cpp', note: 'Method 与 native function' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      what: '方法解析把 Methodref 对应到 Java 方法。对 native 方法，还要为这个方法找到本地实现。',
      why: '常量池解析结果指向方法。本地入口属于方法的实现信息，不能把动态库地址当成常量池项。',
      next: '看 JVM 如何构造候选符号名。',
      cite: 'JVMS §5.4.3.3、§5.6 · OpenJDK 17 method.cpp、nativeLookup.cpp'
    },
    // ── 304 名字改编 ① ─────────────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      what: '短名由 Java_、转义后的类内部名、下划线和转义后的方法名组成。本例为 Java_JniDemo_nativeAdd。',
      why: '包名分隔符在类内部名中写作斜线。本例 JniDemo 位于未命名包。',
      next: '对照 JNI 的转义表。',
      cite: 'JNI Design · Resolving Native Method Names · OpenJDK 17 nativeLookup.cpp NativeLookup::lookup_style',
      evidence: { cmd: 'nm -D --defined-only libjnidemo.so | grep Java_', out: ['Java_JniDemo_nativeAdd', 'Java_JniDemo_nativeUpper'] }
    },
    // ── 305 名字改编 ②：转义表 ─────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      what: '内部名中的 / 转为 _，下划线转为 _1，分号转为 _2，左方括号转为 _3。其他需转义的 UTF-16 码元写成 _0 加四位十六进制。',
      why: '例如 java/lang/String 转为 java_lang_String，原名中的下划线使用独立编码。',
      next: '将参数描述符追加到短名后面。',
      cite: 'JNI Design · Resolving Native Method Names · OpenJDK 17 nativeLookup.cpp NativeLookup::lookup_style'
    },
    // ── 306 名字改编 ③：重载与长名 ─────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 5, expect: 'private static native String', method: 'nativeUpper', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      what: '短名未命中才尝试长名，即使没有重载也适用。nativeUpper 的长名是 Java_JniDemo_nativeUpper__Ljava_lang_String_2。',
      why: '双下划线后只编码参数描述符，不含括号与返回类型。重载的 native 方法通常只导出各自的长名。',
      next: '再看显式注册本地实现的途径。',
      cite: 'JNI Design · Resolving Native Method Names · OpenJDK 17 nativeLookup.cpp NativeLookup::lookup_style'
    },
    // ── 307 注册式对照 ─────────────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jni.cpp', note: 'RegisterNatives(env, jclass, JNINativeMethod[], n)' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      what: '也可以通过 RegisterNatives 指定方法名、描述符和函数指针。这个库没有注册，仍走符号查找路径。',
      why: 'JNI_OnLoad 是常见注册位置。只要调用上下文和参数有效，也可以在其他位置注册。',
      next: '在动态符号表中核对候选短名。',
      cite: 'JNI Functions · RegisterNatives · jnidemo.c',
      evidence: { cmd: 'sed -n "7,10p" jni/jnidemo.c', out: [
        'JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *reserved) {',
        '    g_vm = vm;',
        '    return JNI_VERSION_1_8;',
        '}' ] }
    },
    // ── 308 dlsym 实测 ─────────────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'dlsym(handle, "Java_JniDemo_nativeAdd")' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      currentThread: 'main',
      maps: { highlight: 'libjnidemo.so' },
      what: '动态符号表含两个业务函数的短名。首次执行各自的调用时，HotSpot 可通过库句柄查到对应的函数。',
      why: 'readelf 证明符号存在，无法确定查找时刻或实际进程地址。',
      next: '查看函数相对动态库的偏移。',
      cite: 'JNI Design · Resolving Native Method Names · OpenJDK 17 nativeLookup.cpp NativeLookup::lookup_style · facts.so.dynsyms',
      evidence: { cmd: 'readelf -sW --dyn-syms libjnidemo.so | grep Java_', out: [
        SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.raw : '6/7: FUNC GLOBAL DEFAULT 14 Java_JniDemo_nativeAdd',
        SYM.Java_JniDemo_nativeUpper ? SYM.Java_JniDemo_nativeUpper.raw : '6: FUNC GLOBAL DEFAULT 14 Java_JniDemo_nativeUpper' ] }
    },
    // ── 309 entry_point 落位 + 失败路径 ────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      mt: { currentClass: 'JniDemo' },
      what: '预览 nativeAdd 的候选实现 Java_JniDemo_nativeAdd。方法表尚未绑定该地址。',
      why: '动态库中的符号值是相对偏移。加载基址由本次进程决定。',
      next: '对照常量池和方法表分别要保存的内容。',
      cite: 'facts.so.dynsyms · nativeLookup.cpp'
    },
    // ── 310 常量池转 resolved ──────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 8, expect: 'int n = nativeAdd', method: 'main', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      threads: { upsert: [mainT(0, [fr('JniDemo', 'main', 0, [ARGS], [], '#7')])] },
      mt: { currentClass: 'JniDemo' },
      what: '预览完成后的两项结果。#7 将解析到 nativeAdd 方法，该方法再绑定本地函数。此时还未执行调用，两个状态保持原值。',
      why: '后续调用可以复用已解析的方法和绑定的函数。',
      next: '回到 main 入口。',
      cite: 'JVMS §5.4.3.3、§5.6'
    },
    // ── 311 交给下一阶段 ───────────────────────────────────────────────────
    {
      mode: '绑定预览',
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 8, expect: 'int n = nativeAdd', method: 'main', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      threads: { upsert: [mainT(0, [fr('JniDemo', 'main', 0, [ARGS], [], null)])] },
      what: '回到 main 的 BCI 0，操作数栈为空。两项 Methodref 仍未解析，两个本地实现都未绑定。',
      why: '前面的预览没有推进 Java 执行位置。',
      next: '压入 20 和 22，准备调用 nativeAdd。',
      cite: 'sources.js methods["main:([Ljava/lang/String;)V"]（11 条指令 / code_length 26 / maxStack 3 / maxLocals 2）；JVMS §6.5 bipush'
    }
  );
})();
