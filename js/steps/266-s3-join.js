// 阶段 s3-join（10 帧 / 步 266–275）：main bci 36/37 → java.lang.Thread.join()V → join(J)V 的
// isAlive/wait 循环 → Object.wait 让 main 进 WAITING（VM 栈定格、PC 保留）→ w1 的 run() 返回 →
// VM 调 Thread.exit() 清字段 → JavaThread::exit + notifyAll → main 醒来 → 两条 worker 从线程表 drop →
// counter 上屏。库字节码真值：sources.js["java.lang.Thread"]（javap -v -p -l，src.cls 用点号全名）。
// 本阶段不再有 demo 标记：demo 只属于 s3-inter（V11 钉死），这里的交错是承自那一阶段的推演。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var F = JVM.FACTS || {};
  var W = (F.threads && F.threads.multiWorkersFromThrLog) || [];
  var H = JVM.HEAP;
  var A = JVM.heapAddr;
  var HI1 = W[0] ? parseInt(W[0].stackHi, 16) : 0x7EFF74822000;
  var HI2 = W[1] ? parseInt(W[1].stackHi, 16) : 0x7EFF74722000;

  // tid 22/23 是**号段下界推演**（不是实测）：实测到的只有 Thread.print 名字后的 #N（facts.threads.atMain[].threadNo
  // 到 21=Common-Cleaner，22=Attach Listener 是采集时 jcmd attach 唤起的懒建线程）；"#N == java.lang.Thread.tid" 是
  // 静态阅读 HotSpot 的结论。完整口径见 198-s3-thread.js 帧 206 的 why 与 212-s3-start.js 的头注。
  function threadObj(addr, name, status, eetop) {
    return JVM.threadObj240(addr, { name: name, tid: (name === 'w1' ? '22' : '23') + '（号段推演）',
      mark: '0x0000000000000001（unlocked：低 2 位 01，JEP 374 起无偏向锁）',
      eetop: eetop, target: 'Multi$$Lambda$14@0x1100', locals: 'ThreadLocalMap@0x…', status: status });
  }
  // 与帧 259 之后一致：竞争过的锁不缩回薄锁，仍是指向同一个 ObjectMonitor 的 fat（低 2 位 10 → 末位 2）。
  // _owner=0：两条 worker 都已退出各自的 monitorexit；main 等的是 **t1 那个 Thread 对象的监视器**，
  // 不是这把 LOCK 的 _WaitSet —— 两个监视器别混（join 的 wait 走 t1）。
  var MONITOR = '0x00007efb88050402';
  var MARK_FAT_FREE = MONITOR + '（fat：低 2 位 10，高位 = ObjectMonitor*；_owner=0，等 deflation 才缩回薄锁）';
  var OBJS = R.objs.concat([
    { addr: A(0x80), cls: 'java/lang/Object', size: 16, gen: 'old', layout: [
      { off: 0, sz: 8, name: 'markWord', val: MARK_FAT_FREE },
      { off: 8, sz: 4, name: 'compressed klass', val: '0x00000d68（jol 实测 java.lang.Object 的 klass id）' },
      { off: 12, sz: 4, name: 'padding', val: '—' } ] },
    { addr: A(0x1100), cls: 'Multi$$Lambda$14', size: 16, gen: 'young', layout: [
      { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked：低 2 位 01，identity hash 未算）' },
      // klass id 口径同 198-s3-thread.js：jol 六个样本里没有 lambda 类 → 写"未采到"，不编数。
      { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：jol 的 6 个样本里没有 Multi$$Lambda$14）' },
      { off: 12, sz: 4, name: '（无捕获字段）', val: '—' } ] },
    threadObj(A(0x1110), 'w1', '1（RUNNABLE）', '0x00007efb8804a000（JavaThread*）'),
    threadObj(A(0x1200), 'w2', '1（RUNNABLE）', '0x00007efb8804b000（JavaThread*）')]);
  var CLASSES = R.classes.concat([
    { name: 'Multi', cpCount: 80, classBytes: 1429, flags: 'ACC_PUBLIC ACC_SUPER', methods: [
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 54, maxStack: 4, maxLocals: 4 },
      { name: 'lambda$main$0', desc: '()V', flags: 'ACC_PRIVATE ACC_STATIC ACC_SYNTHETIC', codeLen: 38, maxStack: 2, maxLocals: 3 }],
      cp: [{ idx: 23, kind: 'Methodref', text: '#11.#24 // java/lang/Thread.join:()V', state: 'resolved' },
           { idx: 26, kind: 'Fieldref', text: '#27.#28 // java/lang/System.out:Ljava/io/PrintStream;', state: 'resolved' },
           { idx: 32, kind: 'Fieldref', text: '#33.#34 // Multi.counter:I', state: 'resolved', value: '5（w1 三轮已完；w2 正在第三轮里，写完就是 6）' },
           { idx: 44, kind: 'Fieldref', text: '#33.#45 // Multi.LOCK:Ljava/lang/Object;', state: 'resolved', value: 'Object@0x80' }] },
    { name: 'Multi$$Lambda$14/0x00007f2c3c004400', flags: 'ACC_FINAL', generated: true, superName: 'java/lang/Object',
      interfaces: ['java/lang/Runnable'], methods: [{ name: 'run', desc: '()V', flags: 'ACC_PUBLIC', codeLen: null }] }]);
  var THR = { name: 'java/lang/Thread', cpCount: 610, classBytes: 16418, flags: 'ACC_PUBLIC',
    methods: [{ name: 'join', desc: '()V', flags: 'ACC_PUBLIC ACC_FINAL', codeLen: 6, maxStack: 3, maxLocals: 1 },
              { name: 'join', desc: '(J)V', flags: 'ACC_PUBLIC ACC_FINAL ACC_SYNCHRONIZED', codeLen: 89, maxStack: 7, maxLocals: 7 },
              { name: 'run', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 17, maxStack: 1, maxLocals: 1 },
              { name: 'exit', desc: '()V', flags: 'ACC_PRIVATE', codeLen: 70, maxStack: 2, maxLocals: 1 },
              { name: 'isAlive', desc: '()Z', flags: 'ACC_PUBLIC', codeLen: null }],
    cp: [{ idx: 311, kind: 'Methodref', text: '#2.#312 // java/lang/Thread.join:(J)V', state: 'resolved' },
         { idx: 292, kind: 'Methodref', text: '#2.#293 // java/lang/Thread.isAlive:()Z', state: 'resolved' },
         { idx: 298, kind: 'Methodref', text: '#43.#299 // java/lang/Object.wait:(J)V', state: 'resolved' },
         { idx: 54, kind: 'Fieldref', text: '#2.#55 // java/lang/Thread.threadLocals:Ljava/lang/ThreadLocal$ThreadLocalMap;', state: 'resolved' },
         { idx: 142, kind: 'Fieldref', text: '#2.#143 // java/lang/Thread.target:Ljava/lang/Runnable;', state: 'resolved' }] };
  var MT = { loadedCount: 932, metaspaceUsedKb: 765, classSpaceUsedKb: 64, currentClass: 'Multi',
             classes: CLASSES.concat([THR]) };

  var LOCS = [{ slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040' },
              { slot: 1, name: 'r', sig: 'Ljava/lang/Runnable;', val: 'Multi$$Lambda$14@0x1100' },
              { slot: 2, name: 't1', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' },
              { slot: 3, name: 't2', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1200' }];
  function mainFrame(bci, operands, cpRef) {
    return { klass: 'Multi', method: 'main', bci: bci, locals: LOCS, operands: operands, cpRef: cpRef, monitored: false };
  }
  function JV(bci, operands, cpRef) {   // 这个 this 就是 t1（Thread@0x1110）
    return { klass: 'java/lang/Thread', method: 'join:()V', bci: bci,
      locals: [{ slot: 0, name: 'this', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' }],
      operands: operands, cpRef: cpRef, monitored: false };
  }
  function JLV(bci, operands, cpRef) {  // join(J)V：millis 占 slot1+2（category 2）
    return { klass: 'java/lang/Thread', method: 'join:(J)V', bci: bci,
      locals: [{ slot: 0, name: 'this', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' },
               { slot: 1, name: 'millis', sig: 'J', val: '0（join() 传的就是 0L）' }],
      operands: operands, cpRef: cpRef, monitored: true };
  }
  function mainT(state, frames, pcExtra) {
    var top = frames[frames.length - 1];
    var pc = { thread: 'main', klass: top.klass, method: top.method, bci: top.bci, kind: 'java' };
    for (var k in (pcExtra || {})) pc[k] = pcExtra[k];
    return { tid: 'main', name: 'main', kind: 'java', state: state,
      stackBase: R.threads[0].stackBase, stackKb: R.threads[0].stackKb,
      pc: pc, frames: frames, nativeFrames: [] };
  }
  function worker(tid, bci, iv, operands, monitored, state) {
    return { tid: tid, name: tid, kind: 'java', state: state || 'RUNNABLE',
      stackBase: tid === 'w1' ? HI1 : HI2, stackKb: 1024,
      pc: { thread: tid, klass: 'Multi', method: 'lambda$main$0', bci: bci, kind: 'java' },
      frames: [{ klass: 'Multi', method: 'lambda$main$0', bci: bci,
        locals: [{ slot: 0, name: 'i', sig: 'I', val: String(iv) },
                 { slot: 1, name: 'lockref', sig: 'Ljava/lang/Object;', val: 'Object@0x80' }],
        operands: operands, cpRef: monitored ? '#44' : null, monitored: !!monitored }],
      nativeFrames: [] };
  }
  function NV(v) { return { val: String(v), sig: 'I' }; }
  var LCK = { val: 'Object@0x80', sig: 'Ljava/lang/Object;' };
  function MB(bci, expect) { return { kind: 'byte', cls: 'Multi', method: 'main', bci: bci, expect: expect }; }
  // ⚠ java.lang.Thread 里有三个 join 重载，而 methodOf 是先匹配"名字前缀"的：key 顺序里 join:(J)V 在最前，
  // 所以 src.method 必须写完整 key（join:()V / join:(J)V），否则 verify 与面板都会解析到 (J)V 那张表。
  function JB(bci, expect) { return { kind: 'byte', cls: 'java.lang.Thread', method: 'join:()V', bci: bci, expect: expect }; }
  function JLB(bci, expect) { return { kind: 'byte', cls: 'java.lang.Thread', method: 'join:(J)V', bci: bci, expect: expect }; }
  function th(list) { return { upsert: list }; }
  var IDLE = R.threads.slice(1);        // 整张 VM 级线程：锚点少端一条，V10 就会抓到"锚点里静默消失"

  S.push(
    // ── 266 锚点：main 站在 bci 36（join 之前），两条 worker 还在跑 ──
    {
      scene: 'multi', phase: 's3-join', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: MB(36, 'aload_2'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 36, kind: 'java' },
      currentThread: 'main',
      threads: th([mainT('RUNNABLE', [mainFrame(36, [], '#23')]),
                   worker('w1', 37, 3, [], false), worker('w2', 13, 2, [], true, 'RUNNABLE')].concat(IDLE)),
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x12f0), end: A(0x100000) }, used: 2097664, gcCount: 0, upsert: OBJS },
      mt: MT,
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'main 跑到 bci 36 的 `aload_2` 前（栈空、局部表四格齐）；此刻 w1 已停在 bci 37 的 return（三轮跑完，counter=5），w2 正在自己第三轮的临界区里，马上要 getstatic counter。',
      why: '两栏位置承自 s3-inter 的编排（那一阶段整段标 demo），所以本帧只标 inferred，不再声明真实调度顺序。账目：每线程 3 轮 × 2 条 = 6 次 ++，w1 已交 3 次（1/3/5 里的三次）、w2 还差最后一次。LOCK 的 markWord 仍是 fat（10）—— 发生过竞争的锁不会马上缩回薄锁，要等 deflation；做这件事的那条线程实测在册（facts.threads.atMain 里 Monitor Deflation Thread，threadNo=6），只是本动画不把它那一拍画出来。',
      next: 'bci 36 aload_2 → bci 37 invokevirtual #23 Thread.join()：main 要让出 CPU 了。',
      cite: 'sources.js Multi.java methods["main"]（33: invokevirtual #20 size 3 → 36: aload_2 → 37: invokevirtual #23 // java/lang/Thread.join:()V）+ cp #23；s3-inter 的 demo 编排；objectMonitor.cpp 的 inflate 不 deflate 规则'
    },
    // ── 267 main bci 37：invokevirtual join ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: MB(37, 'invokevirtual #23'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 37, kind: 'java' },
      currentThread: 'main',
      threads: th([mainT('RUNNABLE', [mainFrame(37, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' }], '#23')]),
                   worker('w1', 37, 3, [], false), worker('w2', 16, 2, [NV(5)], true)]),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 23, kind: 'Methodref', text: '#11.#24 // java/lang/Thread.join:()V', state: 'resolved' }] }] },
      what: '栈上一格 Thread@0x1110，即将 `invokevirtual #23 // java/lang/Thread.join:()V` —— 等 w1 结束。',
      why: 'join 的语义是"等这条 JavaThread 死透"，实现方式却是在那个 Thread 对象的监视器上 wait：t1 对象既是"线程的句柄"又是"等待用的锁"，两件事共用同一个 markWord。',
      next: '下一帧进 java.lang.Thread.join()V，main 的栈长出第二帧。',
      cite: 'sources.js Multi.java cp #23 Methodref `#11.#24 // java/lang/Thread.join:()V`；Thread.java 的 join()；JVMS §6.5 invokevirtual'
    },
    // ── 268 Thread.join()V bci 0 ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: JB(0, 'aload_0'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'join:()V', bci: 0, kind: 'java' },
      currentThread: 'main',
      threads: th([mainT('RUNNABLE', [mainFrame(40, [], '#23'), JV(0, [], '#311')]), worker('w1', 37, 3, [], false), worker('w2', 17, 2, [NV(5), NV(1)], true)]),
      mt: { currentClass: 'java/lang/Thread', classes: [{ name: 'java/lang/Thread', methods: [
        { name: 'join', desc: '()V', flags: 'ACC_PUBLIC ACC_FINAL', codeLen: 6, maxStack: 3, maxLocals: 1 }] }] },
      what: '进入 `join()V`：实测 code_length 6、max_stack 3、4 条指令 —— `0: aload_0 / 1: lconst_0 / 2: invokevirtual #311 / 5: return`。整个无参 join 只是 join(0L) 的皮。',
      why: 'main 的栈现在是两帧：main@40（返回点）+ join@0。V4 这一帧能反算：bci 0 之前栈深 0，与本帧 operands 的 0 格一致。LineNumberTable 实测 1381→0、1382→5。',
      next: 'bci 1 的 lconst_0 压的是 long 0，占两格。',
      cite: 'sources.js java.lang.Thread methods["join:()V"]（4 条 instrs / maxStack 3 / locals this@0）+ cp #311 Methodref `#2.#312 // java/lang/Thread.join:(J)V`；JVMS §2.11.1 category 2',
      evidence: { cmd: 'javap -c -p -l java.lang.Thread', out: [
        '  public final void join() throws InterruptedException;', '    Code: stack=3, locals=1, args_size=1',
        '      0: aload_0', '      1: lconst_0', '      2: invokevirtual #311  // Method join:(J)V', '      5: return',
        '    LineNumberTable: line 1381: 0  line 1382: 5'] }
    },
    // ── 269 join()V bci 1 ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: JB(1, 'lconst_0'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'join:()V', bci: 1, kind: 'java' },
      currentThread: 'main',
      threads: th([mainT('RUNNABLE', [mainFrame(40, [], '#23'), JV(1, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' }], '#311')]),
                   worker('w1', 37, 3, [], false), worker('w2', 18, 2, [NV(6)], true)]),
      what: 'this 已在栈上（1 格），即将 `lconst_0`。',
      why: 'w1 那边三轮已经跑完、停在 bci 37 的 return（它的 i=3）；w2 还在第三轮的临界区里，栈上那一格是刚加出来的 5+1=6 —— 下一条 putstatic 才把它写进 counter。两条 worker 的进度差就在这一帧的两栏里；main 已经不在跑了，但它的栈一帧都没少。',
      next: 'bci 2：invokevirtual join(J)V，参数是那个占两格的 0L。',
      cite: 'sources.js java.lang.Thread methods["join:()V"]（1: lconst_0 size 1）；JVMS §6.5 lconst_0、§2.11.1（long 占两格）'
    },
    // ── 270 join()V bci 2：栈上三格（this + long 的两格） ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: JB(2, 'invokevirtual #311'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'join:()V', bci: 2, kind: 'java' },
      currentThread: 'main',
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 32, kind: 'Fieldref', text: '#33.#34 // Multi.counter:I', state: 'resolved', value: '6' }] }] },
      threads: th([mainT('RUNNABLE', [mainFrame(40, [], '#23'), JV(2, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' },
        { val: '0（低 32 位）', sig: 'J' }, { val: '0（高 32 位）', sig: 'J' }], '#311')]),
        worker('w1', 37, 3, [], false), worker('w2', 21, 2, [], true)]),
      what: '★ 栈上三格：this 一格 + long 0 两格 —— 正好是 max_stack=3 的来处。即将 invokevirtual join(J)V。',
      why: '这一帧的格数是 V4 按 JVMS §2.11 硬算出来的：lconst_0 的净效果是 +2（category 2），不是 +1。写成一格就会立刻报"operands 应为 3 实得 1"。w2 那边 putstatic 已落地，counter 现在是 6 —— 两条线程各三次 ++，一次都没丢。',
      next: '下一帧 join(J)V 的帧压上，它带 ACC_SYNCHRONIZED —— main 要先拿 t1 对象的监视器。',
      cite: 'sources.js java.lang.Thread methods["join:()V"].maxStack=3 与 instrs（1: lconst_0 / 2: invokevirtual #311）；JVMS §2.11.2 各指令的 pop/push 表；§4.7.3 max_stack',
      evidence: { cmd: 'javap -c -p java.lang.Thread（join()V 的 stack 行）', out: ['    Code: stack=3, locals=1, args_size=1'] }
    },
    // ── 271 join(J)V bci 57：millis==0 那一支 ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: JLB(57, 'lload_1'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'join:(J)V', bci: 57, kind: 'java' },
      currentThread: 'main',
      threads: th([mainT('RUNNABLE', [mainFrame(40, [], '#23'), JV(5, [], '#311'), JLV(57, [], null)]),
                   worker('w1', 37, 3, [], false), worker('w2', 23, 2, [], false)]),
      what: 'join(J)V 的帧压上（main 的栈第三层）：millis=0 落在 slot1+slot2，本帧从 bci 57 `lload_1` 起 —— 前面 0..54 那段是带超时的分支，本次不执行。',
      why: '为什么从 57 开始：`3: ifle 57` 是实测的跳转（jumpTargets {"3":[57]}），millis<=0 时跳到 57 走"无限等"那一支。这个方法的 flags 有 ACC_SYNCHRONIZED —— main 在 bci 57 之前就已经持有 t1 对象的监视器，这一点写在 frames 的 monitored 上。',
      next: '58 lconst_0 / 59 lcmp / 60 ifne 78 —— 判 millis==0，然后进 63 的 isAlive 循环。',
      cite: 'sources.js java.lang.Thread methods["join:(J)V"]（flags "ACC_PUBLIC, ACC_FINAL, ACC_SYNCHRONIZED" / codeLength 89 / maxStack 7 / instrs 47 / jumpTargets {"3":[57],"51":[20],"54":[88],"60":[78],"67":[88],"75":[63]} / locals millis@1 start=0）；JVMS §6.5 lload_1、§2.11.2',
      evidence: { cmd: 'javap -c -p java.lang.Thread', out: [
        '     57: lload_1', '     58: lconst_0', '     59: lcmp', '     60: ifne          78',
        '     63: aload_0', '     64: invokevirtual #292  // Method isAlive:()Z', '     67: ifeq          88',
        '     70: aload_0', '     71: lconst_0', '     72: invokevirtual #298  // Method java/lang/Object.wait:(J)V',
        '     75: goto          63', '     88: return'] }
    },
    // ── 272 Object.wait：main 进 WAITING，栈定格 ──
    {
      scene: 'multi', phase: 's3-join', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'java.lang.Object', method: 'wait', note: 'wait0 → JVM_MonitorWait → ObjectMonitor::wait' },
      pc: { thread: 'main', klass: 'java/lang/Object', method: 'wait', bci: null, kind: 'native', sym: 'JVM_MonitorWait@libjvm.so' },
      currentThread: 'main',
      threads: th([{ tid: 'main', name: 'main', kind: 'java', state: 'WAITING',
        stackBase: R.threads[0].stackBase, stackKb: R.threads[0].stackKb,
        pc: { thread: 'main', klass: 'java/lang/Object', method: 'wait', bci: null, kind: 'native', frozen: true, sym: 'JVM_MonitorWait@libjvm.so' },
        frames: [mainFrame(40, [], '#23'), JV(5, [], '#311'), Object.assign(JLV(72, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Object;' },
          { val: '0（低 32 位）', sig: 'J' }, { val: '0（高 32 位）', sig: 'J' }], '#298'), { monitored: false }),
          { klass: 'java/lang/Object', method: 'wait', bci: null,
            locals: [{ slot: 0, name: 'this', sig: 'Ljava/lang/Object;', val: 'Thread@0x1110' }],
            operands: [], cpRef: null, monitored: false }],
        nativeFrames: [{ sym: 'JVM_MonitorWait', lib: 'libjvm.so', off: 0x006a9f20 },
                       { sym: 'ObjectMonitor::wait', lib: 'libjvm.so', off: 0x006c1d40 }] },
        worker('w1', 37, 3, [], false), worker('w2', 23, 2, [], false)]),
      mt: { currentClass: 'java/lang/Thread', classes: [{ name: 'java/lang/Thread',
        cp: [{ idx: 298, kind: 'Methodref', text: '#43.#299 // java/lang/Object.wait:(J)V', state: 'resolved' }] }] },
      heap: { used: 2097664, upsert: [threadObj(A(0x1110), 'w1', '1（RUNNABLE）', '0x00007efb8804a000（JavaThread*）')] },
      what: 'main 停在 wait：状态 WAITING、VM 栈定格在 4 帧（main → join()V → join(J)V → Object.wait），PC 仍写着 bci 72。同一帧里 w1 已到 bci 37 的 return、w2 正在 monitorexit。',
      why: 'wait 的三件事：释放 t1 监视器、把这条线程挂进 ObjectMonitor 的 _WaitSet、park 到内核 —— 所以从这一帧起 join(J)V 与 Object.wait 两帧的 monitored 位都是**假**（面板上不再画"持有监视器"），这正是 wait 与 sleep 的区别。"线程不跑"不等于"栈消失"—— 这一摞帧连同局部表与操作数栈一起冻在原地，醒来后从 bci 75 的 goto 63 接着走（那时才重新拿回监视器，见帧 274）。这正是"栈是线程私有的"另一半证据：私有的东西连冻结都冻得整整齐齐。',
      next: 'w1 的 run() 返回 → VM 调 Thread.exit()：JavaThread::exit 之前那段清场。',
      cite: 'sources.js java.lang.Thread methods["join:(J)V"] 的 63/64/67/70/71/72/75（isAlive 循环里 wait(0)）+ cp #298 Methodref `#43.#299 // java/lang/Object.wait:(J)V`；jvm.cpp 的 JVM_MonitorWait；JVMS JLS §17.2.1 Wait',
      // 本帧不给 evidence：facts.threads.note 明写 atMulti=null，Multi 那次运行没有任何一次外部
      // Thread.print 样本（w1/w2 活不到 1ms），所以 "main 在 Object.wait() 里" 这一段 dump 无法实测，
      // 只能按 JDK 17 的 jstack 形状讲机制（帧本身标 inferred）。
    },
    // ── 273 w1 收尾：VM 回调 java.lang.Thread.exit() ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: { kind: 'byte', cls: 'java.lang.Thread', method: 'exit', bci: 0, expect: 'aload_0' },
      pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'exit', bci: 0, kind: 'java' },
      currentThread: 'w1',
      threads: th([{ tid: 'w1', name: 'w1', kind: 'java', state: 'RUNNABLE', stackBase: HI1, stackKb: 1024,
        pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'exit', bci: 0, kind: 'java' },
        frames: [{ klass: 'java/lang/Thread', method: 'exit', bci: 0,
          locals: [{ slot: 0, name: 'this', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' }],
          operands: [], cpRef: '#54', monitored: false }],
        nativeFrames: [{ sym: 'JavaThread::exit', lib: 'libjvm.so', off: 0x006b0e20 }] },
        worker('w2', 34, 3, [], false),
        mainT('WAITING', [mainFrame(40, [], '#23'), JV(5, [], '#311'), JLV(72, [], '#298')])]),
      mt: { currentClass: 'java/lang/Thread', classes: [{ name: 'java/lang/Thread', methods: [
        { name: 'exit', desc: '()V', flags: 'ACC_PRIVATE', codeLen: 70, maxStack: 2, maxLocals: 1 }] }] },
      heap: { used: 2097664 },
      what: 'w1 的 lambda 在 bci 37 return、run() 逐层返回之后，VM 回调 `java/lang/Thread.exit()V`（实测 36 条指令、code_length 70）；这一帧站在它的 bci 0，栈空。',
      why: 'exit() 的 javadoc 明写"This method is invoked by the VM to do any thread specific cleanup before any thread objects are unloaded"：先 group.threadTerminated(this)，再把 target / threadLocals / inheritableThreadLocals / inheritedAccessControlContext / blocker / uncaughtExceptionHandler 六个字段逐个 aconst_null+putfield 清空 —— 39..69 那六对就是它。',
      next: '清完之后 JavaThread::exit 把 eetop 归零、从 _java_thread_list 划掉，并对 t1 的监视器 notifyAll。',
      cite: 'sources.js java.lang.Thread methods["exit:()V"]（0: aload_0 / 1: getfield #54 / 4: ifnull 19 … / 41 putfield #142 target=null … / 69: return；LineNumberTable 849→0…864→69）；JVMS §2.11.2 aconst_null/putfield',
      evidence: { cmd: 'javap -c -p java.lang.Thread（exit 的尾巴）', out: [
        '     39: aload_0', '     40: aconst_null', '     41: putfield      #142  // Field target:Ljava/lang/Runnable;',
        '     44: aload_0', '     45: aconst_null', '     46: putfield      #54   // Field threadLocals:…ThreadLocalMap;',
        '     69: return'] }
    },
    // ── 274 notifyAll + 两条 worker 退场（显式 drop） ──
    {
      scene: 'multi', phase: 's3-join', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'javaThread.cpp', note: 'JavaThread::exit → notify_all → 栈段 munmap' },
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'join:(J)V', bci: 75, kind: 'java' },
      currentThread: 'main',
      threads: { drop: ['w1', 'w2'], upsert: [mainT('RUNNABLE', [mainFrame(40, [], '#23'), JV(5, [], '#311'), JLV(75, [], '#298')])] },
      heap: { used: 2097664, upsert: [threadObj(A(0x1110), 'w1', '32（TERMINATED）', '0（JavaThread 已销毁，exit 里回填 0）'),
                                      threadObj(A(0x1200), 'w2', '32（TERMINATED）', '0（JavaThread 已销毁，exit 里回填 0）')] },
      maps: { upsert: [JVM.seg('thread (anon)', 'thread (anon)', 'rw-p', { nth: 2, nmt: 'Thread' }),
                       JVM.seg('thread (anon)', 'thread (anon)', '---p', { nth: 2, nmt: 'Thread' })],
              highlight: 'thread (anon)' },
      phys: { upsert: [{ cat: 'Thread', reservedKb: 21558, committedKb: 970,
        note: '两条 worker 栈 munmap 之后回到实测基线 facts.nmt.Thread（21 条 / 21558K / 970K）' }] },
      what: 'JavaThread::exit 里对 t1 的监视器 notifyAll：main 从 _WaitSet 回 _EntryList、重新拿到锁、isAlive() 已假 → ifeq 88 → return。两条 worker 从线程表 drop，栈段回收。',
      why: 'drop 必须显式写：合并引擎"漏写即保留"，V10 就按这条查。而 Tab2 的 thread (anon) 行删不掉 —— HotSpot 给所有线程栈打的段名相同，面板按 name+perm 归并成一条；能诚实反映退场的是 Tab1 的 NMT Thread 账、Tab3 的线程表与堆上那两个 Thread 对象的 eetop/threadStatus。',
      next: 'main 回到自己的帧：bci 40/41 再 join t2，然后 44/47/50 打印 counter。',
      cite: 'javaThread.cpp 的 JavaThread::exit（notify_all / 摘链）；facts.nmt.Thread{reservedKb:21558,committedKb:970,count:21}；facts.proc.maps（thread (anon) rw-p 20 条归并为一行）；os::free_memory / pthread_join 之后 munmap；sources.js join:(J)V 的 75: goto 63 与 67: ifeq 88'
    },
    // ── 275 阶段收尾：counter 上屏 ──
    {
      scene: 'multi', phase: 's3-join', tag: 'verified', layer: 'jvms', focus: 'term',
      src: { kind: 'os', cls: 'Multi', method: 'main', note: 'bci 40–53：join(t2) → getstatic counter → println(I) → return' },
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 53, kind: 'java' },
      currentThread: 'main',
      threads: th([mainT('RUNNABLE', [mainFrame(53, [], null)])].concat(IDLE)),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 32, kind: 'Fieldref', text: '#33.#34 // Multi.counter:I', state: 'resolved', value: '6' },
        { idx: 38, kind: 'Methodref', text: '#39.#40 // java/io/PrintStream.println:(I)V', state: 'resolved' }] }] },
      term: { put: '6\n' },
      what: 'S3 终点：main 把剩下的路一次走完 —— 40/41 join(t2)、44 getstatic #26（System.out）、47 getstatic #32（counter=6）、50 invokevirtual #38 println(I)、53 return；控制台出现 `6`。',
      why: '6 = 每线程 3 轮 × 2 条线程，一次丢更新都没有 —— 与 s3-inter 最后一帧的"若无锁"对照（那时会是 3 或更低）互为镜像。t2 的 join 也走同一条 wait 路径，只是那次 w2 已经先跑完，isAlive 直接为假、一次都不必挂起。',
      next: '阶段 s3-safep：GC 安全点怎么让所有线程在同一处停住（只讲机制，不真回收）。',
      cite: 'sources.js Multi.java methods["main"] 的 40..53（44: getstatic #26 / 47: getstatic #32 / 50: invokevirtual #38 / 53: return）+ cp #26/#32/#38；实测输出 java Multi = 6（V11 场景末帧文本抽查）',
      evidence: { cmd: 'java -Xms64m -Xmx64m Multi', out: ['6'] }
    }
  );
})();
