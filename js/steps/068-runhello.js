// 阶段 runhello（目标 42 帧 / 步 68–109）：loadClass Hello → readClassBytes/defineClass1（native）→
// ClassFile 与 CP 28 项逐项落位 → 校验/准备/惰性解析 → 反射调 main → 建栈帧 →
// main 的 6 条指令一条一帧 → println 往下三层（PrintStream.println → writeln → write(1,…)）→
// return → 弹栈 → Shutdown → _exit(0)。终点：控制台出 Hello, world。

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
  var SRC = JVM.SOURCES || {};
  var HK = 'Hello.java';
  var PK = 'java.io.PrintStream';
  var HS = (SRC[HK] || {});
  var CF = HS.classFile || {};
  var MAIN_M = (HS.methods || {})['main:([Ljava/lang/String;)V'] || {};
  var INIT_M = (HS.methods || {})['<init>:()V'] || {};
  var PS_CF = (SRC[PK] || {}).classFile || {};
  var POOL = {};
  (F.pools || []).forEach(function (p) { POOL[p.name] = p; });
  var HEAP_USED_END = (POOL['G1 Eden Space'] ? POOL['G1 Eden Space'].usedB : 1048576) +
                       (POOL['G1 Old Gen'] ? POOL['G1 Old Gen'].usedB : 970752);

  function cps(key, from, to, state) {
    var list = SRC[key] && SRC[key].cp, out = [], i, j;
    for (i = from; i <= to; i++) for (j = 0; j < (list || []).length; j++)
      if (list[j].idx === i) out.push({ idx: i, kind: list[j].kind, text: list[j].text, state: state || 'unresolved' });
    return out;
  }
  function meths(key, names) {
    var m = SRC[key] && SRC[key].methods, out = [], i, k;
    for (i = 0; i < names.length; i++) {
      k = m && m[names[i]];
      if (k) out.push({ name: k.name, desc: k.descriptor, flags: k.flags,
                        codeLen: k.native ? null : k.codeLength, maxStack: k.maxStack, maxLocals: k.maxLocals });
    }
    return out;
  }
  function instrText(key, mk, bci) {
    var m = SRC[key] && SRC[key].methods && SRC[key].methods[mk], i;
    for (i = 0; m && i < m.instrs.length; i++) if (m.instrs[i].bci === bci) return m.instrs[i].text.replace(/\s+/g, ' ');
    return '';
  }

  // 锚点全量：把 bootstrap 末帧还活着的世界整套接过来（V10）
  var PREV = S.length ? JVM.buildState(S, S.length - 1) : null;
  var U0 = (PREV && PREV.heap && PREV.heap.used) || 0;
  function hu(n) { return Math.max(n, U0); }
  var MY_FIRST = S.length;

  // markWord / compressed klass 的出处口径（facts._provenance.objSizes.out 的 jol 原文）：
  //   java/lang/Object 0x00000d68 · Hello 0x01084208 · java/lang/String 0x0000ec10 · byte[] 0x00006838，
  //   四枚样本的 mark word 全是 0x0000000000000001（non-biasable; age: 0）。
  // klass id 是**逐类常量**，同类实例可以直接用实测值；mark word 是**逐实例状态**，只有被 jol 摸到的
  // 那一枚算实测，其余一律写"同型推演"。java.lang.Class / [Ljava/lang/String; 的 klass id 从没采过，
  // 就写"未采到" —— 不许把 String 的 0x0000ec10 安到 Class 头上。
  var CLASS_HELLO = { addr: A(0x1040), cls: 'java/lang/Class', size: 64, gen: 'old', byStep: 83, layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 同型推演：jol 未采 java.lang.Class）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：java.lang.Class 的 klass id 没测过）' },
    { off: 12, sz: 4, name: 'klass（→ InstanceKlass）', val: 'Class Space 里的 Hello（未采到）' },
    { off: 16, sz: 4, name: 'classLoader', val: 'AppClassLoader@…（不是 bootstrap）' },
    { off: 20, sz: 4, name: 'name', val: 'String "Hello"' },
    { off: 24, sz: 40, name: 'interfaces/protectionDomain/signers 等引用字段', val: '—' } ] };
  var ARGS_ARR = { addr: A(0x1080), cls: '[Ljava/lang/String;', size: 16, gen: 'young', byStep: 86, layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 同型推演）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：[Ljava/lang/String; 的 klass id 没测过）' },
    { off: 12, sz: 4, name: 'array length', val: '0（命令行没参数，但槽位照占）' } ] };
  var MSG_STRING = { addr: A(0x18), cls: 'java/lang/String', size: 24, gen: 'young', byStep: 89, layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（jol 实测：non-biasable; age 0）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x0000ec10（jol 实测 java.lang.String 的 klass id）' },
    { off: 12, sz: 4, name: 'hash', val: '0 (未算)' },
    { off: 16, sz: 2, name: 'coder + hashIsZero', val: '0 (LATIN1) + false' },
    { off: 18, sz: 2, name: 'alignment gap', val: '—' },
    { off: 20, sz: 4, name: 'value', val: 'byte[]@0x30' } ] };
  var MSG_BYTES = { addr: A(0x30), cls: '[B', size: 32, gen: 'young', byStep: 89, layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（jol 实测 byte[12]：non-biasable; age 0）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x00006838（jol 实测 byte[] 的 klass id）' },
    { off: 12, sz: 4, name: 'array length', val: '12' },
    { off: 16, sz: 16, name: 'byte[12] + padding', val: '"Hello, world"' } ] };

  var ARGS = { slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1080' };
  var MSG = { slot: 1, name: 'msg', sig: 'Ljava/lang/String;', val: 'String@0x18' };
  function opStr(label, sig) { return { val: label, sig: sig || 'Ljava/lang/String;' }; }
  var OP_PS = { val: 'PrintStream@0x200（System.out）', sig: 'Ljava/io/PrintStream;' };
  var OP_MSG = { val: 'String@0x18 "Hello, world"', sig: 'Ljava/lang/String;' };
  var OP_THIS_PS = { val: 'this = PrintStream@0x200', sig: 'Ljava/io/PrintStream;' };
  var OP_CLASS = { val: 'Class@…（getClass 的结果，仍是 PrintStream）', sig: 'Ljava/lang/Class;' };
  var OP_LDC_CLASS = { val: '#10 → Class java/io/PrintStream', sig: 'Ljava/lang/Class;' };

  // 帧构造：栈帧数组整帧重写（merge 不做元素级增量）
  function fr(klass, method, bci, locals, operands, cpRef, returnBci, monitored) {
    return { klass: klass, method: method, bci: bci, locals: locals, operands: operands,
             returnBci: returnBci === undefined ? null : returnBci, cpRef: cpRef || null, monitored: !!monitored };
  }
  function mainFrames(list) {
    var top = list[list.length - 1];
    return { tid: 'main', state: 'RUNNABLE',
             pc: { thread: 'main', klass: top.klass, method: top.method, bci: top.bci, kind: 'java' },
             frames: list };
  }
  function helloFrame(bci, locals, operands, cpRef) {
    return mainFrames([fr('Hello', 'main', bci, locals, operands, cpRef)]);
  }
  // main 帧在被调方执行期间的操作数栈：**空**。bci 7 的 invokevirtual 先 pop 掉接收者与参数，
  // 再把它们复制进 callee 的局部表（slot0=this / slot1=x），所以这两格从步 93 起不属于 main 的栈
  // （规则 F1：参数不能同时在调用方栈和被调方局部表里各画一份）。调用关系的视觉线索由 main 帧上的
  // cpRef:'#15' + returnBci:10 提供，不靠多画两格。
  var HELLO_AT_7 = [];
  function printlnFrame(bci, operands, cpRef, monitored) {
    return mainFrames([fr('Hello', 'main', 7, [ARGS, MSG], HELLO_AT_7, '#15', 10),
                       fr('java/io/PrintStream', 'println:(Ljava/lang/String;)V', bci, [PS_THIS, PS_X], operands, cpRef, 17, monitored)]);
  }
  var PS_THIS = { slot: 0, name: 'this', sig: 'Ljava/io/PrintStream;', val: 'PrintStream@0x200' };
  var PS_X = { slot: 1, name: 'x', sig: 'Ljava/lang/String;', val: 'String@0x18' };
  function writelnFrame(bci, operands, monitored) {
    var PS_S = { slot: 1, name: 's', sig: 'Ljava/lang/String;', val: 'String@0x18' };
    return mainFrames([fr('Hello', 'main', 7, [ARGS, MSG], HELLO_AT_7, '#15', 10),
                       fr('java/io/PrintStream', 'println:(Ljava/lang/String;)V', 14, [PS_THIS, PS_X], [OP_THIS_PS], '#182', 17),
                       fr('java/io/PrintStream', 'writeln:(Ljava/lang/String;)V', bci, [PS_THIS, PS_S], operands, null, 17, monitored)]);
  }

  S.push(
    {
      scene: 'startup', phase: 'runhello', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'JNI_CreateJavaVM 返回，进入主类加载' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'main', threads: { upsert: PREV ? PREV.threads : R.threads },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x400), end: A(0x100000) }, used: U0, gcCount: 0, upsert: PREV ? PREV.heap.objs : R.objs },
      mt: { loadedCount: 929, metaspaceUsedKb: 700, classSpaceUsedKb: 64, currentClass: null,
            classes: PREV ? PREV.mt.classes : R.classes },
      maps: { base: JVM.MAPS_BASE, upsert: PREV ? PREV.maps.mappings : R.mappings },
      phys: { upsert: PREV ? PREV.phys.bars : R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'JVM 引导完成：main 线程已建、System.out 已在堆上，接下来加载并运行 Hello。',
      why: 'runhello 的锚点就是设计文档 §6.2 那个「JVM 已就绪」世界：' + 929 + ' 个库类、Metaspace 700K、堆 used ' + U0 + 'B（实测 G1 Eden usedB=1048576 量级）—— 后面每个场景都从这张表起步。锚点里整套线程/对象/段都按上一帧重放，V10 才查不出漏画。',
      next: 'AppClassLoader 读 Hello 的字节。',
      cite: 'javap -v -p -l Hello.class；facts.nmt.Class（classes #930 = 挂住时的终值）/ facts.pools',
      evidence: { cmd: 'javap -v -p -l Hello.class', out: ['class Hello extends java/lang/Object', '  this_class: #21, super_class: #2, CP 28 项, fields 0, methods 2'] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'os', cls: 'java/lang/ClassLoader', note: 'loadClass("Hello")' },
      pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'loadClass', bci: null, kind: 'native', sym: 'JVM_DefineClassWithSource@libjvm.so' },
      what: 'AppClassLoader.loadClass("Hello")：先查已加载表，没有 → 走双亲委派。',
      why: '主类不是 bootstrap 载入器加载的，是 AppClassLoader —— 双亲委派只画这一层：先问 bootstrap（jimage 里没有 Hello），再自己读（在 classpath 上）。',
      next: 'bootstrap loader 在镜像里按 /modules/java.base/Hello.class 找不到 → 回落到 AppClassLoader。',
      cite: 'JVMS §5.3 使用创建型类加载器加载；Class Loading Architecture Guide §2',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'loadClass', bci: null, kind: 'native', sym: 'ClassLoader::load_class' },
        frames: [fr('java/lang/ClassLoader', 'loadClass', null, [], [], null)],
        nativeFrames: [ { sym: 'ClassLoader::load_class', lib: 'libjvm.so', off: 0x007d4a20 } ] }] },
      maps: { highlight: 'modules' }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classLoader.cpp', note: 'SystemDictionary::resolve_from_loader（先父后子）' },
      pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'loadClass', bci: null, kind: 'native', sym: 'SystemDictionary::resolve_from_loader@libjvm.so' },
      what: '父加载器（bootstrap）在 jimage 的 29482 个资源里查不到 Hello.class —— 委派返回 null，轮到 AppClassLoader 自己找。',
      why: '这一步在 Tab2 上不产生任何新映射：镜像早就 mmap 好了，找类只是在那 125884KB 里按目录二分查名字。查不到才是重点 —— 用户类不在镜像里。',
      next: 'AppClassLoader.findClass 在 -cp 上拼出 /tmp/jvm-facts/classes/Hello.class。',
      cite: 'facts.modules（resource count 29482、jimageListLines 27364）；facts.cmd（-cp /tmp/jvm-facts/classes）',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'loadClass', bci: null, kind: 'native', sym: 'SystemDictionary::resolve_from_loader@libjvm.so' },
        frames: [fr('java/lang/ClassLoader', 'loadClass', null, [], [], null)],
        nativeFrames: [ { sym: 'findBootstrapClassOrNull（JVM_FindClassFromBootLoader）', lib: 'libjvm.so', off: 0x007d4a20 } ] }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: 'java/net/URLClassLoader', note: 'findClass → openat(Hello.class)' },
      pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'findClass', bci: null, kind: 'native', sym: 'JVM_Open@libjvm.so' },
      what: '在 classpath 上定位到 Hello.class：实测 strace 第 464 号 `openat(AT_FDCWD, "/tmp/jvm-facts/classes/Hello.class", O_RDONLY) = 4`。',
      why: '这条 openat 是"用户类的字节码从磁盘来、库类的字节码从镜像来"的分水岭；fd=4 而不是 3，说明 fd 3 还被 jimage 占着。',
      next: 'read(fd, buf, 422)：整个 class 一次读进 native 缓冲。',
      cite: 'facts.syscallSeq.startup seq 464；facts.cmd（java_command: Hold Hello，-cp /tmp/jvm-facts/classes）',
      evidence: { cmd: 'strace -e trace=openat,read java -Xms64m -Xmx64m Hello', out: [
        '464 openat(AT_FDCWD, "/tmp/jvm-facts/classes/Hello.class", O_RDONLY) = 4'] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'os', cls: 'java/lang/ClassLoader', note: 'readClassBytes → InputStream.readNBytes → read(4,…)' },
      pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'readClassBytes', bci: null, kind: 'native', sym: 'read(4, buf, 422)@libc' },
      what: '读 ' + CF.bytes + ' 字节：这就是 Hello.class 的实测大小，后面 ClassFile 解析的每一个偏移都以它为准。',
      why: '字节先落进一块 malloc 出来的临时缓冲（不在 Java 堆上，所以堆面板这一帧不动），解析完才转成 Metaspace 里的 InstanceKlass。',
      next: 'defineClass1：把这份 byte[] 交给 JVMS §5.3.5 的创建流程。',
      cite: 'sources.js 的 Hello.classFile.bytes=' + CF.bytes + '；facts.launcher（同一目录下的 .so/java 尺寸）',
      phys: { upsert: [ { cat: 'Other', reservedKb: 4, committedKb: 4, note: 'class 字节的临时缓冲（Arena/malloc）' } ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'java/lang/ClassLoader', note: 'defineClass1 → JVM_DefineClassWithSource' },
      pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'defineClass1', bci: null, kind: 'native', sym: 'JVM_DefineClassWithSource@libjvm.so' },
      what: 'defineClass1（native）：保护域、源名一起交给 SystemDictionary::resolve_from_stream，ClassFileParser 开始跑。',
      why: 'ACC_NATIVE 的方法没有 Code 属性 —— 顶栏从 Java 口径整体切到 native 口径，和本阶段末尾的 setOut0 是同一类帧。',
      next: 'ClassFile 头部：magic/major/CP 计数/this_class 依次落位。',
      cite: 'javap -p java.lang.ClassLoader 的 defineClass1（ACC_PRIVATE STATIC NATIVE）；JVMS §5.3.5',
      threads: { upsert: [{ tid: 'main', state: 'NATIVE',
        pc: { thread: 'main', klass: 'java/lang/ClassLoader', method: 'defineClass1', bci: null, kind: 'native', sym: 'JVM_DefineClassWithSource' },
        frames: [fr('java/lang/ClassLoader', 'loadClass', null, [], [], null)],
        nativeFrames: [ { sym: 'jcl_DefineClass', lib: 'libjava.so', off: 0x00002140 },
                        { sym: 'JVM_DefineClassWithSource', lib: 'libjvm.so', off: 0x007d4a20 } ] }] } }
    ,
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'parse_class_file_header（Hello）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
      what: 'ClassFile 头部：magic 0xCAFEBABE、minor ' + CF.minor + ' / major ' + CF.major + '、access_flags 0x' + CF.access.toString(16) +
            '、this_class #' + CF.thisClass + '（Hello）、super_class #' + CF.superClass + '（java/lang/Object）、interfaces ' + CF.interfacesCount +
            '、fields ' + CF.fieldsCount + '、methods ' + CF.methodsCount + '、attributes ' + CF.attributesCount + '。',
      why: 'CP 计数在文件里是 constant_pool_count = ' + (CF.cpCount || ((HS.cp || []).length + 1)) + '，实际条目 ' + (HS.cp || []).length + ' 项（#1…#28，Long/Double 会各占两格，这里没有）；major 61 与 bootstrap 里 Object 的一致，说明同一个 JDK 编出来的类层级不会串版本。',
      next: '逐项落位：先看 #1–#6（<init> 那条调用链）。',
      cite: 'javap -v -p Hello.class；JVMS §4.1 _CLASS_FILE 结构',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
        frames: [fr('java/lang/ClassLoader', 'defineClass1', null, [], [], null)],
        nativeFrames: [ { sym: 'JVM_DefineClassWithSource', lib: 'libjvm.so', off: 0x007d4a20 } ] }] },
      mt: { loadedCount: 930, metaspaceUsedKb: 744, classSpaceUsedKb: 64, currentClass: 'Hello',
            classes: [{ name: 'Hello', classBytes: CF.bytes, magic: '0xCAFEBABE', minor: CF.minor, major: CF.major,
                        access: CF.access, flags: 'ACC_PUBLIC ACC_SUPER', thisClass: CF.thisClass, superClass: CF.superClass,
                        interfacesCount: CF.interfacesCount, fieldsCount: CF.fieldsCount, methodsCount: CF.methodsCount,
                        attributesCount: CF.attributesCount, cpCount: (HS.cp || []).length, cp: [] }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'CP #1–#6（CONSTANT_Methodref / Class / NameAndType / Utf8）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_constant_pool' },
      what: 'CP #1–#6 落位：#1 Methodref → java/lang/Object."<init>":()V，它由 #2 Class、#3 NameAndType、#4–#6 Utf8 层层指过去。',
      why: '常量池项之间靠索引互相引用，一个 Methodref 要 4 项才能说清一件事 —— 这就是 Hello.class 只有 6 条指令却有 28 项 CP 的原因。',
      next: '#7–#8：字符串字面量 "Hello, world"。',
      cite: 'javap -v Hello.class 的 Constant Pool 表；JVMS §4.4.7 / §4.4.9',
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 1, 6, 'resolved') }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'CP #7–#8（String + Utf8）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_constant_pool' },
      what: 'CP #7 String → #8 Utf8 "Hello, world"。这一项后面被 ldc 取用，此刻在 CP 面板里标 unresolved。',
      why: 'String 常量项存的是 Utf8 索引，真正的 java.lang.String 对象要到解析（第一次用到）时才在堆上的 StringTable 里 intern 出来 —— 所以本帧堆上还没有那个 24B 的 String。',
      next: '#9–#14：System.out 这个 Fieldref 的六项链条。',
      cite: 'javap -v Hello.class；JVMS §5.4.3（字符串常量的解析）；设计文档 §三 选型 1（字符串池在堆里）',
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 7, 8, 'unresolved') }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'CP #9–#14（Fieldref java/lang/System.out）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_constant_pool' },
      what: 'CP #9 Fieldref = #10 Class(java/lang/System) + #11 NameAndType → #13 "out" : #14 "Ljava/io/PrintStream;"。',
      why: 'getstatic #9 要的就是这一项；它是符号引用，写成"类名 + 字段名 + 描述符"三段，要到执行那条指令时才换成字段在 Klass 里的偏移。',
      next: '#15–#20：PrintStream.println(String) 的 Methodref。',
      cite: 'javap -v Hello.class；JVMS §4.4.2 Fieldref、§5.4.3.2',
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 9, 14, 'unresolved') }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'CP #15–#20（Methodref println）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_constant_pool' },
      what: 'CP #15 Methodref = #16 Class(java/io/PrintStream) + #17 NameAndType → #19 "println" : #20 "(Ljava/lang/String;)V"。',
      why: '描述符 (Ljava/lang/String;)V 直接决定 invokevirtual 要 pop 两格（this + 参数）、push 零格 —— 后面 S4 讲 JNI 参数表时用的是同一套编码规则。',
      next: '#21–#22：this_class 自己。',
      cite: 'javap -v Hello.class；JVMS §4.4.3 Methodref、§2.11.3 描述符',
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 15, 20, 'unresolved') }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'CP #21–#28（this_class 与属性名 Utf8）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_constant_pool' },
      what: 'CP 收尾 #21–#28：#21 Class → #22 Utf8 "Hello"（this_class），#23–#28 全是属性名与方法名的 Utf8（Code、LineNumberTable、main、([Ljava/lang/String;)V、SourceFile、Hello.java）—— 28 项到此读完。',
      why: '类名不带包名 —— Hello 在默认包里，所以内部名就是 "Hello"；JVMS 要求 this_class 与 defineClass 给的名字一致，不一致直接 NoClassDefFoundError。SourceFile=Hello.java 只服务于异常栈顶那个 (Hello.java:4)，运行时不参与分派。',
      next: '方法表：' + CF.methodsCount + ' 个方法（<init> 与 main）。',
      cite: 'javap -v Hello.class（this_class: #21）；JVMS §4.1 / §4.4.7 / §4.7.1 SourceFile',
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 21, 28, 'resolved') }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'parse_method / Code 属性' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code_attribute' },
      what: '方法表 2 项：<init>()V code_length=' + INIT_M.codeLength + '、max_stack=' + INIT_M.maxStack + '；main([Ljava/lang/String;)V code_length=' +
            MAIN_M.codeLength + '、max_stack=' + MAIN_M.maxStack + '、max_locals=' + MAIN_M.maxLocals + '（' + (MAIN_M.instrs || []).length + ' 条指令）。',
      why: 'max_stack / max_locals 是 javac 算好写死在 Code 属性里的，解释器按它分配栈帧，不做动态扩栈 —— 这也是本动画"操作数栈格数"能反证的根据。',
      next: '校验阶段：先看类层级与结构合法性。',
      cite: 'javap -c -p -l Hello.class；JVMS §4.6 方法表、§4.7.3 Code_attribute',
      mt: { currentClass: 'Hello', classes: [{ name: 'Hello', methods: meths(HK, ['<init>:()V', 'main:([Ljava/lang/String;)V']) }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'verifier.cpp', note: 'verifyClass / StructuralVerification' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ClassFileVerifier::verify' },
      what: '校验第一步（结构检查）：magic、major ≤ 61、this_class 与 name 一致、super 不是自己、fields_count=' + CF.fieldsCount +
            ' 与 methods_count=' + CF.methodsCount + ' 都在 u2 范围内。',
      why: '这一层只查 class 文件的字节流本身合不合法，不看指令；失败即 VerifyError，且发生在任何一条指令执行之前。',
      next: '校验第二步：数据流分析 —— 逐条推操作数栈与局部表类型。',
      cite: 'JVMS §4.10.1 Structural Verification；verifier.cpp',
      mt: { currentClass: 'Hello' }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'verifier.cpp', note: 'TypeChecker（数据流分析）' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: null, kind: 'vm', sym: 'TypeChecker::check_stack_info' },
      what: '校验第二步（类型检查 + 操作数栈模拟）：main 的 6 条指令线性推进，栈深最多 2 格、局部表用到 slot0/slot1，与 max_stack=2 / max_locals=2 恰好吻合。',
      why: 'Hello.main 一条分支都没有，javac 因此根本不写 StackMapTable 属性（422B 的 class 里搜不到这个名字，sources.js 的 stackMap 为 null）—— 校验器只需线性扫一遍就能给每条指令算出操作数栈类型；对照：PrintStream.println 有分支，它的 Code 里就有 3 帧的 StackMapTable。本动画后面的栈值一律按同一套 JVMS §2.11 规则推。',
      next: '准备阶段：静态字段分配 —— Hello 一个都没有。',
      cite: 'JVMS §4.10.1 数据流分析、§4.7.3 的 max_stack/max_locals；verify.js 的 V4 用同一套模拟器复算',
      mt: { currentClass: 'Hello' }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'JVM_Init / 准备阶段（静态字段）' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::initialize（默认值）' },
      what: '准备（preparation）：给每个静态字段分配默认值 —— Hello 的 fields_count=' + CF.fieldsCount + '，所以这一步什么都不分配。',
      why: '"准备"只给静态字段占坑并填零值，<clinit> 才是 Java 里写的那些初始化语句；Hello 没有 <clinit>（方法表里只有 <init> 和 main），所以它链接完就能直接用。',
      next: '解析（resolution）：HotSpot 走的是惰性解析，此刻三个关键项还是 unresolved。',
      cite: 'JVMS §5.4.2 准备；sources.js 的 Hello.methods（无 <clinit>）',
      mt: { currentClass: 'Hello', classes: [{ name: 'Hello', staticFieldCount: 0 }] },
      heap: { used: hu(U0), upsert: [ CLASS_HELLO ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'constantPool.cpp', note: 'constant_pool_at / 惰性解析' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'ConstantPool::cache_at' },
      what: 'ConstantPool 挂在 Metaspace 上：#7/#9/#15 现在仍是符号引用，面板里标 unresolved；解释器要到真正用到它们的那条指令才解析并写回。',
      why: 'JVMS 允许在链接期解析，但 HotSpot 实际是首次使用时解析（并缓存解析结果）—— 这一帧把"惰性"这件事说死，下面 getstatic 那一帧 #9 变 resolved 才有对照。',
      next: '把 Hello 的 InstanceKlass 与两个 Method* 落进 Class Space。',
      cite: 'JVMS §5.4.3 解析；constantPool.cpp 的 resolve_*；设计文档 §6.2 的示例帧',
      mt: { currentClass: 'Hello', classes: [{ name: 'Hello', cp: cps(HK, 7, 7, 'unresolved').concat(cps(HK, 9, 9, 'unresolved'), cps(HK, 15, 15, 'unresolved')) }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'instanceKlass.cpp', note: 'InstanceKlass + methodOop 进 Class Space' },
      pc: { thread: 'main', klass: 'Hello', method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::allocate' },
      what: 'Hello 的 InstanceKlass、ConstantPool、两个 Method*（含 Code 首地址）落进 Class Space；已加载类 ' + 930 + '。',
      why: '930 = Linux 侧 NMT 终值 `(classes #930)`（实例类 813 + 数组类 117）：bootstrap 末帧停在 929，Hello 是第 930 个 —— 这一格之差就是本阶段的成果。',
      next: 'LauncherHelper 反射拿到 main 并调用它。',
      cite: 'facts.nmt.Class（classes=930、instanceClasses=813、arrayClasses=117）；facts.proc.maps 的 class (anon)',
      maps: { highlight: 'class (anon)' },
      mt: { loadedCount: 930, metaspaceUsedKb: POOL['Metaspace'] ? Math.round(POOL['Metaspace'].usedB / 1024) : 760,
            classSpaceUsedKb: POOL['Compressed Class Space'] ? Math.round(POOL['Compressed Class Space'].usedB / 1024) : 64, currentClass: 'Hello' }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'sun/launcher/LauncherHelper', note: 'checkAndLoadMain → Method.invoke' },
      pc: { thread: 'main', klass: 'java/lang/reflect/Method', method: 'invoke', bci: null, kind: 'native', sym: 'MethodAccessor（生成）→ JavaCalls::call@libjvm.so' },
      what: 'launcher 用反射取 main：getMethod("main", String[].class).invoke(null, new String[0]) —— 一次跨 native/Java 边界的调用。',
      why: '反射调进去和字节码 invokestatic 走的是同一套调用约定：先把参数摆进局部表，再 push 栈帧。args 是长度为 0 的 String[]，堆上照样有 16B 的数组对象。',
      next: '建 main 的第一个栈帧：局部表 slot0 = args。',
      cite: 'jdk.internal.module.Checks / sun.launcher.LauncherHelper；JVMS §5.4.5 方法句柄与方法解析',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: 'Hello', method: 'main', bci: null, kind: 'java', sym: 'JavaCalls::call → 反射入口' },
        frames: [fr('java/lang/reflect/Method', 'invoke', null, [], [], null)],
        nativeFrames: [ { sym: 'JavaCalls::call_virtual', lib: 'libjvm.so', off: 0x007d4a20 } ] }] },
      heap: { used: hu(U0 + 16), upsert: [ ARGS_ARR ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'Hello', line: 3, expect: 'String msg' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 0, kind: 'java' },
      threads: { upsert: [ helloFrame(0, [ARGS], [], null) ] },
      what: 'main 的栈帧建好：局部表只有 slot0 `args`（类型 [Ljava/lang/String;），操作数栈空 —— 这一帧画的是 bci 0 执行之前的样子。',
      why: 'JVMS §2.6：栈帧局部表以 0 起始，静态方法的 slot0 就是参数。这里 args 长度为 0，但槽位照样占一格。',
      next: 'ldc #7 把 "Hello, world" 的引用压上栈：下一帧操作数栈会多出一格 String@0x18。',
      cite: 'javap -c -p -l Hello.class（0: ldc #7）；JVMS §2.11.3 ldc',
      mt: { currentClass: 'Hello' },
      evidence: { cmd: 'javap -c -p -l Hello.class', out: ['  public static void main(java.lang.String[]);', '    Code:', instrText(HK, 'main:([Ljava/lang/String;)V', 0) + '  // String Hello, world'] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 0, expect: 'ldc' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 0, kind: 'java' },
      threads: { upsert: [ helloFrame(0, [ARGS], [], '#7') ] },
      what: '即将执行 bci 0 的 ldc #7：操作数栈还是空的 —— 这一帧显示的是它执行之前。',
      why: 'ldc 要先解析 #7（String 常量）才拿得到堆上的 String 引用，所以它一次干了两件事：把 CP 项从 unresolved 变 resolved、压一格引用。两件的效果都打在下一帧。',
      next: '下一帧：#7 变 resolved、栈上多一格 String@0x18、堆里出现这个 24B 对象。',
      cite: 'javap -c -p -l Hello.class（' + instrText(HK, 'main:([Ljava/lang/String;)V', 0) + '）；JVMS §6.5 ldc、§5.4.3',
      evidence: { cmd: 'javap -v -p Hello.class', out: [ '#7 = String             #8  // Hello, world', '#8 = Utf8               Hello, world'] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 2, expect: 'astore_1' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 2, kind: 'java' },
      threads: { upsert: [ helloFrame(2, [ARGS], [OP_MSG], null) ] },
      heap: { used: hu(U0 + 56), upsert: [ MSG_STRING, MSG_BYTES ] },
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 7, 7, 'resolved') }] },
      what: 'ldc #7 的效果已经落地：#7 变 resolved、堆上出现 String@0x18（24B）与它的 byte[12]（32B）、栈上多一格引用；即将执行 bci 2 的 astore_1。',
      why: '字符串字面量在解析时 intern 进堆上的 StringTable，所以 ldc 只是取引用不新建对象 —— 但对象本身在这一帧才第一次出现在堆面板里。也正因为这格不是 main 在这条指令上分配的，本帧**不动 main 的 TLAB 水位**（`0x18/0x30` 在解析期就落好了，比 `top` 低只是巧合）。实测尺寸 facts.objSizes：java/lang/String=24B、String.value byte[12]=32B。',
      next: 'astore_1 弹出栈顶写进 slot1 `msg`（下一帧局部表出现第 2 格、栈又空）。',
      cite: 'javap -c -p -l Hello.class（' + instrText(HK, 'main:([Ljava/lang/String;)V', 2) + '）；facts.objSizes；JVMS §6.5 astore_1',
      evidence: { cmd: 'javap -c -p -l Hello.class', out: [ instrText(HK, 'main:([Ljava/lang/String;)V', 0), instrText(HK, 'main:([Ljava/lang/String;)V', 2) ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 3, expect: 'getstatic' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 3, kind: 'java' },
      threads: { upsert: [ helloFrame(3, [ARGS, MSG], [], '#9') ] },
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 9, 9, 'unresolved') }] },
      what: 'astore_1 的弹栈已落：栈空、slot1 `msg` = String@0x18；即将执行 bci 3 的 getstatic #9。',
      why: '左栏同时高亮源码 line 4（System.out.println(msg);）—— LineNumberTable 给的映射是 3→line 4，不是猜的。此刻 #9 仍是 unresolved：字段解析正要由这条指令触发。',
      next: 'getstatic 解析 #9 → 读出 System.out 静态字段，下一帧栈上多一格 PrintStream。',
      cite: 'javap -c -p -l Hello.class（' + instrText(HK, 'main:([Ljava/lang/String;)V', 3) + '）；JVMS §5.4.3.2、§6.5 getstatic',
      evidence: { cmd: 'javap -c -p -l Hello.class', out: [ instrText(HK, 'main:([Ljava/lang/String;)V', 3) + ' // Field java/lang/System.out:Ljava/io/PrintStream;' ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 6, expect: 'aload_1' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 6, kind: 'java' },
      threads: { upsert: [ helloFrame(6, [ARGS, MSG], [OP_PS], null) ] },
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 9, 9, 'resolved') }] },
      what: 'getstatic #9 落定：#9 从 unresolved 变 resolved，栈上多一格 PrintStream@0x200；即将执行 bci 6 的 aload_1。',
      why: '这就是"惰性解析"的实证：bootstrap 里 System.<clinit> 刚把 out 写成 null、setOut0 又填回真对象，Hello 直到这一刻才通过 #9 第一次读到它。解析结果缓存回 ConstantPool，之后每次 getstatic 都只查缓存。',
      next: 'aload_1 把 msg 的引用压上栈：栈深 2 格，正好等于 max_stack=2。',
      cite: 'javap -c -p -l Hello.class（' + instrText(HK, 'main:([Ljava/lang/String;)V', 6) + '）；JVMS §5.4.3.2 字段解析'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 7, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 7, kind: 'java' },
      threads: { upsert: [ helloFrame(7, [ARGS, MSG], [OP_PS, OP_MSG], '#15') ] },
      mt: { classes: [{ name: 'Hello', cp: cps(HK, 15, 15, 'unresolved') }] },
      what: '操作数栈现在是 2 格（PrintStream、String）—— 正好是 invokevirtual #15 要 pop 的量；#15 仍未解析。',
      why: 'invokevirtual 分两步：先解析 #15 拿到 Method*，再按接收者的实际类型在 vtable 里找实现。这里接收者就是 java/io/PrintStream，实现即 println(String)（S2 整场在放大这一步）。',
      next: '下一帧压出 println 的栈帧：#15 变 resolved，而这两格被 invokevirtual pop 走、复制进 callee 的局部表 —— main 的操作数栈从那一帧起是空的。',
      cite: 'javap -c -p -l Hello.class（' + instrText(HK, 'main:([Ljava/lang/String;)V', 7) + '）；JVMS §6.5 invokevirtual、§5.4.3.3'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 0, expect: 'aload_0' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 0, kind: 'java' },
      threads: { upsert: [ printlnFrame(0, [], null) ] },
      mt: { currentClass: 'java/io/PrintStream',
            classes: [{ name: 'Hello', cp: cps(HK, 15, 15, 'resolved') },
                      { name: 'java/io/PrintStream', classBytes: PS_CF.bytes, cpCount: (SRC[PK] || { cp: [] }).cp.length,
                        flags: 'ACC_PUBLIC ACC_SUPER', methodsCount: PS_CF.methodsCount, fieldsCount: PS_CF.fieldsCount,
                        interfacesCount: PS_CF.interfacesCount,
                        methods: meths(PK, ['println:(Ljava/lang/String;)V', 'writeln:(Ljava/lang/String;)V', 'print:(Ljava/lang/String;)V', 'newLine:()V', 'flush:()V']),
                        cp: cps(PK, 10, 10, 'unresolved').concat(cps(PK, 172, 183, 'unresolved')) }] },
      what: 'callee 帧压栈：VM 栈从 1 帧涨到 2 帧。println(String) 的 bci 0 是 aload_0（把 this 压上栈），此刻操作数栈还空。',
      why: '局部表按 §2.6 摆：slot0=this、slot1=x（参数 String）。这两格的值正是刚被 invokevirtual 从 main 的操作数栈上弹走的那两格 —— 传参是复制引用，弹走就不在调用方栈上了，所以本帧起 main 那一帧的 operands 是空的（它的 cpRef #15 仍然亮着，那是来源线索）。对象全堆只有一份，引用两处各存一份：这就是"栈帧隔离"，S3 讲两条线程各有一套栈时也靠它。',
      next: 'bci 1 的 invokevirtual Object.getClass 会把 this 变成它的运行时类。',
      cite: 'javap -c -p java.io.PrintStream（println(String) 的 44 字节 Code、max_stack=2）；JVMS §2.6 栈帧'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 1, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 1, kind: 'java' },
      threads: { upsert: [ printlnFrame(1, [OP_THIS_PS], '#176') ] },
      mt: { classes: [{ name: 'java/io/PrintStream', cp: cps(PK, 176, 176, 'unresolved') }] },
      what: 'bci 1：invokevirtual #176 Object.getClass() —— 栈上已有 this 一格，#176 此刻仍是 unresolved 的符号引用（解析正要由这条指令触发，结果落在下一帧）。',
      why: '第二层的第一条指令就要问"我到底是不是 PrintStream 本尊"。#176 解析到 java/lang/Object.getClass:()Ljava/lang/Class;，pop 1 push 1，栈深不变。',
      next: 'bci 4 的 ldc #10 再压一格 Class，凑成 if_acmpne 要比较的两格。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 1) + '）；JVMS §6.5 invokevirtual'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 4, expect: 'ldc' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 4, kind: 'java' },
      threads: { upsert: [ printlnFrame(4, [OP_CLASS], '#10') ] },
      mt: { classes: [{ name: 'java/io/PrintStream',
            cp: cps(PK, 176, 176, 'resolved').concat(cps(PK, 10, 10, 'unresolved')) }] },
      what: '上一步 bci 1 的 invokevirtual 已把 #176 解析成 Method* 并缓存回常量池（面板上此刻才标 resolved），栈上是它 push 的那 1 格 Class 引用。bci 4 的 ldc #10 即将再压一格 CONSTANT_Class java/io/PrintStream —— #10 本帧仍 unresolved。',
      why: '注意 ldc 引的是 CONSTANT_Class 而不是 String —— JVMS §6.5 允许 ldc 加载类引用，所以 V5 对 ldc 接受的 kind 里 Class 与 String 并列。',
      next: 'bci 6 的 if_acmpne 会把这两格比一下。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 4) + '）；JVMS §6.5 ldc'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 6, expect: 'if_acmpne' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 6, kind: 'java' },
      threads: { upsert: [ printlnFrame(6, [OP_CLASS, OP_LDC_CLASS], null) ] },
      mt: { classes: [{ name: 'java/io/PrintStream', cp: cps(PK, 10, 10, 'resolved') }] },
      what: '★ 类层级保护分支：bci 6 的 if_acmpne 20 比较"运行时类"与"PrintStream.class"，两格引用相等 → 不跳转到 20。上一步 ldc #10 的解析结果（CONSTANT_Class → Klass*）到这一帧才标 resolved。',
      why: 'PrintStream 允许被子类覆写 print/newLine，所以 println 用 `getClass() == PrintStream.class` 做守卫：是本尊就走不加锁的快路，是子类就跳 bci 20 用 monitorenter 把整个对象锁住再调 print+newLine。System.out 是原生 PrintStream，所以本例走快路 —— 分支的对照路径就在这条指令的 jumpTargets 里。',
      next: '落到 bci 9（不跳）：aload_0，准备把 this 再压一次。跳过去的分支本动画不画（三层为限）。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 6) + '）；sources.js 的 jumpTargets{"6":[20]}；JVMS §6.5 if_acmpne'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 9, expect: 'aload_0' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 9, kind: 'java' },
      threads: { upsert: [ printlnFrame(9, [], null) ] },
      what: '不跳，落到 bci 9：if_acmpne 已把两格弹空，操作数栈归零，现在重新 aload_0。',
      why: '分支指令的效果（弹两格、pc 仍顺序推进）落在这一帧，符合规则 F1；这也说明"没跳转"同样是一种执行结果，面板上必须看得见栈被清空了。',
      next: 'bci 10 aload_1 把参数 x 压上，凑齐 valueOf 的调用参数。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 9) + '）；JVMS §2.11.3 分支指令的弹栈'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 10, expect: 'aload_1' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 10, kind: 'java' },
      threads: { upsert: [ printlnFrame(10, [OP_THIS_PS], null) ] },
      what: 'bci 10：aload_1 把局部 slot1 的 x（= String@0x18，和 main 里的 msg 是同一个对象）压上栈。',
      why: '同一个引用在两个栈帧里各存一份 —— 传参是复制引用，不是复制对象。堆面板这一帧完全不动，正是"引用与对象分离"的直观证据。',
      next: 'bci 11 invokestatic String.valueOf(Object)：两格参数已就位。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 10) + '）；JVMS §2.6.2 参数复制'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 11, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 11, kind: 'java' },
      threads: { upsert: [ printlnFrame(11, [OP_THIS_PS, OP_MSG], '#172') ] },
      what: 'bci 11：invokestatic #172 java/lang/String.valueOf(Object) —— 栈上正好两格（this、x）。',
      why: 'valueOf 的 pop 1 push 1 净效果为 0；而且 valueOf(String) 这个重载对已是 String 的实参直接原样返回，不产生新对象（堆不动）。',
      next: 'bci 14 invokevirtual writeln：栈上仍两格，但静态绑定已换成 println 的私有 writeln。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 11) + '）；JVMS §6.5 invokestatic'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 14, expect: 'invokevirtual' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 14, kind: 'java' },
      threads: { upsert: [ printlnFrame(14, [OP_THIS_PS, OP_MSG], '#182') ] },
      mt: { classes: [{ name: 'java/io/PrintStream', cp: cps(PK, 172, 172, 'resolved') }] },
      what: 'bci 14：invokevirtual #182 writeln(String)，pop 两格 push 零格 —— 下一帧将压出第三层栈帧。',
      why: '#182 是 Methodref java/io/PrintStream.writeln:(Ljava/lang/String;)V，private 方法在字节码层面照样走 invokevirtual（javac 的选择），但解析出的 Method* 不参与覆写查找。',
      next: '第三层：writeln 的 monitorenter —— 整个 println 只在这条路上加监视器。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 14) + '）；JVMS §6.5 invokevirtual、§2.11.3 方法描述符'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'writeln:(Ljava/lang/String;)V', bci: 3, expect: 'monitorenter' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'writeln:(Ljava/lang/String;)V', bci: 3, kind: 'java' },
      threads: { upsert: [ writelnFrame(3, [OP_THIS_PS], true) ] },
      what: '第三层：writeln 的 bci 3 是 monitorenter，栈顶就是这一帧要锁的 PrintStream@0x200 —— VM 栈此刻 3 帧。',
      why: 'writeln 开头 `0: aload_0 / 1: dup / 2: astore_2 / 3: monitorenter` 是 javac 为 try 编译出的标准写法：dup 出的那格交给 monitorenter，astore_2 另存一份供 finally 里的 monitorexit 用。锁是 this（不是类对象），所以两条线程同时 println 会在这里排队。',
      next: '锁下面就是 buffer/OutputStreamWriter 与 write(1,…) 系统调用（本动画到这一层为止）。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'writeln:(Ljava/lang/String;)V', 3) + '）；JVMS §6.5 monitorenter、§2.11.3',
      mt: { currentClass: 'java/io/PrintStream', classes: [{ name: 'java/io/PrintStream',
            methods: meths(PK, ['writeln:(Ljava/lang/String;)V']), cp: cps(PK, 182, 182, 'resolved') }] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'os', focus: 'term',
      src: { kind: 'os', cls: 'java/io/PrintStream', note: 'writeln → BufferedWriter/OutputStreamWriter → write(1,…)' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'writeln:(Ljava/lang/String;)V', bci: null, kind: 'native', sym: 'write(1)@libc' },
      term: { put: 'Hello, world\n' },
      what: '★ 往下第三层收口：BufferedWriter.write(s) → newLine() → flushBuffer() → charOut.flushBuffer() → out.flush()，最后 `write(1, "Hello, world\\n", 13) = 13` 落到 fd 1，控制台出现 Hello, world。13 = "Hello, world" 的 12 字节 + 换行 1 字节。',
      why: 'writeln 的 autoFlush 分支（bci 37–48 的 ifeq/getfield out/invokevirtual flush）对 println 一定为真 —— System.out 构造时 autoFlush=true。三层为限：字符编码与缓冲细节按设计文档 §二 明确不画。',
      next: 'monitorexit 释放锁，writeln 返回，栈帧一层层弹回去。',
      cite: 'javap -c -p java.io.PrintStream（writeln 的 37: getfield autoFlush / 41: ifeq 51 / 48: invokevirtual flush）；fd 1 = stdout；facts._provenance.syscallSeq.note 原文就记着 `write(1, "Hello, world\\n", 13) = 13`（并称"是 S1 终点的内核级证据"），过滤规则也写明"fd1|2 的 write 全留" —— 诚实交代一处出入：过滤后的 syscallSeq.startup 数组（476 条）里查不到这条 write，所以它只有 provenance 与字节数两个口径，本帧不引 seq 号',
      evidence: { cmd: 'strace -e trace=write java -Xms64m -Xmx64m -cp /tmp/jvm-facts/classes Hello', out: ['write(1, "Hello, world\\n", 13) = 13'] },
      heap: { used: hu(Math.round(HEAP_USED_END * 0.75)), tlab: { top: A(0x2100) } },
      phys: { upsert: [ { cat: 'GC', reservedKb: (F.nmt && F.nmt.GC && F.nmt.GC.reservedKb) || 62292, committedKb: 62292, note: '写路径上的新对象都落在 Eden，卡表账不变' } ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'writeln:(Ljava/lang/String;)V', bci: 52, expect: 'monitorexit' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'writeln:(Ljava/lang/String;)V', bci: 52, kind: 'java' },
      threads: { upsert: [ writelnFrame(52, [OP_THIS_PS], false) ] },
      what: 'bci 51 的 aload_2 把 try 开头存下的那个引用再压回来，bci 52 的 monitorexit 用它解锁。',
      why: '这就是 dup+astore 那一套的用处：退出监视器的必须是进入时那个对象；异常路径（bci 56–60）再做一次 monitorexit 后 athrow。此处只走正常路径。',
      next: '53: goto 80 → writeln 返回，操作数栈交还给 println。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'writeln:(Ljava/lang/String;)V', 52) + '）；JVMS §6.5 monitorexit、§2.11.3 异常表'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 17, expect: 'goto' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 17, kind: 'java' },
      threads: { upsert: [ printlnFrame(17, [], null) ] },
      what: 'writeln 的帧已弹出，VM 栈回到 2 帧；println 这边 bci 17 的 goto 43 跳过子类分支，直接去 return。',
      why: '快路的最后一步是一个纯粹的 goto —— 它也解释了为什么 sources.js 里 jumpTargets{"17":[43]}：跳转目标必须来自实测表，动画不许自己编。',
      next: 'bci 43：return，把控制权交回 Hello.main。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 17) + '）；sources.js 的 jumpTargets；JVMS §6.5 goto'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.io.PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 43, expect: 'return' },
      pc: { thread: 'main', klass: 'java/io/PrintStream', method: 'println:(Ljava/lang/String;)V', bci: 43, kind: 'java' },
      threads: { upsert: [ printlnFrame(43, [], null) ] },
      what: 'bci 43 的 return：void 方法不弹返回值，只弹整个帧；调用方 main 的操作数栈本来就是空的（两格已被 invokevirtual 消耗）。',
      why: '返回目标 bci=17 就是当初 invoke 之后那条指令 —— 帧里记的 returnBci 就是它，这是"调用-返回"配对在动画里的可见证据。',
      next: '回到 Hello.main 的 bci 10：最后一条指令。',
      cite: 'javap -c -p java.io.PrintStream（' + instrText(PK, 'println:(Ljava/lang/String;)V', 43) + '）；JVMS §2.11.3 return、§6.5 return'
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 10, expect: 'return' },
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 10, kind: 'java' },
      threads: { upsert: [ helloFrame(10, [ARGS, MSG], [], null) ] },
      what: 'main 的第 6 条（最后一条）指令 bci 10：return —— 操作数栈空、局部表两格，行号表说它属于源码 line 5。',
      why: '六条指令到这就是全部：ldc/astore_1/getstatic/aload_1/invokevirtual/return，一条一帧，没有一条是编的（javap 的 Code 表逐条对上，V3 复查过）。',
      next: 'main 帧弹出，launcher 拿到返回值，进入 Shutdown。',
      cite: 'javap -c -p -l Hello.class（' + instrText(HK, 'main:([Ljava/lang/String;)V', 10) + '，LineNumberTable line 5→10）；JVMS §6.5 return',
      evidence: { cmd: 'javap -c -p -l Hello.class', out: [ 'LineNumberTable: line 3: 0, line 4: 3, line 5: 10',
        'LocalVariableTable: 0 args [Ljava/lang/String; / 3 msg Ljava/lang/String;' ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'javaCalls.cpp', note: 'main 帧弹出 → JavaCalls::call 返回' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'JavaCalls::call 返回 launcher' },
      what: 'VM 栈从 1 帧回落到 0 帧：main 的帧被弹出，栈上的两格早已消耗干净，局部表随帧一起失效。',
      why: '"栈从 1 帧涨到 4 帧再回落到 0"这条曲线在本阶段可数：main(1) → println(2) → writeln(3)，加上反射入口那一层；返回时逐帧弹。堆不回收，used 停在实测的 ' + HEAP_USED_END + 'B（Eden ' + (POOL['G1 Eden Space'] ? POOL['G1 Eden Space'].usedB : 1048576) + ' + Old ' + (POOL['G1 Old Gen'] ? POOL['G1 Old Gen'].usedB : 970752) + '）。',
      next: 'JNI 退回 C++：JNI_CreateJavaVM 的调用者（JLI_Launch）拿到退出码。',
      cite: 'JVMS §2.5.2 虚拟机栈；facts.pools（G1 Eden/Old 的 usedB）',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'JavaThread::exit（0 帧）' },
        frames: [], nativeFrames: [ { sym: 'JavaCalls::call_virtual（已返回）', lib: 'libjvm.so', off: 0x007d4a20 } ] }] },
      heap: { used: hu(HEAP_USED_END) }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'jni.cpp', note: 'JNI_DestroyJavaVM → VMRuntime::exit_vm' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'jni_DestroyJavaVM@libjvm.so' },
      what: 'Shutdown 序列：DetachCurrentThread → 跑 shutdown hook（本程序没注册）→ VM Thread 请求安全点 → 各线程停在 _thread_blocked。',
      why: 'System.exit 与 main 正常返回都走同一条 exit_vm 路径；区别只是退出码。这里没有异常，所以异常表与 athrow 分支都不出现（设计文档 §十一 明确不展开）。',
      next: '最后一步：os::exit → _exit(0)，内核回收整个地址空间。',
      cite: 'JVMS §5.2（启动）与 §5.7（退出）；vmRuntime.cpp 的 exit_vm；facts.threads（21 条线程挂住时的终值）',
      threads: { upsert: [ { tid: 'main', state: 'TERMINATED',
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'JavaThread::exit' },
        frames: [], nativeFrames: [ { sym: 'jni_DestroyJavaVM', lib: 'libjvm.so', off: 0x007d4a20 } ] }, R.threads[1] ] }
    },
    {
      scene: 'startup', phase: 'runhello', tag: 'inferred', layer: 'os', focus: 'term',
      src: { kind: 'os', cls: null, note: 'exit_group(0)：内核回收地址空间' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'exit_group(0)@kernel' },
      maps: { highlight: '[stack]' },
      what: '终点：`exit_group(0)`。Tab2 此刻画的是 45 段教学子集，而实测整张 `maps` 表有 213 段（libjvm/镜像/堆/Metaspace/Class Space/21 条线程栈）—— 退出时全部由内核一次性 unmap，控制台停在 `Hello, world`。',
      why: '收尾帧按规则 F1 用 src.kind:\'os\'，不再指向指令；堆、方法区、地址空间同时消失，但 term 只追加不回退，所以回看每一帧控制台都在。',
      next: '下一场景（S2 Shapes）从「JVM 已就绪」的锚点重新起步。',
      cite: 'facts.proc.maps（213 段实测）+ facts.proc.rollup（rssKb=' + (F.proc && F.proc.rollup && F.proc.rollup.rssKb) + '）；strace 的 exit_group',
      evidence: { cmd: 'strace -f -e trace=exit_group java -Xms64m -Xmx64m Hello', out: ['exit_group(0) = ?'] }
    }
  );

  // 兜底（V9 规则 8）：每一帧的 heap.used 都不许低于 bootstrap 末帧的水位（锚点自身除外）。
  S.slice(MY_FIRST + 1).forEach(function (f) {
    if (f.heap && f.heap.used !== undefined) f.heap.used = hu(f.heap.used);
  });
})();
