// 阶段 bootstrap（目标 22 帧 / 步 46–67）：mmap lib/modules → Object 的 ClassFile 解析 →
// InstanceKlass 落进 Class Space → String/Class/System/Thread/PrintStream → 建 main 线程 →
// System.<clinit>（逐条）→ setOut0（native）→ 堆上第一个 PrintStream → VM.init 收尾。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R = JVM.READY;
  var H = JVM.HEAP;
  var A = JVM.heapAddr;
  var F = JVM.FACTS || {};
  var SRC = JVM.SOURCES || {};
  var MOD = F.modules || {};
  var ATI = (F.threads && F.threads.atMain && F.threads.atMain[0]) || {};
  var POOL = {};
  (F.pools || []).forEach(function (p) { POOL[p.name] = p; });

  // ---- 数据全部从 sources.js / facts.js 取，帧里不手打字节码与常量池文本 ----
  function cfile(key) { return (SRC[key] && SRC[key].classFile) || {}; }
  var ACC = [[0x0001, 'ACC_PUBLIC'], [0x0010, 'ACC_FINAL'], [0x0020, 'ACC_SUPER'],
             [0x0040, 'ACC_INTERFACE'], [0x0200, 'ACC_ACCOUNTS'], [0x0400, 'ACC_ABSTRACT']];
  function acc(n) { var out = [], i; for (i = 0; i < ACC.length; i++) if (n & ACC[i][0]) out.push(ACC[i][1]); return out.join(' '); }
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
      if (k) out.push({ name: k.name, desc: k.descriptor, flags: k.flags, codeLen: k.native ? null : k.codeLength,
                        maxStack: k.maxStack, maxLocals: k.maxLocals });
    }
    return out;
  }
  function flds(key, n) {
    var list = (SRC[key] && SRC[key].fields) || [], out = [], i;
    for (i = 0; i < Math.min(n === undefined ? list.length : n, list.length); i++)
      out.push({ name: list[i].name, sig: list[i].sig, flags: list[i].flags });
    return out;
  }
  // 一个类的 ClassFile 头 + 若干 CP 段（mt.classes 的一格）。cpFrom2/cpTo2 给第二段落（如 in/out/err 那一段）。
  function klassHead(key, name, cpFrom, cpTo, state, methodNames, fieldN, cpFrom2, cpTo2) {
    var cf = cfile(key);
    return { name: name, classBytes: cf.bytes, magic: '0xCAFEBABE', minor: cf.minor, major: cf.major,
             access: cf.access, flags: acc(cf.access), thisClass: cf.thisClass, superClass: cf.superClass,
             interfacesCount: cf.interfacesCount, fieldsCount: cf.fieldsCount, methodsCount: cf.methodsCount,
             attributesCount: cf.attributesCount, cpCount: cf.cpCount || ((SRC[key] || {}).cp || []).length,
             fields: flds(key, fieldN), methods: meths(key, methodNames || []),
             cp: cps(key, cpFrom, cpTo, state).concat(cpFrom2 ? cps(key, cpFrom2, cpTo2, state) : []) };
  }

  function threadObj240(addr, w) {
    var o = w || {};
    return { addr: addr, cls: 'java/lang/Thread', size: 240, gen: o.gen || 'young', byStep: o.byStep, layout: [
      { off: 0, sz: 8, name: 'markWord', val: o.mark || '0x0000000000000001（unlocked, age 0 —— 推演：jol 四个样本同型，Thread 段未采到）' },
      { off: 8, sz: 4, name: 'compressed klass', val: o.klass || '0x…（未采到：jol 的 Thread 段截断在 @Contended 处）' },
      { off: 12, sz: 4, name: 'priority', val: o.priority || '5' },
      { off: 16, sz: 8, name: 'eetop', val: o.eetop || 'null ← Java 线程对象还不是线程' },
      { off: 24, sz: 8, name: 'stackSize', val: o.stackSize || '0（沿用 -Xss 1024KB）' },
      { off: 32, sz: 8, name: 'tid', val: o.tid || '还没发号' },
      { off: 40, sz: 4, name: 'threadStatus', val: o.status || '1（NEW）' },
      { off: 44, sz: 1, name: 'daemon', val: o.daemon || '0' },
      { off: 45, sz: 1, name: 'interrupted', val: '0' },
      { off: 46, sz: 1, name: 'stillborn', val: '0' },
      { off: 47, sz: 1, name: 'alignment gap', val: '—' },
      { off: 48, sz: 4, name: 'name', val: o.name ? 'String "' + o.name + '"' : 'String "main"' },
      { off: 52, sz: 4, name: 'target', val: o.target || 'null' },
      { off: 56, sz: 4, name: 'group', val: 'ThreadGroup@0x…' },
      { off: 60, sz: 4, name: 'contextClassLoader', val: o.loader || 'null（bootstrap）' },
      { off: 64, sz: 4, name: 'inheritedAccessControlContext', val: 'ACC@0x…' },
      { off: 68, sz: 4, name: 'threadLocals', val: o.locals || 'null' },
      { off: 72, sz: 4, name: 'inheritableThreadLocals', val: 'null' },
      { off: 76, sz: 4, name: 'parkBlocker', val: 'null' },
      { off: 80, sz: 4, name: 'blocker', val: o.blocker || 'null' },
      { off: 84, sz: 4, name: 'blockerLock', val: 'Object@0x…' },
      { off: 88, sz: 4, name: 'uncaughtExceptionHandler', val: 'null' },
      { off: 92, sz: 4, name: 'alignment gap', val: '—' },
      { off: 96, sz: 128, name: '@Contended("tlr") 防伪共享填充', val: '—' },
      { off: 224, sz: 8, name: 'threadLocalRandomSeed', val: '0' },
      { off: 232, sz: 4, name: 'threadLocalRandomProbe', val: '0' },
      { off: 236, sz: 4, name: 'threadLocalRandomSecondarySeed', val: '0' } ] };
  }
  JVM.threadObj240 = threadObj240;

  // String 的字段偏移一律按 facts._provenance.objSizes.out 的 jol 原文：
  //   off 12 int hash / off 16 byte coder / off 17 boolean hashIsZero / 18-19 padding / off 20 byte[] value
  // （P0 把这一格统一到过 scenes.js 的旧抄本 value@12/hash@16/coder@20，那是倒过来的，本轮改回实测序）。
  var MAIN_STRING = { addr: A(0x3b0), cls: 'java/lang/String', size: 24, gen: 'old', byStep: 67, layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 同型推演：jol 的样本是 "Hello, world" 那一枚）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x0000ec10（jol 实测 java.lang.String 的 klass id，逐类常量）' },
    { off: 12, sz: 4, name: 'hash', val: '0 (未算)' },
    { off: 16, sz: 2, name: 'coder + hashIsZero', val: '0 (LATIN1) + false' },
    { off: 18, sz: 2, name: 'alignment gap', val: '—' },
    { off: 20, sz: 4, name: 'value', val: 'byte[]@0x3d8' } ] };
  JVM.MAIN_STRING = MAIN_STRING;

  JVM.BASE_OBJS = R.objs.map(function (o) {
    if (o.cls === 'java/lang/Thread') {
      return threadObj240(A(0x2c0), { gen: 'old', name: 'main', tid: '1', byStep: 67, status: '1（RUNNABLE）',
        eetop: '0x…4a0210（已回填）', target: 'null（main 没有 Runnable）' });
    }
    if (o.addr === A(0x3b0)) return MAIN_STRING;
    return o;
  });
  JVM.SEGS.ready = JVM.SEGS.ready || R.mappings;
  var B = JVM.BASE_OBJS;
  // 主线程栈：facts.proc.maps 里 thread (anon) rw-p 有 19 条，面板按 name#perm 只能留一条代表，
  // 这里取第 3 条（前两条被 meminit 用作 VM Thread / GC Thread#0）。段名一律用实测名，V6 才回查得到。
  var MAIN_STACK = JVM.seg('thread (anon)', 'thread (anon)', 'rw-p', { nth: 2, nmt: 'Thread' });
  JVM.BOOT_EXTRA_SEGS = [MAIN_STACK];

  // 锚点必须是全量帧（规则 2 + V10）：把上一阶段末帧还活着的世界整个接着画，再叠本阶段的起点。
  var PREV = S.length ? JVM.buildState(S, S.length - 1) : null;
  var U0 = (PREV && PREV.heap && PREV.heap.used) || 0;
  function hu(n) { return Math.max(n, U0 + 4096); }          // 堆用量只增（规则 8 / V9）
  function withThread(list, item) {                           // 按 tid 覆盖，别在锚点里 push 出两条同名线程
    var out = (list || []).slice(), i;
    for (i = 0; i < out.length; i++) if (out[i].tid === item.tid) { out[i] = Object.assign({}, out[i], item); return out; }
    out.push(item);
    return out;
  }

  // java.lang.System.<clinit> 的栈帧（JVMS §2.11 实测栈深：bci 0/3/7/11 → 0 格，4/8/12 → 1 格）
  function sysFrame(bci, operands, cpRef) {
    return { tid: 'main', state: 'RUNNABLE',
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: bci, kind: 'java' },
      frames: [{ klass: 'java/lang/System', method: '<clinit>', bci: bci, locals: [], operands: operands,
                 returnBci: null, cpRef: cpRef, monitored: false }] };
  }
  var LAUNCHER0 = { tid: 'launcher', name: 'java (launcher)', kind: 'native', state: 'RUNNABLE',
    stackBase: 0x7FFCCD0FD000, stackKb: 132,
    pc: { thread: 'launcher', klass: null, method: 'system_initialize', bci: null, kind: 'native', sym: 'system_initialize@libjvm.so' },
    frames: [], nativeFrames: [ { sym: 'SystemDictionary::resolve_pre_order', lib: 'libjvm.so', off: 0x007d4a20 } ] };
  // 实测 G1 Eden usedB（facts.pools）：bootstrap 末帧的堆水位
  var EDEN = POOL['G1 Eden Space'] ? POOL['G1 Eden Space'].usedB : 1048576;
  var MY_FIRST = S.length;

  S.push(
    {
      scene: 'startup', phase: 'bootstrap', anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'systemDictionary.cpp', note: 'SystemDictionary::initialize' },
      pc: { thread: 'launcher', klass: null, method: 'system_initialize', bci: null, kind: 'native', sym: 'system_initialize@libjvm.so' },
      currentThread: 'launcher', threads: { upsert: withThread(PREV ? PREV.threads : R.threads.slice(1), LAUNCHER0) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: H.base + 0x1000, end: H.base + 0x100000 }, used: U0, upsert: PREV ? PREV.heap.objs : [] },
      mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0, currentClass: null, classes: [] },
      maps: { base: JVM.MAPS_BASE, upsert: PREV ? PREV.maps.mappings : JVM.SEGS.ready },
      phys: { upsert: PREV ? PREV.phys.bars : R.bars.slice(2, 9) },
      term: { lines: [''] },
      what: '进入系统字典：内存子系统已就绪，开始从 jimage 里读第一个 class 的字节。',
      why: 'bootstrap 阶段跑在 launcher 那个 native 线程上（还没有能跑 Java 方法的 JavaThread），所以 currentThread 仍是 launcher —— 顶栏 Java 口径此刻是空的，只有 OS 与 HotSpot 视角在动。锚点把上一阶段末帧的线程/段/对象整套接着画，漏一项 V10 就红。',
      next: 'mmap lib/modules（jimage 镜像），然后解析 java.lang.Object 的 ClassFile。',
      cite: 'JVMS §5.3.1 启动；systemDictionary.cpp 的 initialize / resolve_pre_order',
      evidence: { cmd: 'jcmd <pid> VM.native_memory summary', out: ['  Class (reserved=1048696KB, committed=248KB)', '    (classes #930)', '    (  instance classes #813, array classes #117)'] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'mmap lib/modules' },
      pc: { thread: 'launcher', klass: null, method: 'jimage::mmap', bci: null, kind: 'native', sym: 'jimage_file::open+mmap@libjimage.so' },
      what: '把运行时镜像 $JAVA/lib/modules 以共享只读方式 mmap 进来 —— 字节码不是从 .class 文件读的，是从这一个 jimage 里读的。',
      why: '实测 strace：openat("…/lib/modules", O_RDONLY)=3 紧接 mmap(NULL, 128901124, PROT_READ, MAP_SHARED, 3, 0)，maps 里那一行的 perm 是 r--s（文件共享映射，页可与其他 java 进程共用，所以不算 JVM 自己提交的内存）。',
      next: '读 jimage 的头与目录，才知道 29482 个资源各在镜像的哪一段。',
      cite: 'facts.modules（sizeBytes=128901124）；facts.proc.maps 的 modules#r--s 125884KB；facts.syscallSeq.startup seq 71/72',
      maps: { highlight: 'modules' },
      phys: { upsert: [ { cat: 'Module', reservedKb: (F.nmt && F.nmt.Module && F.nmt.Module.reservedKb) || 14, committedKb: 14, note: 'NMT 只记 jimage 索引，映射本身不记账' } ] },
      evidence: { cmd: 'strace -e mmap,openat java -Xms64m -Xmx64m Hello', out: [
        '71 openat(AT_FDCWD, "/usr/lib/jvm/java-17-openjdk-amd64/lib/modules", O_RDONLY) = 3',
        '72 mmap(NULL, 128901124, PROT_READ, MAP_SHARED, 3, 0) = 0x716748400000'] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'imageFile.cpp', note: 'jimage_file::validate_header / index 目录' },
      pc: { thread: 'launcher', klass: null, method: 'jimage::header_limit', bci: null, kind: 'native', sym: 'jimage_file::validate_header@libjimage.so' },
      what: 'jimage 头落位：magic ' + (MOD.headerMagic || 'dadafeca') + '、version ' + (MOD.version || '1.0') + '、resource count ' + (MOD.entryCount || 29482) + '，' + (MOD.moduleCount || 70) + ' 个模块的目录全在这 125884KB 里。',
      why: 'magic 是文件头 4 字节按小端读出来的 dadafeca（u32 = 0xcafedada）——设计文档里猜的 0x0b1f… 不对，以 facts.modules 实测为准。Locations 608727B / Strings 646815B / Index 1491426B，索引本身只占镜像的 1% 左右；而解析这个格式的库只有 12KB（maps 里的 libjimage.so#r-xp），Tab2 在这一帧多出一格。',
      next: 'SystemDictionary::resolve_pre_order("java/lang/Object")：按目录定位 /modules/java.base/java/lang/Object.class。',
      cite: 'facts.modules（headerHex、jimageInfo、jimageListLines=27364）；jimage info / xxd -l 64；facts.proc.maps 的 libjimage.so#r-xp',
      maps: { upsert: [ JVM.seg('libjimage.so', 'libjimage.so', 'r-xp') ], highlight: 'libjimage.so' },
      evidence: { cmd: 'jimage info $JAVA/lib/modules', out: [
        '  Major Version: 1   Minor Version: 0   Flags: 0',
        '  Resource Count: 29482   Locations Size: 608727   Strings Size: 646815   Index Size: 1491426'] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'systemDictionary.cpp', note: 'resolve_pre_order → ClassFileParser::run' },
      pc: { thread: 'launcher', klass: 'java/lang/Object', method: null, bci: null, kind: 'vm', sym: 'SystemDictionary::resolve_pre_order' },
      what: '解析第一个类：从镜像里取出 java/lang/Object.class 的 ' + (cfile('java.lang.Object').bytes || 1895) + ' 字节，交给 ClassFileParser 逐段读。',
      why: 'pre_order 是"先父后子"：任何类都要先把它的父类链拉完，而所有链都止于 java.lang.Object —— 所以它必定是 JVM 里第一个进字典的类。',
      next: '读 ClassFile 头部：magic / version / CP 计数 / this_class / 方法表与字段表。',
      cite: 'JVMS §5.3.5 创建实例；sources.js 的 java.lang.Object.classFile.bytes = ' + (cfile('java.lang.Object').bytes || 1895),
      maps: { highlight: 'modules' }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'parse_class_file_header' },
      pc: { thread: 'launcher', klass: 'java/lang/Object', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_class_file_header' },
      what: 'Object 的 ClassFile 头部：' + (cfile('java.lang.Object').magic || 0xCAFEBABE).toString(16).toUpperCase() + ' → 改写为 0xCAFEBABE、minor ' + cfile('java.lang.Object').minor + ' / major ' + cfile('java.lang.Object').major + '、access 0x' + cfile('java.lang.Object').access.toString(16) + '、this_class #' + cfile('java.lang.Object').thisClass + '、super_class #' + cfile('java.lang.Object').superClass + '。',
      why: 'major 61 = JDK 17 的 class 版本（本项目全链路的口径前提）；super_class = #0 是 java.lang.Object 独有的写法 —— 它没有父类，类层级树在这里到底。',
      next: '常量池 90 项逐项落位，然后读方法表 12 项。',
      cite: 'JVMS §4.1 / §4.4；javap -v java.lang.Object（sources.js 的 classFile 字段）',
      mt: { loadedCount: 1, metaspaceUsedKb: 8, classSpaceUsedKb: 4, currentClass: 'java/lang/Object',
            classes: [ klassHead('java.lang.Object', 'java/lang/Object', 1, 6, 'unresolved', ['<init>:()V']) ] },
      heap: { used: 16384 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'parse_constant_pool + parse_methods' },
      pc: { thread: 'launcher', klass: 'java/lang/Object', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_method' },
      what: 'CP 90 项读完（#1 Class StringBuilder、#7 Methodref getClass、#8 Class Object…），字段表 ' + cfile('java.lang.Object').fieldsCount + ' 项、方法表 ' + cfile('java.lang.Object').methodsCount + ' 项、属性表 ' + cfile('java.lang.Object').attributesCount + ' 项。',
      why: '常量池是一个类的"符号表"，条目数由 u2 constant_pool_count - 1 决定；Object 一个字段都不声明、12 个方法里有 6 个带 ACC_NATIVE（getClass() / hashCode() / clone() / notify() / notifyAll() / wait(long)），这正是"方法表里有 ACC_NATIVE 就没有 Code 属性"的样本。别把 registerNatives 算进来 —— JDK 17 的 java.lang.Object 没有这个方法，它是 java.lang.System 的 #637（下一阶段那条 invokestatic 引的就是它）。',
      next: '由 ClassFile 造出 InstanceKlass，落进 Compressed Class Space。',
      cite: 'javap -v java.lang.Object；JVMS §4.4 常量池项、§4.6 方法表；facts.flags.CompressedClassSpaceSize=1073741824',
      evidence: { cmd: 'javap -v -p -l java.lang.Object | grep -c ACC_NATIVE', out: ['6'] },
      mt: { classes: [{ name: 'java/lang/Object', cp: cps('java.lang.Object', 7, 12, 'unresolved') }] },
      heap: { used: 24576 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'instanceKlass.cpp', note: 'InstanceKlass 分配进 Class Space' },
      pc: { thread: 'launcher', klass: 'java/lang/Object', method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::allocate_instance_klass' },
      what: 'InstanceKlass + 运行时常量池（ConstantPool）落到 Metaspace / Class Space 的那两条 rw-p 段里 —— 类元数据不在堆上。',
      why: 'JDK 17 没有永久代：Class 的元数据在 Native Memory 的 Class 区（实测 maps 有 class (anon) rw-p 64K 已提交 + 1048256K ---p 预留），只有 java.lang.Class 这个 Java 侧句柄在堆上。',
      next: '给 Object 建第一个 java.lang.Class 对象 —— 堆在这一帧第一次被用。',
      cite: 'facts.proc.maps 的 class (anon) 段；facts.nmt.Class（classSpaceUsedKb=' + (F.nmt && F.nmt.Class && F.nmt.Class.classSpaceUsedKb) + '，终值）；JVMS §2.5.4',
      maps: { highlight: 'class (anon)' },
      mt: { metaspaceUsedKb: 16, classSpaceUsedKb: 8, classes: [{ name: 'java/lang/Object', klassAddress: '0x00000d68（jol 实测 compressed klass）' }] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'systemDictionary.cpp', note: 'java.lang.Class 对象进堆' },
      pc: { thread: 'launcher', klass: 'java/lang/Class', method: null, bci: null, kind: 'vm', sym: 'SystemDictionary::initialize' },
      what: '堆上第一个对象出现：java.lang.Class（' + B[5].size + 'B @0x' + (B[5].addr - H.base).toString(16) + '），它的 klass 字段指回刚建好的 InstanceKlass。',
      why: 'InstanceKlass 是 C++ 侧的实现，java.lang.Class 是它在 Java 侧的镜像 —— 两者一对一，反射拿到的就是这个对象。地址按 8 字节对齐（facts.flags.ObjectAlignmentInBytes=' + (F.flags && F.flags.ObjectAlignmentInBytes) + '）。',
      next: '沿着 Object 往上：String / Class / System / Thread 四个必载类进字典。',
      cite: 'JVMS §2.7（对象的表示）；facts.objSizes.java/lang/Object=16（对齐 8B → 头 12B + 4B gap）',
      heap: { used: 49152, tlab: { top: A(0x1040) }, upsert: [ Object.assign({}, B[5], { byStep: 53 }) ] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'systemDictionary.cpp', note: 'resolve_class（String/Class/System/Thread）' },
      pc: { thread: 'launcher', klass: 'java/lang/System', method: null, bci: null, kind: 'vm', sym: 'SystemDictionary::resolve_class' },
      what: 'String / Class / System / Thread 四个必载类进字典，运行时常量池挂在 Metaspace 的 ConstantPool 上。',
      why: 'JDK 17 没有永久代：类元数据与运行时常量池在 Native Memory 的 Class Space 里，字符串常量池在堆里（设计文档 §三 选型 1）。接下来四帧把每个类的实测尺寸摊开。',
      next: '逐个看它们的 ClassFile 头：先是 java.lang.String。',
      cite: 'JVMS §2.5.4 / §5.4.3；facts.nmt.Class',
      mt: { loadedCount: 132, metaspaceUsedKb: 48, classSpaceUsedKb: 24, currentClass: 'java/lang/System',
            classes: [R.classes[1], R.classes[2], R.classes[3]] },
      heap: { used: 98304 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'java.lang.String 的 ClassFile' },
      pc: { thread: 'launcher', klass: 'java/lang/String', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
      what: 'java.lang.String：' + cfile('java.lang.String').bytes + 'B、CP ' + (SRC['java.lang.String'] || { cp: [] }).cp.length + ' 项、this_class #' + cfile('java.lang.String').thisClass + ' super #' + cfile('java.lang.String').superClass + '、接口 ' + cfile('java.lang.String').interfacesCount + ' 个、字段 ' + cfile('java.lang.String').fieldsCount + ' 个、方法 ' + cfile('java.lang.String').methodsCount + ' 个。',
      why: '字段表前三项就是 JDK 9+ 的紧凑字符串：value:[B + coder:B + hash:I —— 字符串内容是一个 byte[]，不是 char[]。这决定了后面 ldc 之后堆上为什么是 String + byte[12] 两个对象。',
      next: 'java.lang.Thread：' + cfile('java.lang.Thread').bytes + 'B。',
      cite: 'javap -v java.lang.String（sources.js 烘的 classFile/fields）；JVMS §4.5 字段表',
      mt: { loadedCount: 168, metaspaceUsedKb: 72, classSpaceUsedKb: 32, currentClass: 'java/lang/String',
            classes: [ klassHead('java.lang.String', 'java/lang/String', 1, 12, 'unresolved', ['valueOf:(Ljava/lang/Object;)Ljava/lang/String;'], 4) ] },
      heap: { used: 147456 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'java.lang.Thread 的 ClassFile' },
      pc: { thread: 'launcher', klass: 'java/lang/Thread', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
      what: 'java.lang.Thread：' + cfile('java.lang.Thread').bytes + 'B、CP ' + (SRC['java.lang.Thread'] || { cp: [] }).cp.length + ' 项、字段 ' + cfile('java.lang.Thread').fieldsCount + ' 个、方法 ' + cfile('java.lang.Thread').methodsCount + ' 个，实现了 ' + cfile('java.lang.Thread').interfacesCount + ' 个接口（Runnable）。',
      why: '字段表里 eetop:J 与 tid:J 是关键：Java 侧的 Thread 对象只存一个指向 C++ JavaThread 的裸指针，二者一对一但生命周期不同步 —— S3 整场都在讲这条缝。',
      next: 'java.lang.System：' + cfile('java.lang.System').bytes + 'B，它的 <clinit> 马上要跑。',
      cite: 'javap -v java.lang.Thread；facts.objSizes.java/lang/Thread=240（jol 实测实例大小）',
      mt: { loadedCount: 205, metaspaceUsedKb: 96, classSpaceUsedKb: 40, currentClass: 'java/lang/Thread',
            classes: [ klassHead('java.lang.Thread', 'java/lang/Thread', 1, 12, 'unresolved', ['start:()V', 'start0:()V', 'run:()V', 'join:(J)V'], 7) ] },
      heap: { used: 229376 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'java.lang.System 的 ClassFile' },
      pc: { thread: 'launcher', klass: 'java/lang/System', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
      what: 'java.lang.System：' + cfile('java.lang.System').bytes + 'B、CP ' + (SRC['java.lang.System'] || { cp: [] }).cp.length + ' 项、字段 ' + cfile('java.lang.System').fieldsCount + ' 个、方法 ' + cfile('java.lang.System').methodsCount + ' 个；in/out/err 三个 static final 字段就在字段表最前三格。',
      why: '"static final"在这里只是"不能被 Java 侧改写"，native 的 setOut0 走的是字段直接写入口 —— 所以 out 能先被 <clinit> 置成 null、再由 C++ 填上真值。',
      next: 'java.io.PrintStream：out 字段的类型，' + cfile('java.io.PrintStream').bytes + 'B。',
      cite: 'javap -v java.lang.System；JVMS §4.5 字段表 / §5.5 初始化',
      mt: { loadedCount: 336, metaspaceUsedKb: 128, classSpaceUsedKb: 48, currentClass: 'java/lang/System',
            classes: [ klassHead('java.lang.System', 'java/lang/System', 1, 12, 'unresolved', ['<clinit>:()V', 'setOut0:(Ljava/io/PrintStream;)V', 'loadLibrary:(Ljava/lang/String;)V'], 3, 637, 641) ] },
      heap: { used: 311296 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'cpp', cls: 'classFileParser.cpp', note: 'java.io.PrintStream 的 ClassFile' },
      pc: { thread: 'launcher', klass: 'java/io/PrintStream', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
      what: 'java.io.PrintStream：' + cfile('java.io.PrintStream').bytes + 'B、CP ' + (SRC['java.io.PrintStream'] || { cp: [] }).cp.length + ' 项、接口 ' + cfile('java.io.PrintStream').interfacesCount + ' 个、字段 ' + cfile('java.io.PrintStream').fieldsCount + ' 个、方法 ' + cfile('java.io.PrintStream').methodsCount + ' 个（println 有 10 个重载）。',
      why: '字段表里的 textOut:Ljava/io/BufferedWriter; 与 charOut:Ljava/io/OutputStreamWriter; 就是 runhello 末尾要往下走的两层；autoFlush:Z 决定 writeln 结尾那次 flush 是否发生（System.out 是 autoFlush=true）。',
      next: '字典规模收个尾：Symbol 区与字符串表也长起来了。',
      cite: 'javap -v -p java.io.PrintStream（sources.js 烘的 345 项 CP / 58 个方法）；JVMS §4.1',
      mt: { loadedCount: 412, metaspaceUsedKb: 152, classSpaceUsedKb: 56, currentClass: 'java/io/PrintStream',
            classes: [ klassHead('java.io.PrintStream', 'java/io/PrintStream', 1, 12, 'unresolved',
                     ['println:(Ljava/lang/String;)V', 'writeln:(Ljava/lang/String;)V', 'print:(Ljava/lang/String;)V', 'newLine:()V', 'flush:()V', 'ensureOpen:()V'], 6, 172, 183) ] },
      heap: { used: 425984 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'symbolTable.cpp', note: 'SymbolTable / StringTable' },
      pc: { thread: 'launcher', klass: null, method: 'bootstrap_classlist', bci: null, kind: 'vm', sym: 'SystemDictionary::define_instance_klass' },
      what: '已加载类 ' + 412 + ' 个：类名字符串进 Symbol 区（NMT ' + ((F.nmt && F.nmt.Symbol && F.nmt.Symbol.committedKb) || 1177) + 'KB，终值），interned 字符串进堆上的 StringTable（大小 ' + (F.flags && F.flags.StringTableSize) + '）。',
      why: 'SymbolTable 在 Metaspace 里、StringTable 在堆里，两件事经常被混为"常量池"：前者是类名/方法名的 char*，后者才是 String 对象。设计文档 §七 里那个 60013 是 Windows 侧的旧值，Linux 实测为 65536。',
      next: '给 main 建它的 JavaThread —— 引导代码要有一条能跑 Java 方法的线程。',
      cite: 'facts.flags.StringTableSize=65536；facts.nmt.Symbol / facts.nmt.Class（classes #930 是挂住时的终值）',
      phys: { upsert: [ { cat: 'Class (Metaspace)', reservedKb: (F.nmt && F.nmt.Class && F.nmt.Class.reservedKb) || 1048696, committedKb: 220, note: '类元数据随字典增长' } ] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'thread.cpp', note: 'Threads::create_vm → JavaThread("main")' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'JavaThread::JavaThread（primordial）' },
      currentThread: 'main',
      what: 'launcher 那条原生线程被套上 JavaThread 外壳，成为 main（threadNo #' + (ATI.threadNo || 1) + '）：os_prid ' + (ATI.nid || '0x16488') + '、JavaThread 地址 ' + (ATI.tid || '0x00007239b401b310') + '、栈 ' + (ATI.stackLo || '0x…300000') + '–' + (ATI.stackHi || '0x…400000') + '（' + (ATI.stackKb || 1024) + 'KB）。',
      why: 'main 不是新起的线程：它是 primordial thread 换了身份。此刻起顶栏的 Java 口径（PC / 栈 / 局部表）才有东西可画，所以 currentThread 从 launcher 切到 main。',
      next: 'System.<clinit>() 被 VM 直接调起 —— 第一条真正的 Java 指令。',
      cite: 'facts.threads.atMain[0]（jcmd Thread.print）；facts.flags.ThreadStackSize=1024；JVMS §2.1',
      threads: { upsert: [ { tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE', stackBase: 0x7239BB400000, stackKb: ATI.stackKb || 1024,
                             pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'JavaThread（primordial，刚套上外壳）' },
                             frames: [], nativeFrames: [ { sym: 'JNI_CreateJavaVM', lib: 'libjvm.so', off: 0x006a12f0 } ] }, R.threads[1], R.threads[2] ] },
      maps: { upsert: [MAIN_STACK], highlight: 'thread (anon)' },
      phys: { upsert: [ { cat: 'Thread', reservedKb: (F.nmt && F.nmt.Thread && F.nmt.Thread.reservedKb) || 21558, committedKb: 72, note: '每条线程一段栈：' + ((F.nmt && F.nmt.Thread && F.nmt.Thread.count) || 21) + ' 条为挂住时的终值' } ] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: '<clinit>', bci: 0, expect: 'invokestatic' },
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: 0, kind: 'java' },
      threads: { upsert: [ sysFrame(0, [], '#637') ] },
      mt: { currentClass: 'java/lang/System' },
      what: 'System.<clinit> 的第一条指令：invokestatic #637 registerNatives()。操作数栈此刻是空的。',
      why: '解释器按 #637 去运行时常量池取 Method*，这是本动画第一条真正的 Java 指令；#637 是 Methodref java/lang/System.registerNatives:()V，静态方法不带 this，所以 pop 0 格 push 0 格 —— 栈深保持 0（JVMS §2.11 可直接反证，verify 的 V4 就是这么复算的）。',
      next: 'registerNatives 把 System 的 30 多个 native 方法绑到 JVM_* 实现上，然后返回 bci 3。',
      cite: 'javap -c -p -l java.lang.System（0: invokestatic #637）；JVMS §6.5 invokestatic',
      evidence: { cmd: 'javap -c -p java.lang.System | sed -n "/static {}/,+8p"', out: [
        '  0: invokestatic  #637  // Method registerNatives:()V',
        '  3: aconst_null', '  4: putstatic     #640  // Field in:Ljava/io/InputStream;'] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'java/lang/System', method: 'registerNatives', note: 'JVM_registerNatives → 方法表填充' },
      pc: { thread: 'main', klass: 'java/lang/System', method: 'registerNatives', bci: null, kind: 'native', sym: 'System::register_natives@libjvm.so' },
      what: '进入 native：registerNatives 把 System 声明的那批 native 方法（setIn0/setOut0/setErr0/arraycopy/currentTimeMillis/…）逐个写进 Method* 的 entry_point。',
      why: '这一步之后，"有 ACC_NATIVE 但没有 Code 属性"的方法才有了可跳的入口；解释器遇到它们时不再报 UnsatisfiedLinkError。帧的 operands 保持空 —— native 内部不改变 Java 栈。',
      next: '回到字节码 bci 3：aconst_null，准备把 System.in 先写成 null。',
      cite: 'JVMS §2.11 类链接的解析步骤；system.cpp 的 register_natives；facts.jniTable（函数表索引由 jni.h 数出来）',
      threads: { upsert: [ { tid: 'main', state: 'NATIVE',
        pc: { thread: 'main', klass: 'java/lang/System', method: 'registerNatives', bci: null, kind: 'native', sym: 'System::register_natives@libjvm.so' },
        frames: [{ klass: 'java/lang/System', method: '<clinit>', bci: 0, locals: [], operands: [], returnBci: null, cpRef: '#637', monitored: false }],
        nativeFrames: [ { sym: 'System::register_natives', lib: 'libjvm.so', off: 0x007d4a20 } ] } ] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: '<clinit>', bci: 3, expect: 'aconst_null' },
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: 3, kind: 'java' },
      threads: { upsert: [ sysFrame(3, [], null) ] },
      mt: { currentClass: 'java/lang/System' },
      what: 'bci 3 的 aconst_null：把 null 压栈，紧接着 bci 4 的 putstatic #640 会把它写进 System.in。',
      why: 'in/out/err 三个字段声明成 static final，Java 侧不许赋值，于是 <clinit> 只能先赋 null —— 真正的流对象由 C++ 在稍后通过 native 的 setIn0/setOut0/setErr0 从后门写入。',
      next: 'bci 4 的 putstatic 弹出这一格 null，System.in 字段 = null。',
      cite: 'javap -c -p -l java.lang.System（3: aconst_null / 4: putstatic #640）；JVMS §6.4 aconst_null、§6.5 putstatic'
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: '<clinit>', bci: 4, expect: 'putstatic' },
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: 4, kind: 'java' },
      threads: { upsert: [ sysFrame(4, [ { val: 'null', sig: 'Ljava/io/InputStream;' } ], '#640') ] },
      what: '执行 putstatic #640 之前的状态：栈上正好一格 null（上一条 aconst_null 压的），#640 还是未解析的 Fieldref。',
      why: 'putstatic 会先触发字段解析：#640 → java/lang/System.in:Ljava/io/InputStream;，符号引用换成字段在 Klass 里的偏移并写回常量池 —— 这就是"惰性解析"在库类上的同一次表现。',
      next: '解析结果写回 #640，栈被弹空，System.in = null；随后 bci 7 再来一次。',
      cite: 'javap -c -p -l java.lang.System；JVMS §5.4.3.2 字段解析、§6.5 putstatic',
      mt: { currentClass: 'java/lang/System', classes: [{ name: 'java/lang/System', cp: cps('java.lang.System', 640, 640, 'unresolved') }] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: '<clinit>', bci: 7, expect: 'aconst_null' },
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: 7, kind: 'java' },
      threads: { upsert: [ sysFrame(7, [], null) ] },
      what: '上一步（bci 4 putstatic #640）的两件效果都落地了：#640 从符号引用换成直接引用、面板上标 resolved，System.in = null，栈也弹空。bci 7 再压一格 null，目标是紧随其后的 putstatic #387。',
      why: '解析结果写回常量池就发生在 putstatic 执行的那一瞬间，所以 resolved 只能出现在它的下一帧（规则 F1）—— 帧 64 里 #640 还是 unresolved，正是在讲这件事。行号表把 7 与 8 都归到源码 line 161（`public final static InputStream in = null;` 之后的 out 声明），所以左栏 Java 列会整段高亮、字节码列只点这一条 —— 两列靠 LineNumberTable 查表对齐，不是猜的。',
      next: 'bci 8 弹出 null 写进 out；那一格的解析结果落在步 67（<clinit> 收尾帧）。',
      cite: 'javap -c -p -l java.lang.System（7: aconst_null / 8: putstatic #387）；sources.js 的 bciToLine',
      mt: { currentClass: 'java/lang/System', classes: [{ name: 'java/lang/System',
            cp: cps('java.lang.System', 387, 387, 'unresolved').concat(cps('java.lang.System', 640, 640, 'resolved')) }] }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.System', method: '<clinit>', bci: 8, expect: 'putstatic' },
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: 8, kind: 'java' },
      threads: { upsert: [ sysFrame(8, [ { val: 'null', sig: 'Ljava/io/PrintStream;' } ], '#387') ] },
      what: 'putstatic #387：栈上那一格 null 即将写进 System.out —— 也就是说 System.out 曾经真的是 null。此刻 #387 与 err 那一串（#384/#385/#386）都还是 unresolved：字段的解析正要由这条指令触发，而 err 的 putstatic 还在 bci 12。',
      why: '这一帧解释了为什么 println 的字节码要引 Fieldref 而不是内建"标准输出"：out 只是一个普通的静态字段，值靠 native 侧回填。栈深可反证：bci 4 之后为 0、bci 7 压 1 格、此刻 1 格（JVMS §2.11）。',
      next: '<clinit> 继续走完 11/12/15（err 同理）；#387 与 #384 的 resolved 一起落在步 67。C++ 侧这时已经建好 PrintStream，准备调 setOut0。',
      cite: 'javap -c -p -l java.lang.System（8: putstatic #387 // Field out:Ljava/io/PrintStream;）；JVMS §5.4.3.2',
      mt: { currentClass: 'java/lang/System', classes: [{ name: 'java/lang/System', cp: cps('java.lang.System', 384, 387, 'unresolved') }] },
      heap: { used: 540672 }
    },
    {
      scene: 'startup', phase: 'bootstrap', tag: 'inferred', layer: 'hotspot', focus: 'jvm', mapsWindow: 'all',
      src: { kind: 'os', cls: 'java/lang/System', note: '<clinit> 收尾 → setOut0 (native) → 第一个 PrintStream' },
      pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: null, kind: 'native', sym: 'System::set_out0@libjvm.so' },
      currentThread: 'main',
      what: '<clinit> 的 11/12/15 把 err 也置 null 后 return；三次 putstatic 的解析结果（#640、#387、#384/#385/#386）在这一帧全部标成 resolved —— 这才是"解析发生在执行时"的完整账。C++ 侧 new PrintStream(FileDescriptor.out, autoFlush=true) 再调 setOut0，堆上出现第一个 PrintStream。',
      why: 'setOut0 在方法表里是 ACC_PRIVATE STATIC NATIVE、code_length=0（sources.js 实测），所以这一帧没有字节码可指 —— 按规则 F1，末帧用 src.kind:\'os\' 收最后一条指令的效果。main 线程（tid #1）与 VM Thread 都就位，堆 used 落在 1048576B（实测 G1 Eden used）。堆上那个 240B 的 java.lang.Thread 只有尺寸（240B）是实测（facts.objSizes=240，jol 数出 22 个字段 + 132B 的 @Contended 空隙）；本帧画的那 27 行逐字段偏移是按 JDK 17 Thread.java 的声明序**推演**的，jol 那次采集因 `Error while accessing @Contended value` 没能吐出完整布局（facts._provenance.objSizes.out 的 Thread 段在仓库里就是截断的），所以它的 compressed klass 只能写"未采到"，标 inferred 不标实测。',
      next: '阶段 runhello：AppClassLoader 去加载 Hello。',
      cite: 'javap -p java.lang.System 的 setOut0（ACC_NATIVE）；facts.pools（G1 Eden usedB=1048576）；facts.threads.atMain；facts._provenance.objSizes.out（Thread 段截断 + @Contended 报错原文）',
      threads: { drop: ['launcher'], upsert: [ Object.assign({}, R.threads[0], {
        pc: { thread: 'main', klass: 'java/lang/System', method: '<clinit>', bci: 15, kind: 'java' } }) ] },
      heap: { used: EDEN, tlab: { top: A(0x400) }, upsert: [ Object.assign({}, B[0], { byStep: 67 }),
        Object.assign({}, B[1], { byStep: 67 }),
        threadObj240(A(0x2c0), { gen: 'old', name: 'main', tid: '1', byStep: 67, status: '1（RUNNABLE）',
          eetop: (ATI.tid || '0x…4a0210') + '（已回填）', target: 'null（main 没有 Runnable）' }), MAIN_STRING, B[4] ] },
      mt: { loadedCount: 929, metaspaceUsedKb: 700, classSpaceUsedKb: 64, currentClass: 'java/lang/System',
            classes: [{ name: 'java/lang/System', cp: cps('java.lang.System', 384, 387, 'resolved') }, R.classes[5]] },
      evidence: { cmd: 'jcmd <pid> Thread.print', out: [
        '"main" #1 prio=5 os_prio=0 tid=0x00007239b401b310 nid=0x16488 waiting on condition',
        '   java.lang.Thread.State: TIMED_WAITING (sleeping)'] }
    }
  );

  // 兜底（V9 规则 8）：本阶段每一帧的 heap.used 都不许低于上一阶段末帧的水位；U0=0 时原样通过。
  S.slice(MY_FIRST + 1).forEach(function (f) {
    if (f.heap && f.heap.used !== undefined) f.heap.used = hu(f.heap.used);
  });
})();
