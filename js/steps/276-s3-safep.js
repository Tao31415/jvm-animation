// 阶段 s3-safep（目标 4 帧 / 步 276–279）：GC 安全点 —— SafepointSynchronize::begin →
// 各线程从 _thread_in_Java 轮到 _at_safepoint → 栈上迭代（OopMap）→ end。只讲机制，不真回收。骨架 4 帧。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;

  var MARK_FAT_FREE = '0x00007efb88050402（fat：低 2 位 10，高位 = ObjectMonitor*；_owner=0：争用过的锁不缩回薄锁，等 Monitor Deflation Thread）';
  var OBJS = R.objs.concat([
    { addr: A(0x80), cls: 'java/lang/Object', size: 16, gen: 'old', layout: [
      { off: 0, sz: 8, name: 'markWord', val: MARK_FAT_FREE },
      { off: 8, sz: 4, name: 'compressed klass', val: '0x00000d68（jol 实测 java.lang.Object 的 klass id）' },
      { off: 12, sz: 4, name: 'padding', val: '—' } ] },
    { addr: A(0x1100), cls: 'Multi$$Lambda$14', size: 16, gen: 'young', layout: [
      { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked：低 2 位 01）' },
      // klass id 口径同 198-s3-thread.js：jol 六个样本里没有 lambda 类 → 写"未采到"，不编数。
      { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：jol 的 6 个样本里没有 Multi$$Lambda$14）' },
      { off: 12, sz: 4, name: '（无捕获字段）', val: '—' } ] },
    // threadStatus 的位值按本项目口径：0=NEW、1=RUNNABLE、32=TERMINATED（0 绝不是 TERMINATED）；
    // eetop 是 long，JavaThread 销毁后回填 0。tid 22/23 是承自 s3-thread/s3-start 的**号段下界推演**
    // （实测的只有 Thread.print 的 #N；完整口径见 198-s3-thread.js 帧 206 的 why）。
    JVM.threadObj240(A(0x1110), { name: 'w1', tid: '22（号段推演）', mark: '0x0000000000000001（unlocked：低 2 位 01）',
      eetop: '0（JavaThread 已销毁，Thread.exit / JavaThread::exit 之后回填 0）', status: '32（TERMINATED）' }),
    JVM.threadObj240(A(0x1200), { name: 'w2', tid: '23（号段推演）', mark: '0x0000000000000001（unlocked：低 2 位 01）',
      eetop: '0（JavaThread 已销毁，Thread.exit / JavaThread::exit 之后回填 0）', status: '32（TERMINATED）' })]);
  // VM Thread 的栈基址/大小取 facts.threads.atMain 的实测行（经 scenes.js 的 READY 底图）；
  // 本帧只换 nativeFrames，绝不再手写一个编出来的 0x7F2C…（那与 S1 meminit 的实测值互相矛盾）。
  var VM_T = R.threads[1];
  function vmAt(sym, off) {
    return { tid: 'vm', name: VM_T.name, kind: VM_T.kind, state: 'RUNNABLE',
      stackBase: VM_T.stackBase, stackKb: VM_T.stackKb, nid: VM_T.nid,
      pc: { thread: 'vm', klass: null, method: null, bci: null, kind: 'vm' }, frames: [],
      nativeFrames: [{ sym: sym, lib: 'libjvm.so', off: off }] };
  }
  var MAIN = { tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE', stackBase: 0x7239BB400000, stackKb: 1024,
    pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java' },
    frames: [{ klass: 'Multi', method: 'main', bci: 53,
      locals: [{ slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040' },
               { slot: 1, name: 'r', sig: 'Ljava/lang/Runnable;', val: 'Multi$$Lambda$14@0x1100' },
               { slot: 2, name: 't1', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' },
               { slot: 3, name: 't2', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1200' }],
      operands: [], cpRef: null }], nativeFrames: [] };

  S.push(
    {
      scene: 'multi', phase: 's3-safep', anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepointSynchronize.cpp', note: '安全点前的世界' },
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java' },
      currentThread: 'main', threads: { upsert: [MAIN].concat(R.threads.slice(1)) },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x12f0), end: A(0x100000) }, used: 2097664, gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 932, metaspaceUsedKb: 765, classSpaceUsedKb: 64, currentClass: 'Multi', classes: R.classes },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: ['6'] },
      what: 'S3 收尾：main 停在 bci 53（println 之后），w1/w2 已结束并从线程表里划掉，堆上的对象还留着。',
      cite: 'sources.js methods["main:([Ljava/lang/String;)V"]（code_length 54、最后一条是 bci 53 的 return）；facts.pools / jcmd GC.heap_info；VM 级线程清单见 facts.threads',
      why: 'S3 最后 4 帧只讲机制：堆面板从此不回收对象（设计文档 §十一），除了本阶段这一帧显式带 gc 标记。',
      next: 'VM Thread 发起 SafepointSynchronize::begin。'
    },
    {
      scene: 'multi', phase: 's3-safep', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepointSynchronize.cpp', note: 'begin()' },
      pc: { thread: 'vm', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'vm',
      threads: { upsert: [
        { tid: 'main', state: 'RUNNABLE', jniState: 'java', stackBase: 0x7239BB400000, stackKb: 1024,
          pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java', safepoint: true }, frames: MAIN.frames },
        vmAt('SafepointSynchronize::begin', 0x00718a10) ] },
      what: 'VM Thread 把 _SynchronizeState 置为正在请求安全点，所有 Java 线程在下一个安全点（方法返回、回边、monitorenter…）停下。',
      why: '安全点不是抢占：Java 线程自己走到约定好的位置才停，所以 begin() 要做的是"轮询等待每个线程报到"。',
      next: 'main 的 _thread_in_Java 翻到 _at_safepoint。',
      cite: 'safepointSynchronize.cpp 的 begin()；JVMS 无此概念 —— 属 HotSpot 实现层'
    },
    {
      scene: 'multi', phase: 's3-safep', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'frame.cpp', note: 'OopMap 栈上迭代' },
      pc: { thread: 'vm', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'vm',
      threads: { upsert: [
        { tid: 'main', state: 'WAITING', jniState: 'at_safepoint', stackBase: 0x7239BB400000, stackKb: 1024,
          pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java', frozen: true }, frames: MAIN.frames } ] },
      what: '所有线程报到后，VM Thread 做栈上迭代：bci 53 那一格里 args/r/t1/t2 **四个**引用槽在哪，是按**解释器帧的约定**推出来的 —— 局部表 0..max_locals-1 加操作数栈 0..max_stack-1 全部按 tag 判定，不是一张为这条 bci 定制的表。',
      why: '没有这套位置规则就得扫全部栈槽猜哪个是引用 —— 精确 GC 的前提是"每个安全点都知道引用在哪"。要分清两种来源：真正按 bci 编好的 OopMapSet 只有**被 C1/C2 编译过**的方法才有；解释执行的帧（本场景的 Multi.main 就是，它跑的次数远没到分层编译的阈值）走 AbstractInterpreter 那条统一的解释器 OopMap 约定。所以"编译器早记好了"这句话对解释帧是不成立的。',
      next: 'G1 只扫描、不 evacuate：end() 收尾，用量小幅回落。',
      cite: 'OopMap 是 HotSpot 的实现概念、JVMS 没有对应章节；abstractInterpreter.cpp 的解释器 OopMap 约定（inferred：本机未跑 -XX:+PrintOopAddress 之类的取证）；frame.cpp 的 oaep（inferred）'
    },
    {
      scene: 'multi', phase: 's3-safep', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepointSynchronize.cpp', note: 'end()' },
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [ { tid: 'main', state: 'RUNNABLE', jniState: 'java', stackBase: 0x7239BB400000, stackKb: 1024,
        pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java' }, frames: MAIN.frames } ] },
      heap: { used: 2097512, gc: { kind: 'g1_pause', count: 1, ms: 2.1 } },
      what: 'SafepointSynchronize::end() 把线程放回 _thread_in_Java；本次只做了卡清理与记忆集更新，Eden 用量回落 152B。',
      why: '这一帧是 S3 里唯一允许堆"变少"的帧 —— 规则 8：used 只能增，除非帧里带 gc 标记。V9 就按这条查。',
      next: 'S4 从新锚点起步（JniDemo 已加载，libjnidemo.so 还没 dlopen）。',
      cite: 'safepointSynchronize.cpp 的 end()（静态阅读：本机没有 JDK 的 C++ 源码树）；facts.pools 只有**一次**快照（G1 Eden used=1048576 / committed=26214400、Old used=970752、Survivor=0）。本帧不给 evidence：采集用的日志口径是 -Xlog:gc+heap+coops=debug（facts.cmd.logs），facts 里没有任何一条 Pause Young 的实测样本，所以"回落 152B / 2.1ms"是动画自己的推演值（帧标 inferred），不是量出来的'
    }
  );
})();
