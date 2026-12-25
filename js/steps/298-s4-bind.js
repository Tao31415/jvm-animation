// 阶段 s4-bind（14 帧 / 步 298–311）：nativeAdd 是 ACC_NATIVE —— 方法表里没有 Code 属性（299 帧专门画空框）；
// 链接时 dlsym("Java_JniDemo_nativeAdd")：名字改编逐字符拆开（Java_ + FQCN 的 .→_ + _ + 方法名，重载才加 __+mangled sig）；
// Method* 的 entry_point 指向 .so 内偏移（facts.so.dynsyms 的 nm -D 实测 value/size）。骨架 5 帧全部保留并重写。
// 规则 F1：本阶段不执行新指令（除了锚点里的 main bci 0），栈与堆一律停在 <clinit> 收工后的形状。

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
    { name: 'loadLibrary0', desc: '(Ljava/lang/Class;Ljava/lang/String;)Z', flags: 'ACC_PRIVATE ACC_NATIVE', codeLen: null }] };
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
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'jvms', focus: 'jvm',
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
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'JniDemo', line: 8, method: 'main', bci: 0, expect: 'bipush' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java', cpRef: '#7' },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'unresolved' }] }] },
      what: '解析时机：#7 现在仍是 **unresolved**。JVMS 允许"符号引用→直接引用"发生在链接期的任何时刻，HotSpot 选的是**首次执行到那条 invoke 指令时**才解析（惰性解析）—— 所以本阶段是推近镜头讲链接，pc 一直停在 main 的 bci 0 之前。',
      why: '这一帧特意把 #7 画成未解析，是为了和 310 帧的 resolved 对上：类加载阶段只做"载入+校验+准备"，解析被推迟到使用点，所以 `invokestatic` 的第一次执行才触发 dlsym —— 这也解释了"为什么第一次调用明显比后面慢"。',
      next: '解析一个 native 方法 = 找一个函数地址。先按规则把名字改编出来。',
      cite: 'JVMS §5.4（解析）、§5.4.3.3（方法解析）、§5.5 初始化顺序；sources.js JniDemo.cp #7 Methodref 与 main.instrs 的 `0: bipush 20`（本帧停在它之前）',
      evidence: { cmd: 'javap -v -p JniDemo.class', out: ['   #7 = Methodref          #8.#9      // JniDemo.nativeAdd:(II)I'] }
    },
    // ── 303 HotSpot 的捆绑路径 ─────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'nativeInterface.cpp', note: 'Method* 的 entry_point / NativeFunction' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'native',
            sym: 'Method::native_function()/NativeFunction::load_symbol@libjvm.so', frozen: true },
      what: 'HotSpot 侧的解析产物是 `Method*`，它有一个 **entry_point** 字段：普通 Java 方法指向解释器入口或编译后的入口，native 方法指向一段 wrapper（把 Java 调用约定翻译成 C 调用约定）。wrapper 再取 `NativeFunction` —— 那才是真正的函数地址。',
      why: '换句话说：`invokestatic` 从来不需要"知道"目标是 native，它只是跳到 entry_point；是 entry_point 的实现决定了你要不要跨 JNI 边界。这一帧讲的是"记账方式换了一套"的结构性原因。注意 pc.kind 已经是 native、线程状态却仍是 _thread_in_Java —— 链接跑的是 VM 自己的 C++，不是 JNI 临界区，安全点照旧要它报到。libjvm 内部符号地址未烘进 facts，本帧标 inferred。',
      next: '两条取地址的路：注册式（RegisterNatives）与查找式（dlsym + 改编名）。',
      cite: 'hotspot/runtime/nativeInterface.cpp 的 NativeFunction::load_from_method / Method::native_function（inferred，未取 libjvm 符号表）'
    },
    // ── 304 名字改编 ① ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'java', cpRef: '#7' },
      what: '改编规则拆开第一步：`Java_` + **全限定类名（`.` 换成 `_`）** + `_` + 方法名。JniDemo 在默认包里，所以类名段就是 `JniDemo`，拼出 `Java_JniDemo_nativeAdd`。',
      why: '如果有包名就是 `com.example.JniDemo` → `Java_com_example_JniDemo_nativeAdd`。注意"`.`→`_`"是**逐字符**替换，替换完之后包名与类名的边界在符号里就消失了 —— 这也是这套名字唯一的软肋（下划线本身要转义才能反解）。',
      next: '第二步：哪些字符必须转义。',
      cite: 'JNI 规范 §2.2.1 Resolving Native Method Names（Compatible JNI Names）；facts.so.dynsyms 实测存在 Java_JniDemo_nativeAdd',
      evidence: { cmd: 'nm -D --defined-only libjnidemo.so | grep Java_', out: ['Java_JniDemo_nativeAdd', 'Java_JniDemo_nativeUpper'] }
    },
    // ── 305 名字改编 ②：转义表 ─────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'java', cpRef: '#7' },
      what: '转义表：`_` → `_1`；`.`(0x2E) → `_0002E`；`/`(0x2F) → `_0002F`；`;`(0x3B) → `_0003B`；`[` (0x5B) → `_0005B`；`$`(0x24) → `_00024`。内部类 `JniDemo$Inner` 因此写成 `JniDemo_00024Inner`。',
      why: '符号名里只允许 C 标识符字符（字母/数字/下划线），其余一律 `_0XXXX`（四个十六进制位）。`_1` 是唯一的一短式例外 —— 因为 `_0005F` 会自指导致无限递归。JniDemo 一个都不沾，所以短名干净得像巧合，其实是因为它没有包名、没有 `$`、名字里也没下划线。',
      next: '第三步：什么时候才需要长名（带签名）。',
      cite: 'JNI 规范 §2.2.1（Name Mangling 全字符转义表）；inferred：转义表本身是规范内容，与本机实测无关'
    },
    // ── 306 名字改编 ③：重载与长名 ─────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 5, expect: 'private static native String', method: 'nativeUpper', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeUpper', bci: null, kind: 'java', cpRef: '#21' },
      what: '只有**同一个类里方法名有重载**时，VM 才必须再试长名：短名之后加 **两个**下划线 + mangle 过的参数签名。nativeUpper 的长名会长这样：`Java_JniDemo_nativeUpper__Ljava_lang_String_0003B`（`/`→`_`、`;`→`_0003B`，返回值不参与）。',
      why: '查找回退顺序是"先短名、后长名"：所以本类的两个 native 方法都能用最简单的那条命中。代价是重载反而更费 —— 写了 C 侧还得把签名一起 mangle 对上一遍。',
      next: '名字有了 → 拿地址：dlsym。',
      cite: 'JNI 规范 §2.2.1（overloaded method 必须用长名）；sources.js JniDemo.cp #21 Methodref 的签名 (Ljava/lang/String;)Ljava/lang/String;'
    },
    // ── 307 注册式对照 ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jni.cpp', note: 'RegisterNatives(env, jclass, JNINativeMethod[], n)' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'native',
            sym: 'jni_RegisterNatives@libjvm.so', frozen: true },
      what: '另一条路：注册式。`env->functions[' + n('RegisterNatives') + ']`（实测下标 ' + n('RegisterNatives') + '）在 JNI_OnLoad 里交一张 `JNINativeMethod` 表 {名字, 签名, 函数指针}，之后 entry_point 直接指向编译期算出的地址 —— JDK 自己的 libjava.so/libnet.so 全都这么绑。',
      why: '本 .so 没用这条路：它的 JNI_OnLoad 只有两行 —— 存 g_vm、回版本号，一张 JNINativeMethod 表都没交（见下面的源码）。于是符号必须靠名字查，也就是"查找式"。注册式的三个好处：符号可以 static/hidden、启动时一次算完、还能给同一个函数绑多个 Java 名字。',
      next: '既然没注册，就走查找式：dlsym(handle, "Java_JniDemo_nativeAdd")。',
      cite: 'facts.jniTable.byName.RegisterNatives=' + n('RegisterNatives') + '（jni.h 里数出来的实测下标）+ jnidemo.c:7–10（sources.js 实测行，JNI_OnLoad 体内无 RegisterNatives）',
      evidence: { cmd: 'sed -n "7,10p" jni/jnidemo.c', out: [
        'JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *reserved) {',
        '    g_vm = vm;',
        '    return JNI_VERSION_1_8;',
        '}' ] }
    },
    // ── 308 dlsym 实测 ─────────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'dlsym(handle, "Java_JniDemo_nativeAdd")' },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'native',
            sym: 'Java_JniDemo_nativeAdd@libjnidemo.so+' + entryOf('Java_JniDemo_nativeAdd'), frozen: true },
      currentThread: 'main',
      maps: { highlight: 'libjnidemo.so' },
      what: 'dlsym 在 .so 的动态符号表里命中：`Java_JniDemo_nativeAdd` value=' + entryOf('Java_JniDemo_nativeAdd') + '、size=' + (SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.size + 'B' : '47B') + '；`Java_JniDemo_nativeUpper` value=' + entryOf('Java_JniDemo_nativeUpper') + '、size=' + (SYM.Java_JniDemo_nativeUpper ? SYM.Java_JniDemo_nativeUpper.size + 'B' : '428B') + '。两个都住在 r-xp 那一页里的 `.text`（0x1060 起 724B）。',
      why: '注意 value 是**段内偏移**不是绝对地址：ET_DYN 的装载基址每次跑都不一样（ASLR），所以面板一律显示 `libjnidemo.so+0x1159` 这种形式。size 那两格还能反过来当"函数复杂度"的账：nativeAdd 47B（一次加法）、nativeUpper 428B（三次 JNI 调用 + 一个循环）。',
      next: '地址拿到了，写进 Method* 的 entry_point。',
      cite: 'facts.so.dynsyms（readelf -sW --dyn-syms + nm -D 实测 value/size）+ facts.so.sections .text addr=4192 size=724；os_linux.cpp 的 os::dll_lookup',
      evidence: { cmd: 'readelf -sW --dyn-syms libjnidemo.so | grep Java_', out: [
        SYM.Java_JniDemo_nativeAdd ? SYM.Java_JniDemo_nativeAdd.raw : '6/7: FUNC GLOBAL DEFAULT 14 Java_JniDemo_nativeAdd',
        SYM.Java_JniDemo_nativeUpper ? SYM.Java_JniDemo_nativeUpper.raw : '6: FUNC GLOBAL DEFAULT 14 Java_JniDemo_nativeUpper' ] }
    },
    // ── 309 entry_point 落位 + 失败路径 ────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 4, expect: 'private static native int', method: 'nativeAdd', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'java',
            sym: 'entry_point → libjnidemo.so+' + entryOf('Java_JniDemo_nativeAdd'), cpRef: '#7' },
      mt: { classes: [{ name: 'JniDemo', methods: allMeths({
        nativeAdd: { binding: 'Java_JniDemo_nativeAdd', entryPoint: 'libjnidemo.so+' + entryOf('Java_JniDemo_nativeAdd'), bound: '查找式已绑定' },
        nativeUpper: { binding: 'Java_JniDemo_nativeUpper', entryPoint: null, bound: '还没轮到（要等 main 的 bci 13）' } }) }] },
      what: 'entry_point 落位：`nativeAdd` → libjnidemo.so+0x1159（绑一次，之后每次 invokestatic 只是取字段再跳）；`nativeUpper` 仍然 null —— 它要等 main 的 bci 13 才被解析。',
      why: '找不到符号的分支也值得画一张，但**别记错入口**：`NativeFunction::load_symbol` 拿到 NULL 时，是 VM 自己立一个 UnsatisfiedLinkError 抛出去（jvm.cpp 的 `THROW_MSG_OOPS(UnsatisfiedLinkError, …)` → `Exceptions::new_exception`），**不经过 JNI 函数表** —— 这一刻根本没有 JNIEnv 可用。表第 ' + n('ThrowNew') + ' 项那个 `ThrowNew` 是给**用户 native 代码**主动往 Java 抛异常用的（本 .so 一行都没调）。方法表里依然没有 Code —— 区别只是"跳进去"还是"抛出来"。',
      next: '把 #7 这一格的状态从 unresolved 改成 resolved。',
      cite: 'facts.jniTable.byName.ThrowNew=' + n('ThrowNew') + '（实测下标；它是 native→Java 的抛异常入口，不是 VM 自己链接失败时走的路）；jvm.cpp 的 UnsatisfiedLinkError 抛出路径与 Exceptions::new_exception（静态阅读）；entry_point 与 wrapper 属实现层推演（inferred）'
    },
    // ── 310 常量池转 resolved ──────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 8, expect: 'int n = nativeAdd', method: 'main', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java', cpRef: '#7' },
      threads: { upsert: [mainT(0, [fr('JniDemo', 'main', 0, [ARGS], [], '#7')])] },
      mt: { classes: [{ name: 'JniDemo', cp: [{ idx: 7, kind: 'Methodref', text: 'JniDemo.nativeAdd:(II)I', state: 'resolved',
        resolvedTo: 'Method* → entry_point = libjnidemo.so+' + entryOf('Java_JniDemo_nativeAdd') }] }] },
      what: '解析结果写回常量池：#7 从 unresolved 变 resolved，直接引用是那个 Method*。此刻 main 的操作数栈还是 0 格 —— 链接只改方法区与 Method*，一个操作数栈格子都不碰。',
      why: '这一帧的栈和 302 帧一模一样（0 格），中间十帧全在讲链接：规则 F1 在这里的表现是 pc/operands 全程不动，只有 mt 与 maps 侧在变。真正让 #7 变 resolved 的那次执行发生在 main 的 bci 4，动画按讲解顺序把它提前拆开了 —— 帧里凡"提前"处一律标 inferred。',
      next: '现在才真的开始跑：bci 0 的 bipush 20。',
      cite: 'JVMS §5.4.3.3（方法解析）+ §5.4.3.4（接口方法解析，本例不涉及）；sources.js JniDemo.cp #7 Methodref 与 main.instrs bci 4 = invokestatic #7'
    },
    // ── 311 交给下一阶段 ───────────────────────────────────────────────────
    {
      scene: 'jni', phase: 's4-bind', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'JniDemo', line: 8, expect: 'int n = nativeAdd', method: 'main', bci: null },
      pc: { thread: 'main', klass: 'JniDemo', method: 'main', bci: 0, kind: 'java' },
      threads: { upsert: [mainT(0, [fr('JniDemo', 'main', 0, [ARGS], [], null)])] },
      what: '绑定完成，交接给下一阶段：main 马上要从 bci 0 起跑（`0: bipush 20`，2 字节指令，下一条在 bci 2）。此刻操作数栈仍是 0 格。',
      why: 'max_stack=3 是这条链的上界：bci 4 之前有 20/22 两格，invokestatic 换成 1 格返回值 —— 正好 3 的峰值出现在 s4-return 的 invokedynamic（两格实参 + PrintStream）。这个数字本阶段先钉住。',
      next: '阶段 s4-call：跨过去的那 6 帧 —— 帧转 native、摆参数、脱离安全点。',
      cite: 'sources.js methods["main:([Ljava/lang/String;)V"]（11 条指令 / code_length 26 / maxStack 3 / maxLocals 2）；JVMS §6.5 bipush'
    }
  );
})();
