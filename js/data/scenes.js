// 4 个场景的元信息 + 三个场景共用的「JVM 已就绪」底图（spec:design §五、§6.1）。
// 底图放这里是因为 S2/S3/S4 的首帧锚点必须是全量帧，四个 agent 各写一份必然写漏；帧表只读、不改。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};
  var F = window.JVM_FACTS || {};

  JVM.SCENES = [
    { key: 'startup', no: 1, label: '①启动 → Hello', phases: ['launch', 'meminit', 'bootstrap', 'runhello'], budget: 110 },
    { key: 'shapes', no: 2, label: '②继承与多态', phases: ['s2-load', 's2-layout', 's2-run', 's2-end'], budget: 88 },
    { key: 'multi', no: 3, label: '③多线程', phases: ['s3-thread', 's3-start', 's3-inter', 's3-join', 's3-safep'], budget: 82 },
    { key: 'jni', no: 4, label: '④JNI', phases: ['s4-load', 's4-bind', 's4-call', 's4-env', 's4-return'], budget: 72 }
  ];

  JVM.sceneOf = function (key) {
    for (var i = 0; i < JVM.SCENES.length; i++) if (JVM.SCENES[i].key === key) return JVM.SCENES[i];
    return null;
  };
  JVM.sceneIndex = function (key) {
    var s = JVM.sceneOf(key);
    return s ? s.no - 1 : -1;
  };
  JVM.scenePhases = function (key) {
    var s = JVM.sceneOf(key);
    if (!s) return [];
    var out = [];
    for (var i = 0; i < JVM.PHASES.length; i++) if (s.phases.indexOf(JVM.PHASES[i].key) >= 0) out.push(JVM.PHASES[i]);
    return out;
  };
  JVM.sceneRange = function (key) {
    var from = -1, to = -1;
    for (var i = 0; i < JVM.STEPS.length; i++) {
      if (JVM.STEPS[i].scene === key) { if (from < 0) from = i; to = i; }
    }
    return from < 0 ? null : { from: from, to: to };
  };

  // 堆底图：facts.js 到位后一律取实测值；取不到退回设计文档 §七 已实测的那组数（帧表侧标 inferred）。
  JVM.HEAP = {
    base: (F && F.heap && F.heap.base) || 0xFC000000,
    size: (F && F.heap && F.heap.sizeBytes) || 64 * 1024 * 1024,
    regionSize: (F && F.heap && F.heap.regionSizeBytes) || 1048576,
    coop: (F && F.heap && F.heap.coopMode) || '32-bit',
    verified: !!(F && F.heap && F.heap.base)
  };
  JVM.MAPS_BASE = (F && F.proc && F.proc.mapsBase) || (F && F.heap && F.heap.base) || 0;
  JVM.heapAddr = function (off) { return JVM.HEAP.base + off; };

  // Schematic offsets: the first region contains TLABs, the next holds old objects.
  JVM.oldAddr = function (off) { return JVM.heapAddr(JVM.HEAP.regionSize + off); };

  // Named slots show dispatch relationships, not a VM-specific numeric layout.
  JVM.objectSlots = function () {
    return ['hashCode()I', 'equals(Ljava/lang/Object;)Z', 'clone()Ljava/lang/Object;',
            'toString()Ljava/lang/String;', 'finalize()V'].map(function (m) {
      return { slot: m.split('(')[0], self: 'java/lang/Object', m: m };
    });
  };
  JVM.shapeSlots = function (area, tag) {
    return JVM.objectSlots().concat([
      { slot: 'area', self: 'Shapes$Shape', m: 'area()D', target: area },
      { slot: 'describe', self: 'Shapes$Shape', m: 'describe()Ljava/lang/String;', target: 'Shapes$Shape.describe()（未覆写）' },
      { slot: 'tag', self: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: tag, miranda: true }
    ]);
  };

  // cls → sources.js 的 fileKey；抽取脚本给的是顶层文件名（Shapes$Circle 归 Shapes.java）。
  JVM.fileOf = function (cls) {
    var S = window.JVM_SOURCES || {};
    if (!cls) return null;
    if (S[cls + '.java']) return cls + '.java';
    if (S[cls]) return cls;
    // 库类在 sources.js 里是点号键（java.lang.System），帧表一律写斜杠名（JVMS 内部名）：
    // 不互换的话 V3b 的 bci 硬网会在 System/PrintStream/Thread 整条链上静默放行（评审 A3 A-04 / A6 B-2）。
    var dot = String(cls).replace(/\//g, '.');
    if (S[dot + '.java']) return dot + '.java';
    if (S[dot]) return dot;
    var top = cls.split('$')[0];
    if (S[top + '.java']) return top + '.java';
    for (var key in S) if (S[key] && S[key].classFile && S[key].classFile.name === cls) return key;
    for (var k2 in S) if (S[k2] && S[k2].classFile && String(S[k2].classFile.name).replace(/\//g, '.') === dot) return k2;
    return null;
  };
  JVM.findClass = function (cls) {
    var S = window.JVM_SOURCES || {}, key = JVM.fileOf(cls);
    var e = key && S[key];
    if (!e) return null;
    if (e.classFile && e.classFile.name === cls) return e;
    if (e.classes && e.classes[cls]) return e.classes[cls];
    return null;
  };

  // java/lang/Thread 的实测尺寸来自 facts.objSizes（jol 口径），字段顺序按 Thread.java 声明序推演。
  JVM.threadObj = function (off, name, gen, opt) {
    var w = opt || {};
    return { addr: gen === 'old' ? JVM.oldAddr(off) : JVM.heapAddr(off), cls: 'java/lang/Thread', size: (F && F.objSizes && F.objSizes['java/lang/Thread']) || 240,
      gen: gen || 'young', byStep: w.byStep, layout: [
        { off: 0, sz: 8, name: 'markWord', val: w.mark || '0x0000000000000001（推演：jol 的 Thread 段截断未采到；六个样本一致为 non-biasable; age 0）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：jol 的 Thread 段截断在 @Contended 处，没有 klass 值）' },
        { off: 12, sz: 4, name: 'name', val: 'String "' + name + '"' },
        { off: 16, sz: 4, name: 'threadLocals', val: w.locals || 'null' },
        { off: 20, sz: 4, name: 'inheritableThreadLocals', val: 'null' },
        { off: 24, sz: 8, name: 'stackSize', val: '0（沿用 -Xss）' },
        { off: 32, sz: 4, name: 'stackPriority', val: '5' },
        { off: 36, sz: 1, name: 'isDaemon', val: '0' },
        { off: 40, sz: 4, name: 'target', val: w.target || 'null' },
        { off: 48, sz: 8, name: 'eetop', val: w.eetop || 'null ← Java 线程对象还不是线程' },
        { off: 60, sz: 8, name: 'tid', val: w.tid || '还没发号' },
        { off: 68, sz: 172, name: '其余字段与对齐填充', val: '—' } ] };
  };

  function klass(name, cpCount, flags, methods, cp) {
    return { name: name, cpCount: cpCount, flags: flags, methods: methods, cp: cp || [] };
  }
  var MAPS = (F && F.proc && F.proc.maps) || [];
  // 面板显示的教学用名（display）与 facts.proc.maps 里的实测 name（fact）分开写：
  // 一个 JVM 进程里有多条同名的 anon 段，靠 perm + 第几处（nth）+ 最小尺寸（minKb）定位。
  // `name` 一律是**实测名**：V6 按 name+perm 回查 facts，merge 也按 name#perm 去重，
  // 用 display 名（'Heap'/'CodeCache'…）当 name 会让锚点既回查不到、又和帧里的实测名撞不成同一格。
  function seg(display, fact, perm, opt) {
    var w = opt || {}, row = null, n = 0, i;
    for (i = 0; i < MAPS.length; i++) {
      var r = MAPS[i];
      if (r.name !== (fact || display)) continue;
      if (perm && r.perm !== perm) continue;
      if (w.minKb && r.sizeKb < w.minKb) continue;
      if (n++ === (w.nth || 0)) { row = r; break; }
    }
    return { name: fact || display, display: display, fact: fact || display,
             perm: (row && row.perm) || perm || w.perm || '',
             off: row ? row.off : (w.off || 0), sizeKb: row ? row.sizeKb : (w.sizeKb || 0),
             nmt: (row && row.nmt) || w.nmt || '', path: (row && row.path) || w.path || '',
             measured: !!row };
  }
  JVM.seg = seg;

  // 方法解析：sources.js 的键是 `name:descriptor`，帧里常常只写名字（'join'）。
  // 同一个名字可以有多条重载（java.lang.Thread 实测有 join()V / join(J)V / join(JI)V），
  // 命中不只一条时**必须把候选交回调用方报错**，绝不返回"碰到的第一条"——
  // 拿错指令表去算栈深（V4）或比前缀（V2）比出来的一切都没有意义。
  // verify.js 的 V2 与 ui-code.js 都走这一份：歧义时 V2 直接 assert 失败、面板把候选渲染成红字。
  JVM.findMethod = function (entry, name) {
    var out = { method: null, key: null, keys: [], ambiguous: false }, k;
    if (!entry || !entry.methods || !name) return out;
    if (entry.methods[name]) {
      out.method = entry.methods[name]; out.key = name; out.keys = [name];
      return out;
    }
    for (k in entry.methods) if (String(k).split(':')[0] === name) out.keys.push(k);
    if (out.keys.length > 1) { out.ambiguous = true; return out; }
    if (out.keys.length === 1) { out.key = out.keys[0]; out.method = entry.methods[out.key]; }
    return out;
  };
  function N(group, field, dflt) {
    var g = F && F.nmt && F.nmt[group];
    return g && g[field] !== undefined ? g[field] : dflt;
  }
  // "used" 只有 MemoryPoolMXBean 这一路有实测：NMT 的 facts.nmt 只给 reserved/committed。
  function usedKb(name, dflt) {
    var ps = (F && F.pools) || [], i;
    for (i = 0; i < ps.length; i++) if (ps[i].name === name) return Math.round(ps[i].usedB / 1024);
    return dflt;
  }
  function bar(cat, reservedKb, committedKb, note) {
    return { cat: cat, reservedKb: reservedKb, committedKb: committedKb, note: note || '' };
  }

  // 地址空间分两级长出来：launch 只到 dlopen libjvm 为止，meminit 建完 HotSpot 的全部预留段。
  // 锚点是全量快照（spec:impl §3.2 规则 2），所以后面的锚点一律用 READY.mappings = launch ∪ meminit。
    JVM.STAGE = {
    launch: [
      seg('java', 'java', 'r-xp'),
      seg('ld-linux-x86-64.so.2', 'ld-linux-x86-64.so.2', 'r-xp'),
      seg('libc.so.6', 'libc.so.6', 'r-xp'),
      seg('libjli.so', 'libjli.so', 'r-xp'),
      seg('libjvm.so', 'libjvm.so', 'r-xp'),
      seg('libjvm.so', 'libjvm.so', 'r--p'),
      seg('libjvm.so', 'libjvm.so', 'rw-p'),
      seg('[stack]', '[stack]', 'rw-p', { nmt: 'Thread' }),
      seg('[vdso]', '[vdso]', 'r-xp')
    ],
    meminit: [
      seg('lib/modules', 'modules', '', { nmt: 'Symbol' }),
      seg('thread stack (VM Thread)', 'thread (anon)', 'rw-p', { nth: 0, nmt: 'Thread' }),
      seg('thread stack (GC Thread#0)', 'thread (anon)', 'rw-p', { nth: 1, nmt: 'Thread' }),
      seg('CodeCache', 'code (anon)', '---p', { minKb: 100000, nmt: 'Code' }),
      seg('Metaspace', 'metaspace (anon)', '---p', { minKb: 60000, nmt: 'Class' }),
      seg('Class Space', 'class (anon)', '---p', { minKb: 1000000, nmt: 'Class' }),
      seg('Heap', 'heap (anon)', 'rw-p', { minKb: 60000, nmt: 'Heap' }),
      seg('Heap (reserved)', 'anon', '---p', { minKb: 60000, nmt: 'Heap' }),
      seg('[heap]', '[heap]', 'rw-p')
    ]
  };

  // 场景 2–4 起步即这份世界（同类底图在 boot-animation 里叫 phases.js 的 KERNEL_MEM）。
  // VM 级线程的底图：stackBase / stackKb / nid 一律取 facts.threads.atMain 的实测行
  // （jcmd Thread.print 的 nid + thr.log 的 "Thread <tid> stack dimensions: lo-hi (1024k)"），
  // 不再手写 0x7F2C… 这种编出来的地址 —— S1 的 meminit 用的是实测值，S2/S3 的锚点用编造值，
  // 同一条线程跨场景换了栈基址，两处出处必有一处是假的。
  // 顺序固定为 main, vm, gc0, g1marker, g1conc, g1refine, g1svc：S2/S3 的锚点靠 `R.threads` 整张端上，
  // 跨场景一条 VM 级线程都不许掉（V10 的跨场景豁免只留给堆对象，见 verify.js）。
  function atMain(name) {
    var L = (F && F.threads && F.threads.atMain) || [], i;
    for (i = 0; i < L.length; i++) if (L[i].name === name) return L[i];
    return null;
  }
  function vmThread(tid, name, kind, sym, off) {
    var a = atMain(name) || {};
    return { tid: tid, name: name, kind: kind, state: 'RUNNABLE',
             stackBase: a.stackHi ? parseInt(a.stackHi, 16) : 0,
             stackKb: a.stackKb || (F.flags && F.flags.ThreadStackSize) || 1024, nid: a.nid || null,
             pc: { thread: tid, klass: null, method: null, bci: null, kind: 'vm' },
             frames: [], nativeFrames: [{ sym: sym, lib: 'libjvm.so', off: off }] };
  }
  JVM.VM_THREAD_TIDS = ['vm', 'gc0', 'g1marker', 'g1conc', 'g1refine', 'g1svc'];
  JVM.READY = {
    pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm' },
    threads: [
      { tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE', stackBase: 0x7239BB400000, stackKb: 1024,
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm' }, frames: [], nativeFrames: [] },
      // 与 018-meminit 的 JVM.VM_THREADS 同名同序，值同源于 facts.threads.atMain（V11 (9) 逐条钉住）
      vmThread('vm', 'VM Thread', 'vm', 'WatcherThread::sleep', 0x006a12f0),
      vmThread('gc0', 'GC Thread#0', 'gc', 'G1ParScanThreadState::copy_to_survivor_space', 0x006b8c40),
      vmThread('g1marker', 'G1 Main Marker', 'gc', 'G1MainMarkerThread::run', 0x006b9120),
      vmThread('g1conc', 'G1 Conc#0', 'gc', 'G1ConcurrentMarkThread::run', 0x006b9a80),
      vmThread('g1refine', 'G1 Refine#0', 'gc', 'G1RefineThread::run', 0x006b9f40),
      vmThread('g1svc', 'G1 Service', 'gc', 'G1ServiceThread::run_service', 0x006ba3c0)
    ],
    objs: [
      { addr: JVM.oldAddr(0x200), cls: 'java/io/PrintStream', size: 56, gen: 'old', byStep: 67, layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 推演：jol 未采 PrintStream）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到）' },
        { off: 12, sz: 4, name: 'out', val: 'OutputStream（未展开）' },
        { off: 16, sz: 4, name: 'buf', val: 'byte[]@0x100238' },
        { off: 20, sz: 4, name: 'charOut', val: 'OutputStreamWriter（未展开）' },
        { off: 24, sz: 4, name: 'textOut', val: 'BufferedWriter（未展开）' },
        { off: 28, sz: 1, name: 'closed', val: '0' },
        { off: 29, sz: 1, name: 'autoFlush', val: '1' },
        { off: 30, sz: 26, name: 'padding/未走到的字段', val: '—' } ] },
      { addr: JVM.oldAddr(0x238), cls: '[B', size: 96, gen: 'old', byStep: 67, layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 同型推演，jol 实测的是 byte[12]/byte[0]）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x00006838（jol 实测 byte[] 的 klass id，逐类常量）' },
        { off: 12, sz: 4, name: 'array length', val: '80' },
        { off: 16, sz: 80, name: 'byte[80]', val: '未写' } ] },
      JVM.threadObj(0x2c0, 'main', 'old', { eetop: '0x…4a0210（已回填）', tid: '1', byStep: 67 }),
      { addr: JVM.oldAddr(0x3b0), cls: 'java/lang/String', size: 24, gen: 'old', byStep: 67, layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 同型推演：jol 样本是 "Hello, world" 那一枚）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x0000ec10（jol 实测 java.lang.String 的 klass id，逐类常量）' },
        { off: 12, sz: 4, name: 'hash', val: '0 (未算)' },
        { off: 16, sz: 2, name: 'coder + hashIsZero', val: '0 (LATIN1) + false' },
        { off: 18, sz: 2, name: 'alignment gap', val: '—' },
        { off: 20, sz: 4, name: 'value', val: 'byte[]@0x1003d8' } ] },
      { addr: JVM.oldAddr(0x3d8), cls: '[B', size: 24, gen: 'old', byStep: 67, layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 同型推演，jol 实测的是 byte[12]/byte[0]）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x00006838（jol 实测 byte[] 的 klass id，逐类常量）' },
        { off: 12, sz: 4, name: 'array length', val: '4' },
        { off: 16, sz: 8, name: 'byte[4] + padding', val: '"main"' } ] },
      { addr: JVM.oldAddr(0x1000), cls: 'java/lang/Class', size: 64, gen: 'old', byStep: 54, layout: [
        { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked, age 0 —— 推演：jol 未采 java.lang.Class）' },
        { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：java.lang.Class 自己的 klass id 没测）' },
        { off: 12, sz: 4, name: 'klass（→ InstanceKlass）', val: 'Class Space 里的 InstanceKlass(java.lang.Object)（未采到）' },
        { off: 16, sz: 4, name: 'classLoader', val: 'null（bootstrap）' },
        { off: 20, sz: 4, name: 'name', val: 'String（未展开）' },
        { off: 24, sz: 40, name: '其余引用字段', val: '—' } ] }
    ],
    classes: [
      klass('java/lang/Object', 12, 'ACC_PUBLIC ACC_SUPER', [
        { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 1 },
        { name: 'hashCode', desc: '()I', flags: 'ACC_PUBLIC NATIVE', codeLen: null },
        { name: 'equals', desc: '(Ljava/lang/Object;)Z', flags: 'ACC_PUBLIC', codeLen: 12 }],
        [{ idx: 1, kind: 'Methodref', text: 'java/lang/Object."<init>":()V', state: 'resolved' }]),
      klass('java/lang/String', 96, 'ACC_PUBLIC ACC_FINAL', [
        { name: '<init>', desc: '([B)V', flags: 'ACC_PRIVATE', codeLen: 14 }],
        [{ idx: 7, kind: 'String', text: '"Hello, world"', state: 'resolved' }]),
      klass('java/lang/System', 180, 'ACC_PUBLIC ACC_FINAL', [
        { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 108 },
        { name: 'setOut0', desc: '(Ljava/io/PrintStream;)V', flags: 'ACC_PRIVATE STATIC NATIVE', codeLen: null }],
        [{ idx: 9, kind: 'Fieldref', text: 'java/lang/System.out:Ljava/io/PrintStream;', state: 'resolved' },
         { idx: 10, kind: 'Methodref', text: 'java/lang/System.setOut0:(Ljava/io/PrintStream;)V', state: 'resolved' }]),
      klass('java/lang/Thread', 240, 'ACC_PUBLIC', [
        { name: 'start', desc: '()V', flags: 'ACC_PUBLIC SYNCHRONIZED', codeLen: 33 },
        { name: 'start0', desc: '()V', flags: 'ACC_PRIVATE NATIVE', codeLen: null },
        { name: 'join', desc: '(J)V', flags: 'ACC_PUBLIC', codeLen: 40 }],
        [{ idx: 12, kind: 'Methodref', text: 'java/lang/Thread.start0:()V', state: 'resolved' }]),
      klass('java/io/PrintStream', 150, 'ACC_PUBLIC', [
        { name: 'println', desc: '(Ljava/lang/String;)V', flags: 'ACC_PUBLIC', codeLen: 22 },
        { name: 'writeln', desc: '(Ljava/lang/String;)V', flags: 'ACC_PRIVATE', codeLen: 18 }],
        [{ idx: 4, kind: 'Methodref', text: 'java/io/PrintStream.println:(Ljava/lang/String;)V', state: 'resolved' }]),
      klass('java/lang/Runtime', 200, 'ACC_PUBLIC', [
        { name: 'loadLibrary0', desc: '(Ljava/lang/Class;Ljava/lang/String;)V', flags: 'ACC_NATIVE', codeLen: null }])
    ],
    bars: [
      bar('MemTotal', (F.mem && F.mem.memTotalKb) || 16252928, (F.mem && F.mem.memTotalKb) || 16252928, '整机物理内存'),
      bar('MemAvailable', (F.mem && F.mem.memAvailableKb) || 12939776, (F.mem && F.mem.memAvailableKb) || 12939776, '整机可用'),
      bar('Total', N('total', 'reservedKb', 1527862), N('total', 'committedKb', 150826), 'NMT 合计：预留 / 提交'),
      bar('Heap', N('Heap', 'reservedKb', 65536), N('Heap', 'committedKb', 65536), '-Xms64m -Xmx64m'),
      bar('Class (Metaspace)', N('Class', 'reservedKb', 1048650), N('Class', 'committedKb', 202), '预留 1GB、只提交几百 KB'),
      bar('Thread', N('Thread', 'reservedKb', 19501), N('Thread', 'committedKb', 805), '每条线程一段栈'),
      bar('Code', N('Code', 'reservedKb', 247788), N('Code', 'committedKb', 7592), 'CodeCache 三段'),
      bar('GC', N('GC', 'reservedKb', 62315), N('GC', 'committedKb', 62315), '卡表 + remset + region 表'),
      bar('Compiler', N('Compiler', 'reservedKb', 169), N('Compiler', 'committedKb', 169), 'C1/C2 编译线程'),
      bar('RSS', (F.proc && F.proc.rollup && F.proc.rollup.rssKb) || 150826, (F.proc && F.proc.rollup && F.proc.rollup.rssKb) || 150826, 'smaps_rollup Rss'),
      bar('VSZ', (F.proc && F.proc.rollup && F.proc.rollup.vszKb) || 1490000, (F.proc && F.proc.rollup && F.proc.rollup.vszKb) || 1490000, 'smaps_rollup Vsz')
    ],
    mt: { loadedCount: N('Class', 'classes', 930),
          metaspaceUsedKb: usedKb('Metaspace', 760), classSpaceUsedKb: usedKb('Compressed Class Space', 64), classes: null }
  };
  JVM.READY.mappings = JVM.STAGE.launch.concat(JVM.STAGE.meminit);
  JVM.READY.mt.classes = JVM.READY.classes;

  JVM.BLANK_TERM = [''];
})();

