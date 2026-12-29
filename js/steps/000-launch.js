// 阶段 launch（目标 18 帧 / 步 0–17）：shell fork+execve → 内核建 mm_struct → ELF 装载 →
// ld.so 按 DT_NEEDED 解析 libz/libjli/libc → 重定位 → main → JLI_Launch → dlopen("libjvm.so") →
// ContinueInNewThread（新 pthread）→ dlsym → JNI_CreateJavaVM。
//
// 本阶段的所有数值出处：facts.launcher（file/readelf -h/-d）、facts.syscallSeq.startup
// （strace -e trace=mmap,mprotect,openat,clone3，seq 即过滤后序号）、facts.proc.maps（213 条实测映射）、
// facts.flags / facts.cmd。maps 里查不到的段一律不画。
// 规则 F1：每帧的 src 是"即将执行"的那一步，本帧的 maps/phys 只落"上一步已经完成"的效果。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var seg = JVM.seg;

  // ld.so / libc / java 自身在实测 maps 里都是多行（r--p 不止一条），Tab2 按 name+perm 归并成一行。
  var LD_RO = seg('ld-linux-x86-64.so.2', 'ld-linux-x86-64.so.2', 'r--p');
  var LD_RW = seg('ld-linux-x86-64.so.2', 'ld-linux-x86-64.so.2', 'rw-p');
  var Z_RO = seg('libz.so.1.3', 'libz.so.1.3', 'r--p');
  var Z_X = seg('libz.so.1.3', 'libz.so.1.3', 'r-xp');
  var Z_RW = seg('libz.so.1.3', 'libz.so.1.3', 'rw-p');
  var JLI_RO = seg('libjli.so', 'libjli.so', 'r--p');
  var JLI_X = seg('libjli.so', 'libjli.so', 'r-xp');
  var JLI_RW = seg('libjli.so', 'libjli.so', 'rw-p');
  var C_RO = seg('libc.so.6', 'libc.so.6', 'r--p');
  var C_RW = seg('libc.so.6', 'libc.so.6', 'rw-p');
  var EXE_RO = seg('java', 'java', 'r--p');
  var EXE_RW = seg('java', 'java', 'rw-p');
  var BRK = seg('[heap]', '[heap]', 'rw-p');
  var JVM_RO = seg('libjvm.so', 'libjvm.so', 'r--p');
  var JVM_X = seg('libjvm.so', 'libjvm.so', 'r-xp');
  var JVM_RW = seg('libjvm.so', 'libjvm.so', 'rw-p');
  var CXX_RO = seg('libstdc++.so.6.0.33', 'libstdc++.so.6.0.33', 'r--p');
  var CXX_X = seg('libstdc++.so.6.0.33', 'libstdc++.so.6.0.33', 'r-xp');
  var CXX_RW = seg('libstdc++.so.6.0.33', 'libstdc++.so.6.0.33', 'rw-p');
  var M_RO = seg('libm.so.6', 'libm.so.6', 'r--p');
  var M_X = seg('libm.so.6', 'libm.so.6', 'r-xp');
  var M_RW = seg('libm.so.6', 'libm.so.6', 'rw-p');
  var GCC_RO = seg('libgcc_s.so.1', 'libgcc_s.so.1', 'r--p');
  var GCC_X = seg('libgcc_s.so.1', 'libgcc_s.so.1', 'r-xp');
  var GCC_RW = seg('libgcc_s.so.1', 'libgcc_s.so.1', 'rw-p');
  var GUARD = seg('thread (anon)', 'thread (anon)', '---p');
  var STACK1M = seg('thread (anon)', 'thread (anon)', 'rw-p');

  // 本阶段结束时地址空间里活着的全部段（meminit 的锚点必须整张端上来，V10 专查漏画）。
  // 锚点走的是 merge.snapshot()，它不按 name#perm 去重，所以这里自己收一遍。
  JVM.LAUNCH_SEGS = (function () {
    var all = JVM.STAGE.launch.concat([
      LD_RO, LD_RW, Z_RO, Z_X, Z_RW, JLI_RO, JLI_X, JLI_RW, C_RO, C_RW,
      EXE_RO, EXE_RW, BRK, JVM_RO, JVM_X, JVM_RW,
      CXX_RO, CXX_X, CXX_RW, M_RO, M_X, M_RW, GCC_RO, GCC_X, GCC_RW, GUARD, STACK1M
    ]), out = [], seen = {}, i, k;
    for (i = 0; i < all.length; i++) {
      k = all[i].name + '#' + all[i].perm;
      if (seen[k]) continue;
      seen[k] = 1; out.push(all[i]);
    }
    return out;
  })();

  function rss(kb, note) {
    return { cat: 'RSS', reservedKb: kb, committedKb: kb, note: note };
  }

  S.push(
    {
      scene: 'startup', phase: 'launch', anchor: true, tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'execve("/usr/bin/java")' },
      pc: null, currentThread: 'launcher',
      what: 'shell fork + execve("/usr/bin/java")：内核给新进程建 mm_struct，ELF 装载器把 launcher 自己映进地址空间。',
      why: '这一步和 JVM 一点关系都没有 —— HotSpot 的代码还躺在 libjvm.so 里没被加载。JVM 动画必须从这儿起，否则后面所有地址都无从解释。',
      next: 'ld.so 接手，按 DT_NEEDED 去找 libz.so.1 / libjli.so / libc.so.6。',
      cite: 'facts.launcher.javaFileDesc（file 实测：ELF 64-bit LSB pie executable, interpreter /lib64/ld-linux-x86-64.so.2）；实测偏移见 facts.proc.maps',
      threads: { upsert: [
        { tid: 'launcher', name: 'java (launcher)', kind: 'native', state: 'RUNNABLE', stackBase: 0x7FFCCD0FD000, stackKb: 132,
          pc: { thread: 'launcher', klass: null, method: null, bci: null, kind: 'native', sym: '_start' },
          frames: [], nativeFrames: [ { sym: '_start', lib: 'java', off: 0x1050 } ] }
      ] },
      heap: { base: null, size: 0, regionSize: 0, used: 0, upsert: [] },
      mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0, classes: [] },
      maps: { base: JVM.MAPS_BASE, upsert: [
        JVM.seg('java', 'java', 'r-xp'),
        JVM.seg('ld-linux-x86-64.so.2', 'ld-linux-x86-64.so.2', 'r-xp'),
        JVM.seg('libc.so.6', 'libc.so.6', 'r-xp'),
        JVM.seg('[stack]', '[stack]', 'rw-p', { nmt: 'Thread' }),
        JVM.seg('[vdso]', '[vdso]', 'r-xp')
      ] },
      phys: { upsert: [
        { cat: 'MemTotal', reservedKb: (JVM.FACTS.mem && JVM.FACTS.mem.memTotalKb) || 0, committedKb: (JVM.FACTS.mem && JVM.FACTS.mem.memTotalKb) || 0, note: '整机物理内存（facts.mem）' },
        { cat: 'MemAvailable', reservedKb: (JVM.FACTS.mem && JVM.FACTS.mem.memAvailableKb) || 0, committedKb: (JVM.FACTS.mem && JVM.FACTS.mem.memAvailableKb) || 0, note: '整机可用（facts.mem）' },
        rss(5200, 'launcher 自己的常驻页：实测只在挂住时取过整进程的 44228KB，这一格按已映射的文件段推')
      ] },
      term: { lines: [''] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'ld.so 自举：openat("/etc/ld.so.cache")' },
      pc: { thread: 'launcher', klass: null, method: null, bci: null, kind: 'native', sym: '_dl_main' },
      what: '动态链接器 `_dl_main` 先读 `/etc/ld.so.cache`（一次 openat + 一次 39159B 的 PROT_READ mmap），把"库名 → 绝对路径"的表拿到手；可执行文件本身此时还是那 5 段。',
      why: '后面每一句 "把 libjli.so 映进来" 都靠这张缓存表定位，找不到才会去撞默认路径 —— strace 里 20 条 ENOENT/ENOTDIR 探路就是这么被丢掉的（facts.syscallSeq.note）。',
      next: '按 DT_NEEDED 的顺序装载第一个库：libz.so.1（seq 4–8）。',
      cite: 'facts.syscallSeq.startup seq 2–3（strace 原文 args/ret）；facts.launcher.needed',
      maps: { highlight: 'ld-linux-x86-64.so.2' },
      evidence: { cmd: 'strace -qq -e trace=mmap,openat,mprotect,clone3 java -Xms64m -Xmx64m … Hello', out: [
        '2 openat(AT_FDCWD, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3',
        '3 mmap(NULL, 39159, PROT_READ, MAP_PRIVATE, 3, 0) = 0x716758197000' ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'DT_NEEDED #1：mmap libz.so.1' },
      pc: { thread: 'launcher', klass: null, method: null, bci: null, kind: 'native', sym: '_dl_map_object' },
      what: '上一步的 ld.so.cache 已到手（seq 2–3：一次 openat + 一次 39159B 的 PROT_READ mmap），"库名 → 绝对路径"的表可以查了；这一步按 DT_NEEDED 的第 1 项去 mmap `libz.so.1`。右栏 Tab2 仍是 execve 那 5 行 —— cache 的映射在实测 maps 里不成具名行，而 ld.so 自己的 r--p/rw-p 两行还要等 seq 21–25 的 mprotect。',
      why: '一个 .so 被切成多段是 ELF 程序头的事：可执行段、只读段、可写段权限不同，内核按段各建一条映射，Tab2 里同一个文件因此占好几行。但"把只读段改成 r--p"（RELRO 收尾）是 seq 21–25 那五次 mprotect，实测对象横跨 libc(0x716758000000)/libz(0x716758195000)/libjli(0x716758179000)/exe(0x5a40a1046000)/ld(0x7167581e1000) —— 它排在三个库都进来之后，所以本帧按规则 F1 不许画 ld 的那两行，它落在步 6。',
      next: 'libz 的四次 mmap（110744B 整档读入 → 切 r-x/r--/rw-）的效果在下一帧上图；libjli.so 紧跟其后。',
      cite: 'facts.syscallSeq.startup seq 2–3（cache）、seq 4–8（libz 的五次调用）、seq 21–25（RELRO mprotect 的五处落点）；facts.proc.maps（ld-linux-x86-64.so.2 五行，r--p 三条）',
      maps: { highlight: 'ld-linux-x86-64.so.2' }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'DT_NEEDED #2：openat + mmap libjli.so' },
      pc: { thread: 'launcher', klass: null, method: null, bci: null, kind: 'native', sym: '_dl_map_object' },
      what: '`libz.so.1` 已经在地址空间里了（strace seq 4–8：整档 110744B + 切出 73728B 的 r-x 段）。这一步轮到 `libjli.so` —— 按 rpath `$ORIGIN:$ORIGIN/../lib` 找到的那条相对路径。',
      why: 'libz 是压缩 class 流要用到的；`libjli`（JVM Launch Interface，实测 78040B）才是读懂命令行、找到并 dlopen `libjvm.so` 的角色，而 `java` 这个可执行文件只有 14464B，是个壳。',
      next: 'libjli 的三段落位后，最后一个 DT_NEEDED 是 libc.so.6。',
      cite: 'facts.syscallSeq.startup seq 4–8 与 seq 9（openat ".../bin/../lib/libjli.so"）；facts.launcher.{javaBytes=14464,libjliBytes=78040,rpath,needed}',
      maps: { upsert: [ Z_RO, Z_X, Z_RW ], highlight: 'libjli.so' },
      evidence: { cmd: 'readelf -d $JAVA/bin/java | grep -E "NEEDED|RPATH"', out: [
        ' (NEEDED) Shared library: [libz.so.1]',
        ' (NEEDED) Shared library: [libjli.so]',
        ' (NEEDED) Shared library: [libc.so.6]',
        ' (RPATH)  Library rpath: [$ORIGIN:$ORIGIN/../lib]' ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'DT_NEEDED #3：openat + mmap libc.so.6' },
      pc: { thread: 'launcher', klass: null, method: null, bci: null, kind: 'native', sym: '_dl_relocate_object' },
      what: 'libjli 的三段（实测 r--p 12KB / r-xp 40KB / rw-p 4KB；maps 里 libjli 有五行，另两段 r--p 零头是 8KB 与 4KB）已落位；这一步 ld.so 去装载依赖表的最后一项 libc.so.6 —— 它也是 `java` 的 DT_NEEDED 之一。',
      why: '一个阶段一个阶段看，才知道"JVM 起来之前进程里已经有多少东西"：libjli 那 40KB 的 r-xp 段就是接下来 JLI_Launch 的代码所在地，而 24MB 的 libjvm 此刻还一个字节都没进来。',
      next: 'libc 全家桶（1572KB 的 r-xp + 两段只读 + TLS）落位，然后 mprotect 收尾、跳到 `main`。',
      cite: 'facts.proc.maps（libjli 三行，perm 齐全）；facts.launcher.libjliBytes=78040；facts.syscallSeq.startup seq 9–13',
      maps: { upsert: [ JLI_RO, JLI_X, JLI_RW ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', line: 159, expect: 'main' },
      pc: { thread: 'launcher', klass: null, method: 'main', bci: null, kind: 'native', sym: 'main@java' },
      what: 'libc 的映射到位（Tab2 里 `libc.so.6` 的 r--p/rw-p 两行补上）；`__libc_start_main` 之后按 ELF 头里的入口 `0x1330` 走到 `main(argc, argv, env)`。',
      why: 'maps 里 libc 有 5 行、`r--p` 出现三次，Tab2 按 name+perm 归并 —— 这就是"OS 视角"和"文件视角"对不上的正常现象，别把行数当成库的个数。',
      next: 'main 里第一件事就是 JLI_Launch：命令行还没被任何人解释过。',
      cite: 'facts.syscallSeq.startup seq 14–19（libc 的 5 次 mmap）；facts.launcher.{entryPoint=0x1330,elfType}；facts.proc.maps（libc 5 行）',
      maps: { upsert: [ C_RO, C_RW ], highlight: 'libc.so.6' }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', line: 159, expect: 'JLI_Launch' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'JLI_Launch' },
      what: '重定位与 RELRO 收尾都已发生：seq 21–25 的五次 `mprotect(…, PROT_READ)` 把 ld.so / libz / libjli / libc 与 `java` 自己的只读段定格成 `r--p`，Tab2 因此多出 `ld-linux-x86-64.so.2` 的 r--p/rw-p 两行与 `java` 的 r--p/rw-p 两行，`[heap]`（brk 堆，实测 284KB）也被第一次 malloc 撑出来。JLI_Launch 即将接手。',
      why: '这五处 mprotect 排在 libc(14–19) 之后、jvm.cfg(26) 之前，所以它们的效果只能画在"libc 已落位、main 已进函数"的这一帧，不能提前到步 2 那句"即将 mmap libz"里（规则 F1）。另外注意 `[heap]` 这 284KB 属于 glibc 的 brk 堆，是 launcher 与 libjli 自己处理字符串用的 —— 它和后面 JVM 那 64MB 的 Java 堆不是一回事，Tab2 里两者离得很远（一个在 0x5642…，一个在 0xfc000000）。',
      next: 'JLI_Launch 把 -Xms64m/-Xmx64m 收进 java_options，把 `Hello` 认成主类。',
      cite: 'facts.proc.maps（java 5 行、ld-linux 5 行、[heap] rw-p 284KB）；facts.syscallSeq.startup seq 21–25（五次 mprotect 的五个不同基址）；右栏 Tab1 的 RSS 按已映射文件段推',
      maps: { upsert: [ LD_RO, LD_RW, EXE_RO, EXE_RW, BRK ] },
      phys: { upsert: [ rss(6100, '映射完 launcher + 四个库之后的常驻页：按已映射文件段推演'),
                        { cat: 'Total', reservedKb: 0, committedKb: 0, note: 'NMT 还没开始记账' } ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', note: 'CreateExecutionEnvironment' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'CreateExecutionEnvironment' },
      what: '启动器先检查命令行中影响 VM 选择的选项，定位运行环境。这里列出本次启动参数。',
      why: '完整的 ParseArguments 在装入 VM 库之后。堆大小等参数还要等到 HotSpot 解析。',
      next: '读取 lib/jvm.cfg，选出 server VM。',
      cite: 'OpenJDK 17 · libjli/java.c JLI_Launch、JavaMain 与 Unix java_md.c LoadJavaVM · /proc/<pid>/cmdline 仅记录输入',
      evidence: { cmd: 'cat /proc/<pid>/cmdline（jcmd VM.command_info 同）', out: [
        'java -Xms64m -Xmx64m -XX:-UseAdaptiveSizePolicy -XX:NativeMemoryTracking=summary',
        '     -cp /tmp/jvm-facts/classes Hello' ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'openat("$JAVA/lib/jvm.cfg")' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'CreateExecutionEnvironment' },
      what: 'strace 在这里的第一个 HotSpot 侧动作是 openat `$JAVA/lib/jvm.cfg`：libjli 挑出要用的 VM 实现（`server`），拼出 `lib/server/libjvm.so` 这个路径。',
      why: '"JVM"不是编译进 `java` 里的，是一个可替换的实现名 —— jvm.cfg 里换一行就能让同一个 launcher 去 dlopen 别的 .so。这一帧讲的就是"虚拟机是被挑出来的"。',
      next: 'openat + 一次 20500432B 的 PROT_READ 整档映射：libjvm 进场。',
      cite: 'facts.syscallSeq.startup seq 26（openat ".../lib/jvm.cfg" = 3）→ seq 27（openat ".../lib/server/libjvm.so" = 3）；facts.launcher.jvmDllOrSoPath',
      maps: { highlight: 'java' }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'mmap(20500432, PROT_READ) libjvm.so' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'LoadJavaVM' },
      what: '`libjvm.so` 被打开并按整档只读方式 mmap（20500432B）—— ld.so 的习惯做法：先把整个文件读进地址空间，再按程序头切片。',
      why: '这一步之后 strace 立刻出现第二次 openat `/etc/ld.so.cache`（seq 33）：libjvm 自己也有 DT_NEEDED，动态链接器要递归解一遍。23MB 的 HotSpot 全部代码从这一刻起才算"在机器里"。',
      next: '切 r-x/r--/rw- 三段（seq 29–31），libjvm 才真正可执行。',
      cite: 'facts.syscallSeq.startup seq 27–28、33；facts.launcher.jvmBytes=24245448；facts.proc.maps（libjvm r--p 2372KB）',
      maps: { upsert: [ JVM_RO ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'dlopen("libjvm.so") 落地：切三段 + mprotect' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'LoadJavaVM → dlopen' },
      arc: { from: 'libjli.so', to: 'libjvm.so', label: 'dlopen()' },
      what: 'libjli 用 dlopen 把 libjvm.so 装完：实测 maps 里它是 r--p 2372KB / r-xp 13772KB / r--p 2568KB / r--p 736KB / rw-p 212KB 五行，Tab2 归并成 r--p/r-xp/rw-p 三行。',
      why: 'JVM 不是链接进 java 可执行文件的，是运行时按 JRE_LIBRARY 找出来的动态库。这解释了 Tab2 里为什么 libjvm.so 要占三段（r-xp/r--p/rw-p）—— 而 r--p 那一行背后其实是三条不同的只读段。',
      next: 'libjvm 的 DT_NEEDED 还没解：libstdc++/libm/libgcc_s 三家的九行即将出现。',
      cite: 'OpenJDK 17 · libjli/java.c JLI_Launch、JavaMain 与 Unix java_md.c LoadJavaVM · facts.proc.maps、syscallSeq.startup seq 29–32',
      maps: { upsert: [ JVM_X, JVM_RW ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'libjvm 的 DT_NEEDED：libstdc++ / libm / libgcc_s' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: '_dl_map_object' },
      what: '递归解析 libjvm 的依赖：`libstdc++.so.6`（整档 2609472B）、`libm.so.6`（950296B）、`libgcc_s.so.1`（185256B）各自被切成 r--p/r-xp/rw-p，一共九行进 Tab2。',
      why: 'C++ 运行时与 libm 是 HotSpot 的私有依赖，libgcc_s 负责 unwind —— 这三个库从来不出现在 `java` 的 DT_NEEDED 里，只在 dlopen libjvm 时才被牵进来，是"谁真正把 libjvm 拖进进程"的旁证。',
      next: '依赖就绪，LoadJavaVM 查找 JNI_CreateJavaVM 入口。',
      cite: 'facts.syscallSeq.startup seq 35–50（三次 openat + libstdc++ 5 次 / libm 4 次 / libgcc_s 4 次 mmap，合计 13 次）；facts.proc.maps（三个库各 5 行）',
      maps: { highlight: 'libstdc++.so.6.0.33' }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', note: 'LoadJavaVM → dlsym → ParseArguments' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'LoadJavaVM → dlsym → ParseArguments' },
      what: 'LoadJavaVM 用 dlsym 取得 JNI_CreateJavaVM 函数指针。ParseArguments 接着解析启动参数，JVMInit 准备工作线程栈。',
      why: '库已加载，此时还没有调用创建 VM 的函数。Linux 线程栈的 mmap 对应采样序列 55。',
      next: 'pthread_create 通过 clone3 启动执行 JavaMain 的线程。',
      cite: 'OpenJDK 17 · libjli/java.c JLI_Launch、JavaMain 与 Unix java_md.c LoadJavaVM · facts.syscallSeq.startup seq 55',
      maps: { upsert: [ CXX_RO, CXX_X, CXX_RW, M_RO, M_X, M_RW, GCC_RO, GCC_X, GCC_RW ], highlight: 'thread (anon)' }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'clone3(CLONE_VM|CLONE_THREAD|…) → 92189' },
      pc: { thread: 'launcher', klass: null, method: 'JLI_Launch', bci: null, kind: 'native', sym: 'pthread_create' },
      what: '上一步的 mmap 交出成对的两行：`thread (anon)` 16KB 的 `---p` 护栏页 + 1008KB 的 `rw-p` 栈（16+1008 = 1024KB = ThreadStackSize）。clone3 还没执行，所以右栏 Tab3 里仍只有 launcher 这一条 native 线程。',
      why: '护栏页的作用是在栈溢出时立刻 SIGSEGV 而不是静悄悄踩到别的映射；它权限是 `---p`，所以 Tab2 画成斜纹的空隙而不是实心块。',
      next: 'clone3 返回 92189：这条新线程从 thread_start 起跑，最终落到 JNI_CreateJavaVM。',
      cite: 'facts.proc.maps（thread (anon) 13 条 ---p 各 16KB + 20 条 rw-p 各 1008/1024KB）；facts.syscallSeq.startup seq 55–56；facts.flags.ThreadStackSize=1024',
      maps: { upsert: [ GUARD, STACK1M ] }
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'os', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', note: 'ThreadJavaMain → JavaMain' },
      pc: { thread: 'launcher', klass: null, method: 'JavaMain', bci: null, kind: 'native', sym: 'ThreadJavaMain → JavaMain' },
      what: '新线程运行 JavaMain，启动线程等待它返回。图中 launcher 从这里起跟踪执行 JavaMain 的线程。',
      why: 'Linux 上 JVMInit 通常另建线程，让启动器指定栈大小。不同采集运行的线程编号不能直接对应。',
      next: 'InitializeJVM 准备通过已保存的函数指针调用 VM。',
      cite: 'facts.threads.atMain[0]（name=main #1、nid=0x16488、stackLo/stackHi/stackKb 来自 thr.log）；facts.syscallSeq.startup seq 56；facts._provenance.threads.note',
      threads: { upsert: [
        { tid: 'launcher', name: 'java (create_vm)', kind: 'native', state: 'RUNNABLE', stackBase: 0x7239BB400000, stackKb: 1024,
          pc: { thread: 'launcher', klass: null, method: 'JavaMain', bci: null, kind: 'native', sym: 'thread_start@libc.so.6' },
          frames: [], nativeFrames: [ { sym: 'thread_start', lib: 'libc.so.6', off: 0x00089070 }, { sym: 'JavaMain', lib: 'libjli.so', off: 0x004000 } ] }
      ] },
      phys: { upsert: [ { cat: 'Thread', reservedKb: 1024, committedKb: 1024, note: '此刻只有一条线程栈的账；实测终值 21558/970KB（thread #21）到 meminit 之后再对' } ] }
    },
    {
      mode: '回看',
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', note: 'InvocationFunctions.CreateJavaVM' },
      pc: { thread: 'launcher', klass: null, method: 'InitializeJVM', bci: null, kind: 'native', sym: 'InvocationFunctions.CreateJavaVM' },
      arc: { from: 'libjli.so', to: 'libjvm.so', label: 'dlsym()' },
      what: '回看函数地址的来源。LoadJavaVM 早在创建线程前就已查到 JNI_CreateJavaVM，连线表示保存的入口。',
      why: 'InitializeJVM 准备 JavaVMInitArgs 后才通过函数指针调用它。',
      next: 'JavaMain 调用 InitializeJVM，控制流进入 HotSpot。',
      cite: 'OpenJDK 17 · libjli/java.c JLI_Launch、JavaMain 与 Unix java_md.c LoadJavaVM'
    },
    {
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'java.c', note: 'ifn->CreateJavaVM → JNI_CreateJavaVM' },
      pc: { thread: 'launcher', klass: null, method: 'InitializeJVM', bci: null, kind: 'native', sym: 'ifn->CreateJavaVM → JNI_CreateJavaVM' },
      what: 'InitializeJVM 现在通过已保存的函数指针调用 JNI_CreateJavaVM。',
      why: '调用会进入 HotSpot 的 Threads::create_vm，成功返回时启动器才拿到 JavaVM 和 JNIEnv。',
      next: 'HotSpot 解析 VM 选项。',
      cite: 'OpenJDK 17 · libjli/java.c JLI_Launch、JavaMain 与 Unix java_md.c LoadJavaVM → hotspot/share/prims/jni.cpp',
      evidence: null
    },
    {
      evidence: { cmd: 'java -Xms64m -Xmx64m -XX:+PrintFlagsFinal -version', out: [
        '    uintx HeapBaseMinAddress    = 2147483648    {manageable}',
        '     size_t InitialHeapSize     = 67108864      {product} {command line}',
        '     size_t MaxHeapSize         = 67108864      {product} {command line}',
        '     size_t G1HeapRegionSize    = 1048576       {product} {ergonomic}',
        '    uintx ReservedCodeCacheSize = 251658240     {product} {ergonomic}' ] },
      scene: 'startup', phase: 'launch', tag: 'inferred', layer: 'hotspot', focus: 'maps',
      src: { kind: 'cpp', cls: 'arguments.cpp', note: 'Arguments::parse' },
      pc: { thread: 'launcher', klass: null, method: 'Threads::create_vm', bci: null, kind: 'native', sym: 'Arguments::parse' },
      what: 'HotSpot 解析 VM 选项。这里 -Xms64m 和 -Xmx64m 使初始堆和最大堆均为 64 MiB。',
      why: 'PrintFlagsFinal 展示参数的最终值。初始化还会根据平台和 GC 策略调整部分默认值。',
      next: '创建 C++ 主 JavaThread，再进入 init_globals。',
      cite: 'OpenJDK 17 · thread.cpp Threads::create_vm → arguments.cpp · facts.flags',
      currentThread: 'launcher',
      phys: { upsert: [ rss(9800, 'libjvm 13.4MB 的 r-xp 段刚被映射、还没大量触碰：按已映射文件段推演') ] }
    }
  );
})();
