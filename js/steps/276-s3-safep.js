// 阶段 s3-safep（目标 4 帧 / 步 276–279）：GC 安全点 —— SafepointSynchronize::begin →
// 各线程从 _thread_in_Java 轮到 _at_safepoint → 栈上迭代（OopMap）→ end。只讲机制，不真回收。骨架 4 帧。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.APP_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;

  var MARK_FAT_FREE = '0x00007efb88050402（fat：低 2 位 10，高位 = ObjectMonitor*；_owner=0：争用过的锁不缩回薄锁，等 Monitor Deflation Thread）';
  var OBJS = R.objs.concat([
    { addr: JVM.oldAddr(0x80), cls: 'java/lang/Object', size: 16, gen: 'old', layout: [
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
      mode: '机制演示',
      scene: 'multi', phase: 's3-safep', anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepoint.cpp', note: '安全点前的世界' },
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
      why: '这是返回前的机制演示。仅凭程序输出和堆快照无法推断发生过 GC。',
      next: 'VM Thread 发起 SafepointSynchronize::begin。'
    },
    {
      mode: '机制演示',
      scene: 'multi', phase: 's3-safep', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepoint.cpp', note: 'begin()' },
      pc: { thread: 'vm', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'vm',
      threads: { upsert: [
        { tid: 'main', state: 'RUNNABLE', jniState: 'java', stackBase: 0x7239BB400000, stackKb: 1024,
          pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java', safepoint: true }, frames: MAIN.frames },
        vmAt('SafepointSynchronize::begin', 0x00718a10) ] },
      what: 'VM Thread 请求安全点。正在执行 Java 代码的线程响应轮询，VM 确认其他线程也已处于可安全检查的状态。',
      why: '安全点是 VM 的协调机制。Java 线程状态和 VM 内部的暂停状态分开显示。',
      next: '按解释器帧的方法和字节码位置查找引用。',
      cite: 'OpenJDK 17 · safepoint.cpp SafepointSynchronize::begin'
    },
    {
      mode: '机制演示',
      scene: 'multi', phase: 's3-safep', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'frame.cpp', note: 'OopMap 栈上迭代' },
      pc: { thread: 'vm', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'vm',
      threads: { upsert: [
        { tid: 'main', state: 'RUNNABLE', jniState: 'java', atSafepoint: true, stackBase: 0x7239BB400000, stackKb: 1024,
          pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java', frozen: true }, frames: MAIN.frames }, vmAt('根扫描', 0) ] },
      what: 'VM 检查 main 的解释器帧。按方法与 BCI 53 查找 InterpreterOopMap，定位局部表中的 args、r、t1 和 t2 引用。',
      why: 'HotSpot 用引用映射识别哪些槽保存对象引用。安全点暂停期间 main 的 Java 状态仍为 RUNNABLE，区别于 join 时的 WAITING。',
      next: '结束根扫描，恢复 main，堆用量与 GC 次数保持不变。',
      cite: 'OpenJDK 17 · frame.cpp oops_interpreted_do、oopMapCache.cpp OopMapCache::lookup'
    },
    {
      mode: '机制演示',
      scene: 'multi', phase: 's3-safep', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'safepoint.cpp', note: 'end()' },
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java' },
      currentThread: 'main',
      threads: { upsert: [Object.assign({}, MAIN, { atSafepoint: false }), VM_T] },
      heap: {},
      what: '安全点结束，main 继续执行前仍停在 return。程序输出为 6。',
      why: '这次演示只检查根引用，没有模拟对象回收或移动。一次安全点本身不能证明发生了 GC。',
      next: 'S4 从新锚点起步（JniDemo 已加载，libjnidemo.so 还没 dlopen）。',
      cite: 'OpenJDK 17 · safepoint.cpp SafepointSynchronize::end · facts.run.Multi 仅核对输出'
    }
  );
})();
