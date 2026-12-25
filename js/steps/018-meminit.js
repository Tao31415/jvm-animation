// 阶段 meminit（目标 28 帧 / 步 18–45）：init_globals → Universe::init → 堆预留/提交（64MB / 1MB×64）→
// 卡表与 remset（NMT GC）→ CodeCache 三段 → Metaspace + CompressedClassSpace 1GB → CDS / 符号表 / 字符串表 →
// VM 级线程 pthread_create（按 ps -T 的实测创建顺序）。骨架 5 帧保留，其余为插帧。
//
// 数值出处：facts.heap / facts.nmt（jcmd VM.native_memory summary）/ facts.flags / facts.pools
// / facts.proc.maps / facts.syscallSeq.startup（strace，seq 号可直接复算）/ facts.threads（jcmd Thread.print + thr.log + ps -T）。
// 规则 F1：每帧的 src 是"即将执行"的那一步，本帧的 maps/phys 只落"上一步已经完成"的效果。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R = JVM.READY;
  var ST = JVM.STAGE;
  var H = JVM.HEAP;
  var F = JVM.FACTS || {};
  var N = (F.nmt && F.nmt.total) ? F.nmt : {};

  var HEAP_SEGS = [ JVM.seg('heap (anon)', 'heap (anon)', 'rw-p'),
                    JVM.seg('classes.jsa', 'classes.jsa', 'rw-p') ];
  var SPACE_SEGS = [ JVM.seg('code (anon)', 'code (anon)', 'rwxp'),
                     JVM.seg('code (anon)', 'code (anon)', '---p'),
                     JVM.seg('metaspace (anon)', 'metaspace (anon)', 'rw-p'),
                     JVM.seg('metaspace (anon)', 'metaspace (anon)', '---p'),
                     JVM.seg('class (anon)', 'class (anon)', 'rw-p'),
                     JVM.seg('class (anon)', 'class (anon)', '---p') ];
  var THREAD_SEGS = [ JVM.seg('modules', 'modules', 'r--s'),
                      JVM.seg('thread (anon)', 'thread (anon)', '---p'),
                      JVM.seg('thread (anon)', 'thread (anon)', 'rw-p'),
                      JVM.seg('[heap]', '[heap]', 'rw-p') ];
  // 本阶段新增、且不属于 launch 的两类：glibc 的 malloc arena（NMT 不记账）与 libjimage。
  var ARENA_SEGS = [ JVM.seg('anon', 'anon', 'rw-p'), JVM.seg('anon', 'anon', '---p') ];
  var JIMAGE_SEGS = [ JVM.seg('libjimage.so', 'libjimage.so', 'r--p'),
                      JVM.seg('libjimage.so', 'libjimage.so', 'r-xp'),
                      JVM.seg('libjimage.so', 'libjimage.so', 'rw-p') ];
  JVM.SEGS = {
    meminit: ARENA_SEGS.concat(HEAP_SEGS, SPACE_SEGS, THREAD_SEGS, JIMAGE_SEGS),
    ready: (JVM.LAUNCH_SEGS || ST.launch).concat(ARENA_SEGS, HEAP_SEGS, SPACE_SEGS, THREAD_SEGS, JIMAGE_SEGS)
  };

  function bar(cat, reservedKb, committedKb, note) {
    return { cat: cat, reservedKb: reservedKb, committedKb: committedKb, note: note || '' };
  }
  var NMT = N.total || {};
  function nb(key, note) {
    var g = N[key];
    return bar(key === 'Class' ? 'Class (Metaspace)' : key,
               g ? g.reservedKb : 0, g ? g.committedKb : 0, note);
  }
  // VM 级线程：名字/nid/栈区间全部来自 facts.threads.atMain（jcmd Thread.print + thr.log 的
  // "stack dimensions: lo-hi (1024k)"），创建顺序来自 facts._provenance.threads.out 里的 ps -T（SPID 升序）。
  function vmThread(tid, name, kind, hiKb, nid, sym, off) {
    return { tid: tid, name: name, kind: kind, state: 'RUNNABLE', stackBase: hiKb, stackKb: 1024,
      pc: { thread: tid, klass: null, method: null, bci: null, kind: 'vm' },
      frames: [], nativeFrames: [ { sym: sym, lib: 'libjvm.so', off: off } ], nid: nid };
  }
  var T_GC0 = vmThread('gc0', 'GC Thread#0', 'gc', 0x7239BA221000, '0x16489', 'G1ParScanThreadState::trim_queue_to_threshold', 0x006b8c40);
  var T_MARKER = vmThread('g1marker', 'G1 Main Marker', 'gc', 0x7239BA120000, '0x1648a', 'G1MainMarkerThread::run', 0x006b9120);
  var T_CONC = vmThread('g1conc', 'G1 Conc#0', 'gc', 0x7239BA01F000, '0x1648b', 'G1ConcurrentMarkThread::run', 0x006b9a80);
  var T_REFINE = vmThread('g1refine', 'G1 Refine#0', 'gc', 0x7239B9211000, '0x1648c', 'G1RefineThread::run', 0x006b9f40);
  var T_SVC = vmThread('g1svc', 'G1 Service', 'gc', 0x7239B9110000, '0x1648d', 'G1ServiceThread::run_service', 0x006ba3c0);
  var T_VM = vmThread('vm', 'VM Thread', 'vm', 0x7239B8E62000, '0x1648e', 'WatcherThread::sleep', 0x006a12f0);
  JVM.VM_THREADS = [ T_VM, T_GC0, T_MARKER, T_CONC, T_REFINE, T_SVC ];

  S.push(
    {
      scene: 'startup', phase: 'meminit', anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'init.cpp', note: 'init_globals' },
      pc: { thread: 'launcher', klass: null, method: 'init_globals', bci: null, kind: 'native', sym: 'init_globals@libjvm.so' },
      currentThread: 'launcher', threads: { upsert: [
        { tid: 'launcher', name: 'java (create_vm)', kind: 'native', state: 'RUNNABLE', stackBase: 0x7239BB400000, stackKb: 1024,
          pc: { thread: 'launcher', klass: null, method: 'init_globals', bci: null, kind: 'native', sym: 'init_globals@libjvm.so' },
          frames: [], nativeFrames: [ { sym: 'create_vm', lib: 'libjvm.so', off: 0x006a10a0 }, { sym: 'call_static_main', lib: 'libjli.so', off: 0x004000 } ] }
      ] },
      heap: { base: H.base, size: 0, regionSize: 0, gen: null, tlab: { top: 0, end: 0 }, used: 0, upsert: [] },
      mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0, classes: [] },
      maps: { base: JVM.MAPS_BASE, upsert: JVM.LAUNCH_SEGS },
      phys: { upsert: [ R.bars[0], R.bars[1], bar('Total', 0, 0, 'NMT 从现在开始记账，下面每一类加一格') ] },
      term: { lines: [''] },
      what: 'init_globals() 开跑：libjvm 已装入，HotSpot 的全局单例还没一个建起来。堆 base 有值、size 仍是 0。',
      why: 'init_globals 的顺序就是 HotSpot 的依赖顺序：先 flag 与资源，再 Universe（堆），再安全点与编译线程。动画按这个顺序走，所以 Tab1 与 Tab2 是同时长出来的。',
      next: 'Universe::initialize_heap 用 mmap 预留 64MB，Tab2 即将多出斜纹的预留段。',
      cite: 'hotspot/src/share/vm/runtime/init.cpp 的 init_globals 调用表；-XX:+PrintFlagsFinal（facts.flags）；本锚点把 launch 末尾的 32 行映射整张端上来（V10）',
      evidence: { cmd: 'java -XX:+PrintFlagsFinal -version', out: ['    uintx HeapBaseMinAddress  = 2147483648', '     size_t MaxHeapSize      = 67108864'] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'os.cpp', note: 'os::init → 第一次大 malloc' },
      pc: { thread: 'launcher', klass: null, method: 'os::init', bci: null, kind: 'native', sym: 'os::malloc@libjvm.so' },
      what: '新线程（实测 nid 0x16488、1MB 栈）第一件事是 mmap 134217728B 的 PROT_NONE 块，再就地 mprotect 出 135168B 可写 —— 按取证侧的差分实验，这类块是 glibc 的 malloc arena，不是 HotSpot 记在 NMT 里的内存。',
      why: 'facts._provenance.proc.note 里做过差分实验：这类"64MB 对齐、开头一小段 rw-p、后面全 ---p"的块在 MALLOC_ARENA_MAX=2 时从 22 条掉到 3 条，所以 NMT 不给它们打标（maps 里 nmt 列为 null）。Tab2 画它，是为了说明"reserved 不等于 HotSpot 的账"。',
      next: 'HotSpot 接着问内核"这台机器有几核几 GB"，ergonomic 参数全靠它。',
      cite: 'facts.syscallSeq.startup seq 57–58（strace 原文）；facts.proc.maps（anon rw-p 34 条 / ---p 33 条，nmt=null）；facts._provenance.proc.note（MALLOC_ARENA_MAX 差分）',
      maps: { upsert: ARENA_SEGS, highlight: 'anon' },
      phys: { upsert: [ bar('RSS', 11800, 11800, '进入 HotSpot 自己的分配之后的常驻页：按已映射段推演') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'os_linux.cpp', note: 'os::Linux::initialize_system_info' },
      pc: { thread: 'launcher', klass: null, method: 'os::Linux::initialize_system_info', bci: null, kind: 'native', sym: 'initialize_system_info@libjvm.so' },
      what: '读 `/sys/devices/system/cpu/possible`、`/proc/stat`、cgroup 的 cpu.max/memory.max、`/proc/meminfo` 与 transparent hugepage 开关：16 核、MemTotal 32865936KB 就是从这里进 HotSpot 的。',
      why: '"几个 GC 线程""几个编译器线程"不是写死的，是按核数推的：实测 flags 给出 ParallelGCThreads=13、ConcGCThreads=3、CICompilerCount=12（origin 全标 ergonomic）。这些数字后面决定 remset 的队列条数。',
      next: '一切就绪，Universe::initialize_heap 即将为 Java 堆占下 0xfc000000 这 64MB。',
      cite: 'facts.syscallSeq.startup seq 59–60、73–82；facts.mem.{memTotalKb,cores}；facts.flags.{ParallelGCThreads=13,ConcGCThreads=3,CICompilerCount=12} 与 flags.origin',
      evidence: { cmd: 'strace -e trace=openat java … Hello', out: [
        '59 openat(AT_FDCWD, "/sys/devices/system/cpu/possible", O_RDONLY|O_CLOEXEC) = 3',
        '60 openat(AT_FDCWD, "/proc/stat", O_RDONLY|O_CLOEXEC) = 3',
        '78 openat(AT_FDCWD, "/proc/meminfo", O_RDONLY|O_CLOEXEC) = 4' ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps', mapsWindow: 'focus',
      src: { kind: 'cpp', cls: 'universe.cpp', note: 'Universe::initialize_heap → os::reserve_memory' },
      pc: { thread: 'launcher', klass: null, method: 'Universe::initialize_heap', bci: null, kind: 'native', sym: 'reserve_memory@libjvm.so' },
      what: 'G1CollectedHeap 一次性 mmap 出 64MB 堆（PROT_NONE 预留）：地址先占坑。实测 maps 里没有单独的 ---p 堆段 —— 预留与提交在实测里合并为同一条 heap (anon) rw-p 映射，所以那条 mmap 弧线画在段真正长出来的步 23。',
      why: '堆的"预留"和"提交"在 HotSpot 里是两个动作（os::reserve_memory 用 mmap PROT_NONE，os::commit_memory 就地 mprotect），但回读 /proc/maps 只剩一条已提交的 rw-p；所以这一帧 Tab2 不长格子，账先记在 Tab1 的 NMT 上。',
      next: 'committed 从 0 涨到 64MB：Tab1 的 Heap 行实心条推满，Tab2 长出 heap (anon) rw-p。',
      cite: 'facts.syscallSeq.startup seq 149：mmap(0xfc000000, 67108864, PROT_NONE, MAP_PRIVATE|MAP_ANONYMOUS|MAP_NORESERVE) = 0xfc000000；facts.heap.{baseHex,sizeBytes,coopMode}',
      evidence: { cmd: 'cat gc.log（-Xlog:gc+heap+coops=debug）', out: [
        '[0.003s] Heap address: 0x00000000fc000000, size: 64 MB, Compressed Oops mode: 32-bit' ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'virtualSpace.cpp', note: 'os::commit_memory（-Xms=-Xmx 一次给足）' },
      pc: { thread: 'launcher', klass: null, method: 'os::commit_memory', bci: null, kind: 'native', sym: 'commit_memory@libjvm.so' },
      what: '预留完成：Tab1 的 Heap 行描边框立刻推到 65536KB，而 committed 还是 0 —— 三级台阶（物理 RAM / 进程 reserved / committed）就是这一帧立起来的。',
      why: '实测 heap.base=0x00000000fc000000、size=67108864B、regionSize=1048576B、Compressed Oops mode: 32-bit（gc.log + GC.heap_info + G1HeapRegionSize 三处互相咬合）。基址能被钉在 4GB 以下，正是因为 HeapBaseMinAddress=2GB + 显式 -Xmx64m —— 压缩指针要用 32 位表示堆内地址。',
      next: 'commit 那 64 个 1MB region：Tab2 长出 heap (anon) rw-p。',
      cite: 'facts.heap（base/sizeBytes/regionSizeBytes/coopMode/endHex）；facts.flags.{MaxHeapSize,HeapBaseMinAddress,G1HeapRegionSize}；facts._provenance.heap.note',
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young' },
      phys: { upsert: [ bar('Heap', 65536, 0, '预留 64MB、committed 还是 0（-Xms64m 尚未 commit）') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps', mapsWindow: 'all',
      src: { kind: 'cpp', cls: 'g1CollectedHeap.cpp', note: 'G1 提交 64 个 region' },
      pc: { thread: 'launcher', klass: null, method: 'G1CollectedHeap::initialize', bci: null, kind: 'native', sym: 'initialize@libjvm.so' },
      arc: { from: 'libjvm.so', to: 'heap (anon)', label: 'mmap(0xfc000000, 64MB)' },
      what: '把 64 个 1MB region 全部 commit（-Xms=-Xmx，所以一次给足）：本帧 Tab2 只长出 `heap (anon)` rw-p 这一条匿名段。它的终值（挂住时回读 maps）组成是 65536KB = 63488 + 468 + 556 + 480 + 544，其中 948KB 后来被 classes.jsa 的两处 CDS 补丁占去 —— 那两笔要到步 32 才发生、步 33 才上图（规则 F1）。',
      why: 'region size 是 G1 按堆大小选的：64MB 堆 → 1MB × 64 个 region（`GC.heap_info` 与 `G1HeapRegionSize` 已断言相等）。堆再大一档会跳 2MB region，TLAB 的图要跟着变。',
      next: 'CDS 还要往堆底打两个补丁（0xffe00000 / 0xfff00000），那时 Tab2 才长出 classes.jsa 那一行（实测三行 rw-p，按 name+perm 归并成一行）。',
      cite: 'facts.syscallSeq.startup seq 207：mmap(0xfc000000, 67108864, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_FIXED|MAP_ANONYMOUS) = 0xfc000000；facts.proc.heapRows（63488+468+556+480+544 = 65536KB）；facts.heap.regionSizeBytes=1048576',
      maps: { upsert: [ HEAP_SEGS[0] ], highlight: 'heap (anon)' },
      phys: { upsert: [ bar('Heap', 65536, 65536, '-Xms64m -Xmx64m：NMT Java Heap 65536/65536') ] },
      heap: { used: 0 }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'g1CardTable.cpp', note: '卡表：64MB 堆 / 512B 一张卡' },
      pc: { thread: 'launcher', klass: null, method: 'CardTable::initialize', bci: null, kind: 'native', sym: 'CardTable::initialize@libjvm.so' },
      what: '卡表按"每 512 字节堆一个 byte"算正好 131072B：strace seq 152–154 连着三次 `mmap(NULL, 131072, PROT_NONE, …NORESERVE)`，随后 seq 210 起一页一页 commit。',
      why: '卡表是写屏障的落点（跨代引用记账），JVM 概念层没有它、实现层缺它跑不了。131072 = 67108864/512 是可复算的算术，不是抄来的常数；另两次同尺寸预留按同一规则推。',
      next: '每线程的脏卡队列：两批各 13 次 1MB 预留即将发生。',
      cite: 'facts.syscallSeq.startup seq 152–154、210–242；facts.heap.sizeBytes/512=131072；JVMS 无此规定，属 G1 实现（函数名按大小与时序推演，标 inferred）',
      maps: { upsert: [ HEAP_SEGS[0] ], highlight: 'heap (anon)' }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'inferred', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'dirtyCardQueueSet.cpp', note: 'remset 与每线程脏卡队列' },
      pc: { thread: 'launcher', klass: null, method: 'G1RemSet::initialize', bci: null, kind: 'native', sym: 'G1RemSet::initialize@libjvm.so' },
      what: 'strace 里 1MB 的匿名可写预留出现两批、每批正好 13 次（seq 134–148 与 177–205），13 = 实测 `ParallelGCThreads`；另有一次 33554432B 的块在 seq 175–176 预留后全量提交。',
      why: 'NMT 的 GC 分类是 reserved=committed=62292KB（凡预留的都提交了，因为这些都是常驻结构），这 26×1MB + 32MB + 3×128KB 就是它的主体。归属（每线程脏卡队列 / region 表 / 标记位图）在 strace 里不带符号，所以按"次数=ParallelGCThreads、总量=NMT GC"两把尺子推，标 inferred。',
      next: '堆这边齐了；接下来是 CodeCache 的 240MB 预留。',
      cite: 'facts.syscallSeq.startup（1MB MAP_ANONYMOUS 的 mmap 共 26 次，两批各 13；seq 175–176 为 33554432B 全提交）；facts.flags.ParallelGCThreads=13；facts.nmt.GC（62292/62292）',
      phys: { upsert: [ nb('GC', '卡表 + remset + region 表：NMT 实测 62292/62292') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps', mapsWindow: 'focus',
      src: { kind: 'cpp', cls: 'codeCache.cpp', note: 'CodeCache::initialize → 240MB 预留' },
      pc: { thread: 'launcher', klass: null, method: 'CodeCache::initialize', bci: null, kind: 'native', sym: 'CodeCache::initialize@libjvm.so' },
      arc: { from: 'libjvm.so', to: 'code (anon)', label: 'mmap(240MB, PROT_NONE)' },
      what: 'CodeCache 一次性预留 251658240B（= 实测 flag `ReservedCodeCacheSize`），Tab2 里那三条 `code (anon)` 的 `---p` 空隙（116668/4932/116672KB）就是它的未提交部分。',
      why: '本动画一律按解释器口径讲，但 CodeCache 依然要建：非方法代码（适配器/handler）、profile 与否的 nmethods 各占一段，`NonNMethodCodeHeapSize=7602480`、`Profiled/NonProfiledCodeHeapSize=122027880` 三个 flag 就是这三段的尺寸上限。',
      next: '三段各自提交 2555904B（rwxp），Tab2 的实心格子才出现。',
      cite: 'facts.syscallSeq.startup seq 116：mmap(NULL, 251658240, PROT_NONE, MAP_PRIVATE|MAP_ANONYMOUS|MAP_NORESERVE) = 0x716739400000；facts.flags.{ReservedCodeCacheSize,NonNMethodCodeHeapSize,ProfiledCodeHeapSize,NonProfiledCodeHeapSize}；facts.proc.maps（code (anon) ---p 三条）',
      maps: { upsert: [ SPACE_SEGS[1] ], highlight: 'code (anon)' }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'codeCache.cpp', note: '三段 CodeHeap 各 commit 2555904B' },
      pc: { thread: 'launcher', klass: null, method: 'CodeCache::initialize', bci: null, kind: 'native', sym: 'CodeHeap::reserve@libjvm.so' },
      what: 'seq 117/120/123 三次 `mmap(..., 2555904, PROT_READ|PROT_WRITE|PROT_EXEC, MAP_FIXED)` —— 三段各提交 2496KB，权限是 rwxp（可执行且可写，因为要往里生成机器码）。',
      why: '实测 `code (anon)` 在 maps 里是 rwxp 三条各 2496KB、---p 三条，Tab2 按 name+perm 归并成两行；`MemoryPoolMXBean` 也报三个 CodeHeap 的 committed 都是 2555904B（facts.pools），两边完全对得上。',
      next: 'Metaspace：64MB 的 PROT_NONE 预留。',
      cite: 'facts.syscallSeq.startup seq 117/120/123；facts.pools（三个 CodeHeap committedB=2555904）；facts.proc.labelled（Code 6 条）；facts.nmt.Code',
      maps: { upsert: [ SPACE_SEGS[0] ] },
      phys: { upsert: [ nb('Code', 'CodeCache 三段 rwxp：NMT 实测 247764/7628') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'metaspace.cpp', note: 'Metaspace::initialize → 64MB 预留' },
      pc: { thread: 'launcher', klass: null, method: 'Metaspace::initialize_metaspace', bci: null, kind: 'native', sym: 'Metaspace::initialize_metaspace@libjvm.so' },
      what: 'seq 405 一次 `mmap(NULL, 67108864, PROT_NONE, …NORESERVE)`：Metaspace 的虚拟空间预留 64MB，Tab2 里对应 `metaspace (anon)` 的 ---p 行。',
      why: '方法区在 JDK 17 的实现就是 Metaspace（Native Memory），没有永久代：类元数据与运行时常量池住在这里，字符串常量池住堆里 —— 设计文档 §三 选型 1 定了这个口径，本帧是它在地址空间里的第一次落地。',
      next: 'seq 407 就地 commit 第一块 chunk，NMT 的 Metaspace 分类从 0 变成 910KB。',
      cite: 'facts.syscallSeq.startup seq 405；facts.nmt.Metaspace（65550/910，mmapReservedKb=65536）；JVMS §2.5.4（方法区）与 HotSpot 实现的差别',
      maps: { upsert: [ SPACE_SEGS[3] ], highlight: 'metaspace (anon)' }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'metaspace.cpp', note: 'Metaspace 提交第一批 chunk' },
      pc: { thread: 'launcher', klass: null, method: 'Metachunk::allocate', bci: null, kind: 'native', sym: 'Metaspace::allocate_chunk@libjvm.so' },
      what: 'seq 407 把预留头部的 65536B 就地提交（MAP_FIXED RW），后面按 `MetaspaceSize=22020096` 的门槛逐步扩；实测 maps 里 `metaspace (anon)` 的 rw-p 两条合计 960KB。',
      why: '预留 64MB 只提交 910KB —— 和堆的"64MB 全提交"正好相反。这一格是 Tab1 上"reserved 与 committed 可以差两个数量级"的第一个例子，下一帧的 Class Space 会把它推到极端。',
      next: 'CompressedClassSpace：一次性 1GB 连续预留。',
      cite: 'facts.syscallSeq.startup seq 404、407；facts.proc.maps（metaspace (anon) rw-p 832+128KB）；facts.nmt.Metaspace.committedKb=910；facts.flags.MetaspaceSize',
      maps: { upsert: [ SPACE_SEGS[2] ] },
      phys: { upsert: [ bar('Metaspace', 65550, 910, 'NMT Metaspace：预留 64MB、只提交 910KB') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'metaspace.cpp', note: 'CompressedClassSpace 预留 1GB' },
      pc: { thread: 'launcher', klass: null, method: 'Metaspace::initialize_class_space', bci: null, kind: 'native', sym: 'initialize_class_space@libjvm.so' },
      arc: { from: 'libjvm.so', to: 'class (anon)', label: 'mmap(1GB, PROT_NONE)' },
      what: 'seq 368 一次 `mmap(NULL, 1090519040, PROT_NONE, …NORESERVE)` = 1GB 再加对齐余量：Class Space 必须一整块连续，因为它按压缩类指针寻址。',
      why: 'UseCompressedClassPointers=true + 30 位索引 ⇒ 类元数据只能放在 1GB 的连续窗口里（flags.CompressedClassSpaceSize=1073741824 实测）。这条 1GB 的 ---p 预留几乎不占物理内存，是"地址空间 ≠ 内存"最直观的一格。',
      next: '提交只发生 128KB：Tab1 的 Class 行将出现 1GB 对 248KB 的极端对比。',
      cite: 'facts.syscallSeq.startup seq 368；facts.flags.{CompressedClassSpaceSize=1073741824,UseCompressedClassPointers}；facts.proc.maps（class (anon) ---p 两条 192KB+1048256KB）；facts.nmt.Class.classSpaceReservedKb=1048576',
      maps: { upsert: [ SPACE_SEGS[5] ], highlight: 'class (anon)' }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'metaspace.cpp', note: 'Class Space commit 128KB' },
      pc: { thread: 'launcher', klass: null, method: 'Metaspace::commit_class_space', bci: null, kind: 'native', sym: 'commit_class_space@libjvm.so' },
      what: 'seq 404 只提交 65536B 起步，实测 NMT 的 Class 分类是 `reserved=1048696KB / committed=248KB`：Tab1 这一行描边框铺满整条、实心条几乎看不见。',
      why: '这是右栏 Tab1 最重要的一课：HotSpot 报的"预留 1GB"是地址空间承诺，committed 才可能占物理页，used（class space used 80K / Metaspace used 816K）又是 committed 里真被写过的部分 —— 三个数一次讲清，后面所有"内存占用"都按这三档读。',
      next: 'CDS 档案 classes.jsa 要映进 Class Space，一次就是 12072KB。',
      cite: 'facts.nmt.Class（reservedKb=1048696, committedKb=248, classSpaceUsedKb=80, metadataUsedKb=816, mmapCommittedKb=128）；facts.syscallSeq.startup seq 404；GC.heap_info（class space used 80K, committed 128K, reserved 1048576K）；facts.pools（Compressed Class Space usedB=65512）',
      maps: { upsert: [ SPACE_SEGS[4] ] },
      phys: { upsert: [ nb('Class', '预留 1GB（1048696KB）、只提交 248KB —— NMT 实测') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'arguments.cpp', note: 'UseSharedSpaces：加载 CDS 档案' },
      pc: { thread: 'launcher', klass: null, method: 'MapArchive::initialize', bci: null, kind: 'native', sym: 'MapArchive::initialize@libjvm.so' },
      what: 'seq 367 openat `lib/server/classes.jsa`，seq 369–370 两次 MAP_FIXED 映进 Class Space：4542464B + 7819264B = 12361728B = 12072KB，与 maps 里那条 `classes.jsa` rw-p 12072KB 一模一样；seq 373/374 又把 491520B 与 479232B 打进 0xfff00000 / 0xffe00000 —— 那是堆区间内部。',
      why: 'CDS 让 java.base 的类元数据"以文件映射"的形式直接进 Class Space，省掉解析与提交（NMT 单列 `Shared class space 16384/12072`）；而它打进堆底的那两个洞让 Tab2 的"堆"不再是整块 64MB：实测堆区是 63488 + 468 + 556 + 480 + 544 = 65536KB，`nmt.Heap` 仍报 65536/65536，因为 NMT 按区间记、内核按权限切行 —— 两张表口径不同，谁都没错。',
      next: '符号表与字符串表：三块 260KB/373KB/528KB 的匿名分配。classes.jsa 的三条映射（两个堆底补丁 + 12072KB 主段，Tab2 归并成一行）是这一步的效果，按规则 F1 落在下一帧。',
      cite: 'facts.syscallSeq.startup seq 367、369–371、373–374；facts.proc.maps（classes.jsa rw-p 三条 468/480/12072KB；classes.jsa 两条落在堆区间内）；facts.nmt.SharedClassSpace（16384/12072）；facts.proc.heapRows（63488+468+556+480+544=65536KB）',
      maps: { highlight: 'classes.jsa' },
      phys: { upsert: [ nb('SharedClassSpace', 'CDS 档案：NMT Shared class space 16384/12072') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'symbolTable.cpp', note: 'SymbolTable / StringTable / 各种表' },
      pc: { thread: 'launcher', klass: null, method: 'symboltable_init', bci: null, kind: 'native', sym: 'SymbolTable::the_table@libjvm.so' },
      what: 'seq 381–383 连着三块匿名可写分配（266240 / 372736 / 528384B）：符号表、字符串表与方法_profiles 相关的表在此建好。`StringTableSize=65536` 是实测 flag。Tab2 这一帧才长出 `classes.jsa` 那一行（rw-p 12072KB）—— 它是上一步 CDS 装载（seq 367–374）的效果，按规则 F1 不画在步 32。',
      why: '符号表存类名字符串（NMT Symbol 1177/1177KB，全提交、没有预留），字符串表是 interned String 的哈希桶数组。设计文档 §五 里"StringTableSize=60013"是 Windows 侧的旧值，Linux 实测是 65536，按口径纪律以 Linux 为准。',
      next: '要读字节码就得先能读 jimage：libjimage.so 即将 dlopen。',
      cite: 'facts.syscallSeq.startup seq 381–383、367–374；facts.flags.StringTableSize=65536；facts.nmt.Symbol（1177/1177）；facts.proc.maps（classes.jsa rw-p 12072KB）；facts._provenance.nmt.out',
      maps: { upsert: [ HEAP_SEGS[1] ], highlight: 'classes.jsa' },
      phys: { upsert: [ nb('Symbol', '符号表：NMT 实测 1177/1177（全提交，无预留）'),
                        nb('StringDeduplication', '字符串表本体：1/1KB') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'dlopen("libjimage.so")' },
      pc: { thread: 'launcher', klass: null, method: 'jimage::open', bci: null, kind: 'native', sym: 'init_jimage_library@libjvm.so' },
      arc: { from: 'libjvm.so', to: 'libjimage.so', label: 'dlopen()' },
      what: 'seq 64–70：两次 openat `lib/libjimage.so` + 四次 mmap（整档 28832B，切出 12288B 的 r-x 段）。读 jimage 的能力是 HotSpot 起来时按需挂进来的，不在 libjvm 里。',
      why: 'Tab2 里 `libjimage.so` 的 r--p/r-xp/rw-p 三行到这一帧才出现，紧跟着 bootstrap 阶段就要用它去 `mmap` 那个 125884KB 的 lib/modules —— 两帧连着看就是"先挂解析器、再映镜像"。',
      next: '六分类里还差 Thread/Compiler/Total：VM 级线程即将成批 clone3。',
      cite: 'facts.syscallSeq.startup seq 64–70；facts.proc.maps（libjimage.so 五行）；facts.modules（sizeBytes=128901124 → 125884KB 的 r--s 映射属下一阶段）',
      maps: { upsert: JIMAGE_SEGS, highlight: 'libjimage.so' }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'clone3 → GC Thread#0（nid 0x16489）' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm_threads', bci: null, kind: 'native', sym: 'os::create_thread@libjvm.so' },
      what: '开始建 VM 级线程。实测 `ps -T` 的 SPID 升序给出的创建顺序是：GC Thread#0(91273) → G1 Main Marker → G1 Conc#0 → G1 Refine#0 → G1 Service → VM Thread；strace seq 163–165 正是第一条（mmap 1052672 + mprotect + clone3）。',
      why: '每条线程 = 一段 16KB `---p` 护栏 + 一段 1008KB `rw-p` 栈（Tab2 里 thread (anon) 有 13/20 条，按 name+perm 归并成两行）。它们跑的不是 Java 字节码、没有 Java 栈帧，所以 pc.kind 一律 `vm`，Tab3 不为它们画栈。',
      next: '再三条 G1 线程：Main Marker / Conc#0 / Refine#0。',
      cite: 'facts.syscallSeq.startup seq 163–165；facts.threads.atMain（GC Thread#0 nid=0x16489、stackLo/Hi、stackKb=1024）；facts._provenance.threads.out（ps -T 原文顺序）；facts.proc.maps（thread (anon) 13 条 ---p + 20 条 rw-p）',
      threads: { upsert: [ T_GC0 ] },
      currentThread: 'launcher',
      phys: { upsert: [ bar('Thread', 2048, 1984, '两条线程栈的账；实测终值见下一帧') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'clone3 → G1 Main Marker（nid 0x1648a）' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm_threads', bci: null, kind: 'native', sym: 'G1MainMarkerThread::start@libjvm.so' },
      what: 'G1 Main Marker 起来（实测 nid 0x1648a、栈区间 0x7239ba020000–0x7239ba120000、1024KB）：并发标记的发起者。',
      why: 'G1 的线程名在 NMT/Thread.print 里是一等公民：`G1 Main Marker`/`G1 Conc#0`/`G1 Refine#0`/`G1 Service` 全部是 VM 级（kind=vm/gc），java.lang.Thread 那 14 条要到 bootstrap 之后才有。',
      next: 'G1 Conc#0（并发标记 worker）随后。',
      cite: 'facts.threads.vmLevelNames（7 个 VM 级线程名）；facts.threads.atMain（G1 Main Marker 的 nid/stackLo/stackHi/stackKb）；facts.nmt.Thread.count=21',
      threads: { upsert: [ T_MARKER ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'clone3 → G1 Conc#0（nid 0x1648b）' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm_threads', bci: null, kind: 'native', sym: 'G1ConcurrentMarkThread::start@libjvm.so' },
      what: 'G1 Conc#0：并发标记线程（`ConcGCThreads=3` 是上限，此刻只有 #0 一条）。strace seq 168–170 是它的 mmap+mprotect+clone3 三连。',
      why: '编号从 0 开始说明"还会按条件加条数"；本动画按 -Xmx64m 这一档只画实测存在的那一条，多余的编译/标记 worker 一律画成"存在但空转"（设计文档 §二 非目标）。',
      next: 'G1 Refine#0（脏卡精化）与 G1 Service（refinement/平衡）。',
      cite: 'facts.syscallSeq.startup seq 168–170；facts.flags.ConcGCThreads=3；facts.threads.atMain（G1 Conc#0 nid=0x1648b）',
      threads: { upsert: [ T_CONC ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'clone3 → G1 Refine#0（nid 0x1648c）' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm_threads', bci: null, kind: 'native', sym: 'G1RefineThread::start@libjvm.so' },
      what: 'G1 Refine#0 与它要消费的队列正好对上前面那 13 条每线程脏卡队列：写屏障把脏卡塞进队列，refinement 线程慢慢处理成 remembered set。',
      why: '这一帧把"内存子系统"和"线程"接上：G1 的卡表/队列是数据结构，refine 线程是消费者；两者都在 meminit 建好，但一个 Java 对象都还没分配。',
      next: 'G1 Service 之后就是 VM Thread —— 整个 VM 的"操作码派发者"。',
      cite: 'facts.threads.atMain（G1 Refine#0 nid=0x1648c）；facts.syscallSeq.startup（1MB 队列 26 次 mmap）；facts.flags.ParallelGCThreads=13',
      threads: { upsert: [ T_REFINE ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'clone3 → G1 Service（nid 0x1648d）' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm_threads', bci: null, kind: 'native', sym: 'G1ServiceThread::start@libjvm.so' },
      what: 'G1 Service 起来（实测 nid 0x1648d）：G1 的周期性服务（缓冲区平衡、remark 触发）挂在这条线程上。',
      why: '到这一帧，G1 家族的 5 条 worker 全齐（GC Thread#0 / Main Marker / Conc#0 / Refine#0 / Service），差最后一条：VM Thread。',
      next: 'VM Thread：所有 VMOperation（GC、安全点、dump）的派发者。',
      cite: 'facts.threads.atMain（G1 Service nid=0x1648d、state=runnable）；facts.threads.vmLevelNames',
      threads: { upsert: [ T_SVC ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'clone3 → VM Thread（nid 0x1648e）' },
      pc: { thread: 'vm', klass: null, method: null, bci: null, kind: 'vm' },
      what: '最后一条 VM 级线程 VM Thread（实测 nid 0x1648e、栈 0x7239b8d62000–0x7239b8e62000）。它在 `os::create_thread + start` 之后立刻进入 `WatcherThread::sleep` 等 VMOperation。',
      why: 'VM Thread 没有 Java 栈帧、也没有 `java.lang.Thread` 对象 —— 这是"线程三件套（Java 对象 / JavaThread / 内核线程）只对 JavaThread 成立"的第一个反例，V8 那组断言里 `kind != java` 的线程不检查三件套就是为它留的口子。',
      next: 'currentThread 交给 VM Thread 看一眼：此刻 6 条 VM 级线程 + 0 条 Java 线程。',
      cite: 'facts.threads.atMain（VM Thread 的 nid/stackLo/stackHi）；facts.syscallSeq.startup seq 172–174；hotspot/src/share/vm/runtime/vmThread.cpp',
      threads: { upsert: [ T_VM ] },
      currentThread: 'vm'
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'thread.cpp', note: 'create_vm_threads：JavaThread 仍未创建' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm', bci: null, kind: 'native', sym: 'Threads::create_vm_threads@libjvm.so' },
      what: '六条 VM 级线程在 Tab3 里排成一列，全部 kind=vm/gc、pc.kind=vm；`java.lang.Thread` 对象一个都没有，`mt.loadedCount` 仍是 0。',
      why: '为什么"线程"归在内存子系统这一阶段：每条线程都要一段栈（NMT Thread 分类），而 `main` 的 JavaThread 要等 system_initialize 之后才建 —— 顺序是 HotSpot 写死的，动画不能提前画。',
      next: '最后几张表（安全点/监视器/Arena chunk）补完，NMT 分类就该齐了。',
      cite: 'facts.threads.javaLevelCount=21 / vmLevelCount=7 / nmtCount=21 / osTaskCount=22；facts.threads.countReconciliation；facts.nmt.Thread.count=21（实测终值）',
      currentThread: 'launcher',
      phys: { upsert: [ nb('Thread', '实测终值 21558/970KB（thread #21）：本帧之后只增不减') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'init.cpp', note: 'init_globals 尾声：Safepoint / Monitor / Arena' },
      pc: { thread: 'launcher', klass: null, method: 'init_globals', bci: null, kind: 'native', sym: 'init_globals@libjvm.so' },
      what: '剩下的都是小账：Safepoint 8KB、Synchronization（ObjectMonitor 池）35KB、ObjectMonitors 1KB、Arena Chunk 2484KB、Internal 212KB、NMTItself 136KB、Serviceability 1KB。',
      why: 'NMT 的分类表本来就是"一格一格加出来的"：把小项也画出来，读者才知道 Tab1 里那 153895KB 的 committed 不是估的 —— 每一项都能从 `jcmd VM.native_memory summary` 里逐行对上。',
      next: 'Compiler 分类（C1/C2 的线程与内存）之后做总账对平。',
      cite: 'facts.nmt（Safepoint 8/8、Synchronization 35/35、Arena 2484/2484、Internal 212/212、NMTItself 136/136、Serviceability 1/1、ObjectMonitors 1/1）',
      phys: { upsert: [ nb('Safepoint', '安全点数据结构：8/8KB'), nb('Synchronization', 'ObjectMonitor 池：35/35KB'),
                        nb('Arena', 'HotSpot 的 arena 分配器：2484/2484KB'), nb('Internal', '内部结构：212/212KB'),
                        nb('NMTItself', 'NMT 自己的开销：136/136KB') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'compiler.cpp', note: '编译线程与 Compiler 分类' },
      pc: { thread: 'launcher', klass: null, method: 'init_globals', bci: null, kind: 'native', sym: 'CICompilerCount@libjvm.so' },
      what: 'Compiler 分类 171/171KB：编译线程（`CICompilerCount=12`，实测这台 16 核机器的 ergonomic 结果）的内存账。本动画一律按解释器口径讲，所以这些线程此后只"存在且空转"。',
      why: '画它的原因是设计文档 §二 明确"不做 JIT 机器码"：把这 171KB 标出来，读者知道编译线程确实在、但我们不跟它走。C1/C2 的 JavaThread 在 bootstrap 之后成批出现。',
      next: '做总账：Total reserved/committed 与 RSS/VSZ 三方对平。',
      cite: 'facts.nmt.Compiler（171/171）；facts.flags.{CICompilerCount=12,origin.CICompilerCount=ergonomic}；facts.mem.cores=16；设计文档 §二（不做 JIT 机器码）',
      phys: { upsert: [ nb('Compiler', 'C1/C2 编译期数据结构：171/171KB'),
                        nb('Module', 'jimage 索引：14/14KB') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'inferred', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'nativeMemoryTracking.cpp', note: 'NMT 总账：三级台阶对平' },
      pc: { thread: 'launcher', klass: null, method: 'NMT::report', bci: null, kind: 'native', sym: 'NativeCallStack@libjvm.so' },
      what: '三级台阶现在能一次读完：物理 RAM 32865936KB（MemTotal）→ 进程 reserved 1532019KB（NMT Total）→ committed 153895KB；实测 smaps_rollup 的 Rss 44228KB / Vsz 2992160KB 是另一套口径。',
      why: 'NMT Total 的 1532019KB 与内核 Vsz 2992160KB 差了 1.45GB，差集正是 glibc arena 与 libjvm/libstdc++ 这类"HotSpot 不记账的映射"（nmt=null）—— 两个数都实测，但绝不能互相解释，这就是"口径纪律"的具体形状。',
      next: '收尾：确认六分类齐、Class 行的极端对比、堆 size 64MB/region 1MB。',
      cite: 'facts.nmt.total（reservedKb=1532019, committedKb=153895）；facts.mem.memTotalKb；facts.proc.rollup（rssKb=44228, vszKb=2992160）；facts._provenance.nmt.out（jcmd 原文）',
      phys: { upsert: [ bar('Total', 1532019, 153895, 'NMT 合计：预留 / 提交（jcmd VM.native_memory summary 实测）'),
                        bar('RSS', 44228, 44228, 'smaps_rollup Rss：挂住时实测的常驻页'),
                        bar('VSZ', 2992160, 2992160, 'smaps_rollup Vsz：进程地址空间总量') ] }
    },
    {
      scene: 'startup', phase: 'meminit', tag: 'verified', layer: 'hotspot', focus: 'phys',
      src: { kind: 'os', cls: null, note: 'init_globals 返回 → system_initialize（收尾帧）' },
      pc: { thread: 'launcher', klass: null, method: 'create_vm', bci: null, kind: 'native', sym: 'system_initialize@libjvm.so' },
      what: 'meminit 收图：Tab1 六分类齐（Heap 65536/65536、Class 1048696/248、Thread 21558/970、Code 247764/7628、GC 62292/62292、Compiler 171/171）；Tab2 从 launch 的 32 行长成 45 行（本阶段新增 13 行 name+perm）。',
      why: '本阶段要留下的结论是那个极端对比：`Class` 行预留 1GB、只提交 248KB，而堆是 64MB 全提交。同一栏里两种截然不同的 reserved/committed 比例，才撑得起"地址空间承诺 ≠ 物理内存占用"这一课（V11 的抽查项也钉在这里）。',
      next: '阶段 bootstrap：SystemDictionary 从 jimage 里读第一个 class 的字节，Tab3 才开始有东西。',
      cite: 'facts.nmt（六分类逐项）；facts.proc.labelled（Heap 3 / Class 4 / Code 6 / Metaspace 4 / Thread 33 条实测映射）；facts.heap.{size,regionSize}',
      currentThread: 'launcher',
      mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0 },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young', used: 0 }
    }
  );
})();
