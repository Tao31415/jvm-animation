// 阶段 s3-start（22 帧 / 步 212–233）：main bci 27–29 → java.lang.Thread.start() 的真实字节码
// （threadStatus 检查 → group.add → start0）→ start0 是 ACC_NATIVE、无 Code 属性 → JVM_StartThread →
// os::create_thread → pthread_create → 内核 clone3（strace 实测 seq 465/466）→ Tab2 多出一段线程栈 →
// eetop 回填 → w1 的第一条字节码 java.lang.Thread.run() → 转调 Multi$$Lambda$14.run()。
// 库字节码出处：js/data/sources.js["java.lang.Thread"]（javap -v -p -l 烘出来的，src.cls 用点号全名，
// class 文件内部名是 java/lang/Thread —— 两个名字都实测在案）。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.APP_OBJS, mappings: JVM.SEGS.ready };
  var F = JVM.FACTS || {};
  var W = (F.threads && F.threads.multiWorkersFromThrLog) || [];
  var H = JVM.HEAP;
  var A = JVM.heapAddr;

  // Java 层 tid 的 22/23 —— 三套号只有一套是实测到的：
  //   · 实测：jcmd Thread.print 名字后面的 `#N`（facts.threads.atMain[].threadNo = 1–8、15、16、19、20、21、22；
  //     9–14/17–18 是那一刻已不在清单里的号，计数器只递增不回收）。
  //   · 静态阅读（本机没有 JDK 的 C++ 源码树，不许写成实测）：HotSpot 印 `#N` 时取的就是 Java 线程对象的
  //     `private final long tid`，而 javap 实测 `tid` 由进程级静态计数器 `threadSeqNumber` 经 `nextThreadID()` 发号
  //     （先加后返回 → 第一个号是 1，与实测 main `#1` 对齐；tools/.javap-raw/java.lang.Thread.javap.txt:19-21/680/684/776-786/1041-1042/2662-2664）—— 本项目按"#N 与 tid 同一套号"处理。
  //   · 推演：Attach Listener=22 是采集脚本第一次 jcmd attach 自己唤起的（facts.threads 的 note：Linux 上懒建），
  //     没人 attach 的一次干净 Multi 运行里 1–21 之后第一个可用号就是 22 → w1/w2=22/23 是**下界**，
  //     那次运行若也被 attach 过就整体后移；Multi 的 worker 活不到任何外部快照（facts.threads.atMulti=null）。
  // 另两个长得像号的数别混：Thread.print 行里的 `tid=0x…` 是 JavaThread* 指针、NMT 的 `(thread #N)` 是条数、ps -T 的 SPID 是内核 tid。
  function threadObj(addr, name, w) {
    var o = w || {};
    return JVM.threadObj240(addr, Object.assign({
      mark: '0x0000000000000001（unlocked：低 2 位 01，JEP 374 起无偏向锁）',
      eetop: '0 ← Java 线程对象还不是线程（字段是 long，0 即 nullptr）',
      status: '0（NEW）' }, o, { name: name, tid: (name === 'w1' ? '22' : '23') + '（Java 层号段下界推演，见本文件头注）',
      target: o.target || 'Multi$$Lambda$14@0x1100' }));
  }
  function worker(tid, hi) {
    return { tid: tid, name: tid, kind: 'java', state: 'RUNNABLE', stackBase: hi, stackKb: 1024,
      pc: { thread: tid, klass: null, method: null, bci: null, kind: 'vm' }, frames: [],
      nativeFrames: [{ sym: 'java_start', lib: 'libjvm.so', off: 0x006b0aa0 }] };
  }
  // 两条 worker 的栈顶界：facts.threads.multiWorkersFromThrLog 的 stackHi（-Xlog:os+thread 实测）
  var HI1 = W[0] ? parseInt(W[0].stackHi, 16) : 0x7EFF74822000;
  var HI2 = W[1] ? parseInt(W[1].stackHi, 16) : 0x7EFF74722000;
  var MAIN_LOCALS = [{ slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040' },
                     { slot: 1, name: 'r', sig: 'Ljava/lang/Runnable;', val: 'Multi$$Lambda$14@0x1100' },
                     { slot: 2, name: 't1', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' },
                     { slot: 3, name: 't2', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1200' }];
  function mainAt(bci, operands, cpRef, locals) {
    return { klass: 'Multi', method: 'main', bci: bci,
      locals: locals || MAIN_LOCALS,
      operands: operands, cpRef: cpRef, monitored: false };
  }
  // javap -l 的 LocalVariableTable 说 t2 从 bci 28 才进作用域，所以 bci 27 那一帧只有前三格
  var MAIN_LOCALS_T1 = MAIN_LOCALS.slice(0, 3);
  var THIS_W1 = { slot: 0, name: 'this', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' };
  var THIS_W2 = { slot: 0, name: 'this', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1200' };
  function startFrame(bci, operands, cpRef) {
    return { klass: 'java/lang/Thread', method: 'start', bci: bci,
      locals: bci >= 25 ? [THIS_W1, { slot: 1, name: 'started', sig: 'Z', val: 'false' }] : [THIS_W1],
      operands: operands, cpRef: cpRef, monitored: true };
  }
  function runFrame(bci, operands, cpRef, self) {
    return { klass: 'java/lang/Thread', method: 'run', bci: bci,
      locals: [self === 'w2' ? THIS_W2 : THIS_W1], operands: operands, cpRef: cpRef, monitored: false };
  }
  function mainThread(bci, operands, cpRef, extra) {
    // operands 必须透传给 mainAt：V4 按规则 F1 反算的就是这一格的槽数
    var frames = [mainAt(bci, operands || [], cpRef === undefined ? '#20' : cpRef)];
    for (var i = 0; i < (extra || []).length; i++) frames.push(extra[i]);
    return { tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE',
      stackBase: R.threads[0].stackBase, stackKb: R.threads[0].stackKb,
      pc: frames.length > 1 ? { thread: 'main', klass: frames[frames.length - 1].klass,
                                method: frames[frames.length - 1].method,
                                bci: frames[frames.length - 1].bci, kind: 'java' }
                            : { thread: 'main', klass: 'Multi', method: 'main', bci: bci, kind: 'java' },
      frames: frames, nativeFrames: [] };
  }
  var OBJS = R.objs.concat([
    { addr: JVM.oldAddr(0x80), cls: 'java/lang/Object', size: 16, gen: 'old', layout: [
      { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked）' },
      { off: 8, sz: 4, name: 'compressed klass', val: '0x00000d68（jol 实测 java.lang.Object 的 klass id）' },
      { off: 12, sz: 4, name: 'padding', val: '—' } ] },
    { addr: A(0x1100), cls: 'Multi$$Lambda$14', size: 16, gen: 'young', layout: [
      { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked：低 2 位 01，identity hash 未算）' },
      // klass id 的口径见 198-s3-thread.js 的 LAMBOBJ 注释：jol 只采了 6 个样本、没有 lambda 类 → 一律写"未采到"。
      { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：jol 的 6 个样本里没有 Multi$$Lambda$14）' },
      { off: 12, sz: 4, name: '（无捕获字段）', val: '—' } ] },
    threadObj(A(0x1110), 'w1'), threadObj(A(0x1200), 'w2')]);
  var THREAD_KLASS = { name: 'java/lang/Thread', cpCount: 610, classBytes: 16418, flags: 'ACC_PUBLIC',
    methods: [{ name: 'start', desc: '()V', flags: 'ACC_PUBLIC ACC_SYNCHRONIZED', codeLen: 71, maxStack: 2, maxLocals: 5 },
              { name: 'start0', desc: '()V', flags: 'ACC_PRIVATE ACC_NATIVE', codeLen: null, native: true },
              { name: 'run', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 17, maxStack: 1, maxLocals: 1 },
              { name: 'join', desc: '()V', flags: 'ACC_PUBLIC ACC_FINAL', codeLen: 6, maxStack: 3, maxLocals: 1 },
              { name: 'join', desc: '(J)V', flags: 'ACC_PUBLIC ACC_FINAL ACC_SYNCHRONIZED', codeLen: 89, maxStack: 7, maxLocals: 7 },
              { name: 'exit', desc: '()V', flags: 'ACC_PRIVATE', codeLen: 70, maxStack: 2, maxLocals: 1 }],
    cp: [{ idx: 194, kind: 'Fieldref', text: '#2.#195 // java/lang/Thread.threadStatus:I', state: 'resolved' },
         { idx: 109, kind: 'Fieldref', text: '#2.#110 // java/lang/Thread.group:Ljava/lang/ThreadGroup;', state: 'resolved' },
         { idx: 200, kind: 'Methodref', text: '#84.#201 // java/lang/ThreadGroup.add:(Ljava/lang/Thread;)V', state: 'resolved' },
         { idx: 204, kind: 'Methodref', text: '#2.#205 // java/lang/Thread.start0:()V', state: 'resolved' },
         { idx: 142, kind: 'Fieldref', text: '#2.#143 // java/lang/Thread.target:Ljava/lang/Runnable;', state: 'resolved' },
         { idx: 212, kind: 'InterfaceMethodref', text: '#213.#214 // java/lang/Runnable.run:()V', state: 'resolved' }] };
  var CLASSES = R.classes.concat([
    { name: 'Multi', cpCount: 80, classBytes: 1429, flags: 'ACC_PUBLIC ACC_SUPER', methods: [
      { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 11 },
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 54, maxStack: 4, maxLocals: 4 },
      { name: 'lambda$main$0', desc: '()V', flags: 'ACC_PRIVATE ACC_STATIC ACC_SYNTHETIC', codeLen: 38, maxStack: 2, maxLocals: 3 }] },
    { name: 'Multi$$Lambda$14/0x00007f2c3c004400', flags: 'ACC_FINAL', generated: true, superName: 'java/lang/Object',
      interfaces: ['java/lang/Runnable'], methods: [
        { name: '<init>', desc: '(Ljava/lang/Runnable;)V', flags: 'ACC_PRIVATE', codeLen: null },
        { name: 'run', desc: '()V', flags: 'ACC_PUBLIC', codeLen: null }] },
    THREAD_KLASS]);
  function B(bci, expect) { return { kind: 'byte', cls: 'Multi', method: 'main', bci: bci, expect: expect }; }
  function SB(bci, expect) { return { kind: 'byte', cls: 'java.lang.Thread', method: 'start', bci: bci, expect: expect }; }
  function RB(bci, expect) { return { kind: 'byte', cls: 'java.lang.Thread', method: 'run', bci: bci, expect: expect }; }
  function th(list) { return { upsert: list }; }
  var IDLE = R.threads.slice(1);        // 整张 VM 级线程：锚点少端一条，V10 就会抓到"锚点里静默消失"

  S.push(
    // ── 212 ── 锚点：main 站在 bci 27，两个 Thread 对象都建好了，eetop 都是 0
    {
      scene: 'multi', phase: 's3-start', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: B(27, 'astore_3'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 27, kind: 'java' },
      currentThread: 'main', threads: th([Object.assign({}, R.threads[0], {
        pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 27, kind: 'java' },
        // 锚点必须把 pc 指着的这一帧一起画上（spec:impl §3.2 规则 2「含每帧 frames」）：
        // 只写 pc.bci=27 而 frames 留空，Tab3 会画出一个"PC 在 Multi.main 里、栈却是空的"的世界，
        // 而 V4 也因为这格没有 operands 可查而把本锚点算成跳过（反算覆盖率白丢一帧）。
        frames: [mainAt(27, [{ val: 'Thread@0x1200', sig: 'Ljava/lang/Thread;' }], null, MAIN_LOCALS_T1)]
      })].concat(R.threads.slice(1))),
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x12f0), end: A(0x100000) }, used: 2097664, gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 932, metaspaceUsedKb: 765, classSpaceUsedKb: 64, currentClass: 'Multi', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'bci 24 的 invokespecial 已把 t2 建好（name="w2"、target=同一个 Runnable、eetop 仍是 0）；这一帧即将 astore_3 把它收进 slot3。',
      cite: 'sources.js Multi.java methods["main"]（24: invokespecial #15 size 3 → 27: astore_3；locals t2 start=28）；facts.objSizes["java/lang/Thread"]=240；facts.threads.atMain[].threadNo（Thread.print 的 #N，实测上界 21=Common-Cleaner、22=Attach Listener 由本次采样唤起）',
      why: '锚点带着两个还没 start 的 Thread 对象：eetop 为 0、tid 已发号、threadStatus=0（NEW）、内核里没有对应的任务、Tab2 里没有它们的栈段。tid 这一格写 22/23，但要说清它是哪一套号：本项目实测到的小号码只有 jcmd Thread.print 名字后面的 `#N`（facts.threads.atMain[].threadNo：main=1、Reference Handler=2…Common-Cleaner=21，另外 22=Attach Listener），HotSpot 印 `#N` 取的就是 Java 线程对象那个 `private final long tid`，而 javap 实测 `tid` 由进程级静态计数器 `threadSeqNumber` 经 `nextThreadID()` 发号（先加后返回，所以第一个号是 1，与实测 main `#1` 对齐） —— 最后一环是**静态阅读**（本机没有 JDK 的 C++ 源码树，也没有 `getId()` 与 `#N` 的同帧对照），所以整格按"号段下界推演"对待：Attach Listener 是采集时 jcmd attach 唤起的懒建线程（facts.threads 的 note），没人 attach 的干净运行里 1–21 之后第一个可用号就是 22；9–14/17–18 这些号被快照时已不在清单里的线程占过，计数器只递增不回收。Multi 的 worker 活不到任何外部快照（facts.threads.atMulti=null），所以这里永远不许写成实测。本阶段就从 bci 29 的 invokevirtual Thread.start() 开始，把"对象"变成"线程"。',
      next: 'bci 28 aload_2 → bci 29 invokevirtual #20：t1.start()。'
    },
    // ── 213 ── main bci 28
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(28, 'aload_2'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 28, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(28, [], null)]),
      what: '`astore_3` 落定 slot3 t2（此刻 main 的局部表四格全满 = max_locals 4）；即将 `aload_2` 把 t1 推上栈。',
      why: 'main 自己还没有创建任何线程 —— 到目前为止它只是在堆上搬运引用。真正跨出 JVM 边界的是下一条指令。',
      next: 'bci 29 的 invokevirtual #20 是本次动画里第一次"调用一个会改变 OS 世界的方法"。',
      cite: 'sources.js Multi.java main（27: astore_3 size 1 / 28: aload_2 size 1 / 29: invokevirtual #20 size 3）+ locals 表 t1 start=17 t2 start=28；JVMS §2.6.1 局部表'
    },
    // ── 214 ── main bci 29
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(29, 'invokevirtual #20'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 29, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(29, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' }], '#20')]),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 20, kind: 'Methodref', text: '#11.#21 // java/lang/Thread.start:()V', state: 'resolved' }] }] },
      what: '栈上一格 Thread@0x1110，即将执行 `invokevirtual #20 // java/lang/Thread.start:()V`。',
      why: 'invokevirtual 走真虚分派：实测 java/lang/Thread 的 class access_flags 是 0x0021 = ACC_PUBLIC|ACC_SUPER（没有 ACC_FINAL，Thread 可以被继承），而 start() 的方法 flags 也只有 ACC_PUBLIC|ACC_SYNCHRONIZED（不是 final 方法）—— 所以这一条确实要按接收者的 klass 查 vtable；只是本程序里没有子类覆写它，最终命中的仍是 Thread.start 的 Method*。',
      next: '下一帧 main 的栈里多出一个 java/lang/Thread::start 帧，返回 bci 32。',
      cite: 'sources.js Multi.java cp #20 Methodref `#11.#21 // java/lang/Thread.start:()V`；JVMS §6.5 invokevirtual、§5.4.3.3 方法解析'
    },
    // ── 215 ── Thread.start bci 0
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: SB(0, 'aload_0'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 0, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(0, [], '#194')])]),
      mt: { currentClass: 'java/lang/Thread' },
      what: '进入 Thread.start()：方法表实测 flags = ACC_PUBLIC, ACC_SYNCHRONIZED，code_length 71、max_stack 2、max_locals 5、38 条指令；栈是空的。',
      why: '★ synchronized 不在字节码里：start() 的 Code 数组里没有 monitorenter —— 互斥是靠 access_flags 的 ACC_SYNCHRONIZED 位，由解释器在建帧时进监视器。这与 Multi.lambda$main$0 里 javac 显式写出的 monitorenter/monitorexit 是两套实现同一个 JVMS 语义的路子。',
      next: 'bci 1 读 this.threadStatus —— 它是"这条线程到底存不存在"的判据。',
      cite: 'sources.js java.lang.Thread methods["start:()V"]（flags "ACC_PUBLIC, ACC_SYNCHRONIZED" / codeLength 71 / maxStack 2 / maxLocals 5 / instrs 38）；JVMS §2.11.10 synchronized 方法、§6.5 monitorenter',
      evidence: { cmd: 'javap -v -p java.lang.Thread | sed -n "/void start();/,/Code:/p"', out: [
        '  public synchronized void start();',
        '    descriptor: ()V',
        '    flags: (0x0021) ACC_PUBLIC, ACC_SYNCHRONIZED',
        '    Code:',
        '      stack=2, locals=5, args_size=1'] }
    },
    // ── 216 ── Thread.start bci 1
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: SB(1, 'getfield #194'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 1, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(1, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' }], '#194')])]),
      what: '`aload_0` 压好 this；即将 `getfield #194 // java/lang/Thread.threadStatus:I` 读那个 volatile 状态字。',
      why: 'threadStatus 是 Java 侧唯一的"真"状态字段（0=NEW、1=RUNNABLE…），它由 VM 侧在 JavaThread 生命周期节点上回填。Java 的 Thread.getState() 就是把它翻译成 java.lang.Thread.State 枚举。',
      next: 'bci 4 的 ifeq：threadStatus==0 才允许继续，否则抛 IllegalThreadStateException。',
      cite: 'sources.js java.lang.Thread cp #194 Fieldref `#2.#195 // java/lang/Thread.threadStatus:I` + main 的 1: getfield #194；JVMS §6.5 getfield'
    },
    // ── 217 ── Thread.start bci 4
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: SB(4, 'ifeq 15'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 4, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(4, [{ val: '0', sig: 'I' }], '#194')])]),
      what: '`getfield` 落定：栈上一格 int 0（NEW）。即将 `ifeq 15` —— 条件成立就跳走，7..14 那段 new IllegalThreadStateException 根本不执行。',
      why: 'JVMS §6.5 ifeq：弹一个 int，为 0 就跳。跳转目标 15 必须在字节码表里存在（V3 就是拿 sources.js 的 jumpTargets {"4":[15]} 对账的），编不出第二条路。',
      next: '跳到 bci 15：aload_0 / getfield #109（group）/ invokevirtual ThreadGroup.add。',
      cite: 'sources.js java.lang.Thread methods["start:()V"].jumpTargets = {"4":[15]}、exceptionTable（31–43 → 46 catch java/lang/Throwable）；JVMS §6.5 ifeq、§2.11.7 控制转移',
      evidence: { cmd: 'javap -c -p java.lang.Thread', out: [
        '      0: aload_0', '      1: getfield      #194  // Field threadStatus:I',
        '      4: ifeq          15', '      7: new           #197  // class java/lang/IllegalThreadStateException'] }
    },
    // ── 218 ── Thread.start bci 15
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: SB(15, 'aload_0'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 15, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(15, [], '#109')])]),
      what: '跳转生效（栈被 ifeq 弹空）：站在 bci 15 的 aload_0，准备把 this 和 group 交给 ThreadGroup.add。',
      why: '7..14 那段（new IllegalThreadStateException / dup / invokespecial / athrow）是"重复 start 两次"的防线。第一次 start 时 threadStatus==0，整段被跳过 —— 动画按真实路径走，不画的分支就是没执行。',
      next: 'bci 16 读 this.group（#109 Fieldref → java/lang/ThreadGroup），随后 add(this)。',
      cite: 'sources.js java.lang.Thread main 的 15: aload_0 / 16: getfield #109 / 19: aload_0 / 20: invokevirtual #200；cp #109 Fieldref `#2.#110 // java/lang/Thread.group:Ljava/lang/ThreadGroup;`；JVMS §2.11.8 方法调用'
    },
    // ── 219 ── cpp 三明治：ThreadGroup.add 的账 + started=false 脚手架（并入 bci 16–24）
    {
      scene: 'multi', phase: 's3-start', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'java.lang.Thread', method: 'start', note: 'bci 16–24：group.add(this) + boolean started=false' },
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 24, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(24, [{ val: '0', sig: 'Z' }], '#200')])]),
      what: '纯搬栈的四条（16 getfield group / 19 aload_0 / 20 invokevirtual ThreadGroup.add / 23 iconst_0）并作一帧讲：线程组把 t1 记进 activeCount，然后局部量 started 置 false。',
      why: 'spec:impl §八 允许 aload/astore 这类纯搬栈的相邻指令两两条并一帧，不许三条 —— 这里合并的是"脚手架"，真正有信息量的是下一步的 start0。started 这个局部量存在只为 finally 里那句"没启动成功就把线程组记账退回"。',
      next: 'bci 25 aload_0 → bci 26 invokevirtual #204 start0()：跨出 Java 世界的那一步。',
      cite: 'sources.js java.lang.Thread methods["start:()V"]（16/19/20/23/24 五条指令与 locals started@1 start=25）；JVMS §2.11.2',
      evidence: { cmd: 'javap -c -p java.lang.Thread', out: [
        '     16: getfield      #109                  // Field group:Ljava/lang/ThreadGroup;',
        '     20: invokevirtual #200                 // Method java/lang/ThreadGroup.add:(Ljava/lang/Thread;)V',
        '     23: iconst_0', '     24: istore_1'] }
    },
    // ── 220 ── Thread.start bci 25
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: SB(25, 'aload_0'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 25, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(25, [], '#204')])]),
      what: '`istore_1` 之后局部表两格：this@0 与 started=false@1（LocalVariableTable 实测 started 的作用域 start=25）；即将 aload_0。',
      why: '帧里的局部表格子必须按 LocalVariableTable 的槽位写：V4 会拿 sources.js 的 locals 表反查 "started 该在 slot 几"，写错槽位立刻红。',
      next: 'bci 26：invokevirtual #204 → Thread.start0()，一个 ACC_NATIVE 方法。',
      cite: 'sources.js java.lang.Thread methods["start:()V"].locals = [{slot:0,this},{slot:1,started,start=25,end=71}]；JVMS §2.6 局部变量表、§4.7.13 LocalVariableTable'
    },
    // ── 221 ── Thread.start bci 26：invokevirtual start0
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: SB(26, 'invokevirtual #204'),
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 26, kind: 'java' },
      currentThread: 'main', threads: th([mainThread(32, [], null, [startFrame(26, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' }], '#204')])]),
      what: '即将执行 `invokevirtual #204 // java/lang/Thread.start0:()V` —— 整条创建线程的链路从这里出 Java。',
      why: 'start0()V 的实测形状：flags "ACC_PRIVATE, ACC_NATIVE"、native=true、codeLength=0、instrs=[]。方法表里有这一条，属性表里没有 Code —— 解释器在这里不取字节，改取 Method* 的 entry_point（native 绑定）。',
      next: '下一帧起 Tab3 的口径整体切到 native：main 变 NATIVE、本地方法栈长出一格。',
      cite: 'sources.js java.lang.Thread methods["start0:()V"]（flags "ACC_PRIVATE, ACC_NATIVE" / native true / codeLength 0 / instrs 0）；JVMS §2.11.8、§4.6（native 方法必须无 Code）',
      evidence: { cmd: 'javap -v -p java.lang.Thread | grep -A6 "start0"', out: [
        '  private native void start0();',
        '    descriptor: ()V', '    flags: ACC_PRIVATE, ACC_NATIVE'] }
    },
    // ── 222 ── start0 的入口：空 Code + native 绑定
    {
      scene: 'multi', phase: 's3-start', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'native', cls: 'java.lang.Thread', method: 'start0', note: 'native 绑定：entry_point → JVM_StartThread' },
      pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start0', bci: null, kind: 'native',
            sym: 'JVM_StartThread@libjvm.so' },
      currentThread: 'main',
      threads: th([{ tid: 'main', name: 'main', kind: 'java', state: 'NATIVE',
        stackBase: R.threads[0].stackBase, stackKb: R.threads[0].stackKb,
        pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start0', bci: null, kind: 'native', sym: 'JVM_StartThread@libjvm.so' },
        frames: [mainAt(32, [], null), startFrame(29, [], '#204')],
        nativeFrames: [{ sym: 'JVM_StartThread', lib: 'libjvm.so', off: 0x006b0aa0 }] }]),
      what: 'main 线程此刻 _thread_in_native：Java 栈定格在 2 帧（main@32 → start@29），本地方法栈多出一格 JVM_StartThread。',
      why: '状态 NATIVE 的含义是"这条线程暂时不参与 GC 安全点"—— 它可以在任意时刻阻塞而不拖住世界停止。规则 7（V8）就是查这个：state=NATIVE 时 pc.kind 必须是 native 且 nativeFrames 至少一格。',
      next: 'JVM_StartThread 里先拿 Thread_lock，再 new JavaThread。',
      cite: 'jvm.cpp 的 JVM_StartThread（JDK 17 的目录是 src/hotspot/share/prims/jvm.cpp，旧路径 hotspot/src/share/vm/… 在 17 里已不存在）；thread.hpp 的 JavaThread 构造；规则 7 见 spec:impl §3.2。本帧不给 evidence：本机没有 JDK 的 C++ 源码树，这几行是静态阅读机制描述，而实测能钉住的只有 sources.js 里 start0 的 ACC_NATIVE + 空 Code（帧 221 已给）',
    },
    // ── 223 ── JVM_StartThread
    {
      scene: 'multi', phase: 's3-start', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'jvm.cpp', note: 'JVM_StartThread：new JavaThread + os::create_thread' },
      pc: { thread: 'main', klass: null, method: 'JVM_StartThread', bci: null, kind: 'native', sym: 'JVM_StartThread@libjvm.so' },
      currentThread: 'main',
      threads: th([{ tid: 'main', state: 'NATIVE',
        pc: { thread: 'main', klass: null, method: 'JVM_StartThread', bci: null, kind: 'native', sym: 'JVM_StartThread@libjvm.so' },
        frames: [mainAt(32, [], null), startFrame(29, [], '#204')],
        nativeFrames: [{ sym: 'JVM_StartThread', lib: 'libjvm.so', off: 0x006b0aa0 },
                       { sym: 'os::create_thread', lib: 'libjvm.so', off: 0x006b3c40 }] }]),
      what: 'HotSpot 先建 C++ 侧的对象：`new JavaThread(thread_mirror, stack_size)`，再交给 os::create_thread —— 注意顺序：先有 JavaThread，再有内核线程。',
      why: 'stack_size 取自 flag：facts.flags.ThreadStackSize=1024（KB），与 thr.log 里每条线程 "stack dimensions: … (1024k)" 完全对得上。JavaThread 是 HotSpot 的账本，pthread_t/内核 tid 只是它的宿主。',
      next: 'os::create_thread 把这条 JavaThread 挂进线程表并置 _thread_new。',
      cite: 'facts.flags.ThreadStackSize=1024（-XX:+PrintFlagsFinal）；facts.threads.multiWorkersFromThrLog[].stackKb=1024；jvm.cpp 的 JVM_StartThread / os_linux.cpp 的 os::create_thread',
      // thr.log 的原文里那两行的线程名还印着 "Unknown thread"（facts.threads.multiWorkersFromThrLog.nameEvidence
      // =inferred / thrLogName="Unknown thread"：HotSpot 打完 started 行才设名字），w1/w2 的归属是按 tid 升序推断的。
      evidence: { cmd: 'grep "stack dimensions" thr.log（-Xlog:os+thread=debug，原文逐字）', out: [
        'Thread 92008 stack dimensions: 0x00007eff74722000-0x00007eff74822000 (1024k)',
        'Thread 92009 stack dimensions: 0x00007eff74622000-0x00007eff74722000 (1024k)',
        '// 行里没有 w1/w2 这个名字：那一刻它俩在 thr.log 里还叫 "Unknown thread"，归属按 tid 升序推断'] }
    },
    // ── 224 ── os::create_thread
    {
      scene: 'multi', phase: 's3-start', tag: 'inferred', layer: 'hotspot', focus: 'phys',
      src: { kind: 'cpp', cls: 'os_linux.cpp', note: 'os::create_thread：登记 JavaThread、算好栈尺寸' },
      pc: { thread: 'main', klass: null, method: 'os::create_thread', bci: null, kind: 'native', sym: 'os::create_thread@libjvm.so' },
      currentThread: 'main',
      heap: { used: 2097664 },
      phys: { upsert: [{ cat: 'Thread', reservedKb: 22582, committedKb: 986,
        note: '基线 facts.nmt.Thread（21 条 / reserved 21558K / committed 970K）+ w1 的 1MB 预留；w1 此刻还没 clone 成功，账先记上' }] },
      threads: th([{ tid: 'main', state: 'NATIVE',
        pc: { thread: 'main', klass: null, method: 'os::create_thread', bci: null, kind: 'native', sym: 'os::create_thread@libjvm.so' },
        frames: [mainAt(32, [], null), startFrame(29, [], '#204')],
        nativeFrames: [{ sym: 'JVM_StartThread', lib: 'libjvm.so', off: 0x006b0aa0 },
                       { sym: 'os::create_thread', lib: 'libjvm.so', off: 0x006b3c40 }] }]),
      what: 'os::create_thread 接的是 JVM_StartThread 刚 new 出来的那个 JavaThread（JDK 17 没有"从 free 列表里取一个复用"这一步，那是 JDK 6/7 时代的旧描述）：它算出 stack_size、设好 pthread_attr（含 guard size）、把这条线程挂进 Threads::_thread_list 并置 _thread_new；NMT 的 Thread 分类在这一刻开始记账。',
      why: 'Tab1 那一格用的是实测基线 facts.nmt.Thread（count=21 / reserved 21558KB / committed 970KB，Linux 侧 jcmd VM.native_memory summary）：+1 条线程 = +1024KB 预留，committed 只涨实际碰过的那几页。三个"线程数"口径（Java 级 21 / VM 级 7 / OS 任务 22）本来就不同，别混用。',
      next: 'pthread_create 进 glibc：先 mmap 出这块栈。',
      cite: 'facts.nmt.Thread{reservedKb:21558,committedKb:970,count:21}；facts.threads.{javaLevelCount:21,vmLevelCount:7,nmtCount:21,osTaskCount:22}+countReconciliation.why；os_linux.cpp 的 os::create_thread',
      evidence: { cmd: 'jcmd <pid> VM.native_memory summary', out: [
        '  Thread (reserved=21558KB, committed=970KB)', '    (thread #21)', '    (vm_wait=48KB)'] }
    },
    // ── 225 ── pthread_create → mmap 栈
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'os', focus: 'maps', mapsWindow: 'focus',
      src: { kind: 'os', cls: null, note: 'pthread_create → allocate_stack → mmap 1MB MAP_STACK' },
      pc: { thread: 'main', klass: null, method: 'pthread_create', bci: null, kind: 'native', sym: 'pthread_create@libc.so.6' },
      currentThread: 'main',
      maps: { upsert: [JVM.seg('thread (anon)', 'thread (anon)', '---p', { nth: 1, nmt: 'Thread' })],
              highlight: 'thread (anon)' },
      threads: th([{ tid: 'main', state: 'NATIVE',
        pc: { thread: 'main', klass: null, method: 'pthread_create', bci: null, kind: 'native', sym: 'pthread_create@libc.so.6' },
        frames: [mainAt(32, [], null), startFrame(29, [], '#204')],
        nativeFrames: [{ sym: 'os::create_thread', lib: 'libjvm.so', off: 0x006b3c40 },
                       { sym: 'pthread_create', lib: 'libc.so.6', off: 0x000088b0 }] }]),
      what: 'glibc 先给新线程分配栈：`mmap(NULL, 1048576, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS|MAP_STACK, -1, 0) = 0x7efb79dff000`（strace 实测 seq 465）。紧接着的 clone3 用的不是整块，而是这块里减掉高地址端 4224B 之后的那 1044352B。',
      why: '实测的 clone3 stack_size=0xfef80=1044352B=1048576−4224：减下去的 4224B（0x1080）是 glibc 自用的**块顶簿记区**，不是护栏页 —— 算一下就知道这两个指针落在哪：块顶 = 0x7efb79dff000 + 0x100000 = 0x7efb79eff000，再减 0x1080 得起点 0x7efb79efdf80，所以那 4224B 是 [0x7efb79efdf80, 0x7efb79eff000)，同一行 strace 里的 tls=0x7efb79efe6c0 与 child_tid=0x7efb79efe990 都在这个区间内（w2 那一对 seq 478/479 同构：块顶 0x7efb79dff000、tls=0x7efb79dfe6c0）。护栏在 HotSpot 侧另有来历（os::create_thread 用 os::Linux::default_guard_size 设 pthread_attr，maps 里 13 条 16KB 的 `---p` thread (anon) 行就是它），但 seq 466 之后 strace 里没有一条对 0x7efb79dff000 这个区间的 mprotect，所以不能说"mmap 完立刻 mprotect 出护栏"；facts 里唯一那条 16KB PROT_NONE 是 seq 482 的 0x7efba5d00000，跟 w1 的栈无关。Tab2 的段名叫 thread (anon)（HotSpot 自己打的标签），实测 20 条 rw-p（13×1008KB + 7×1024KB）+ 13 条 ---p，面板按 name+perm 归并成两行，所以这里看不出"多了一行"，涨的账在 Tab1 与 eetop。',
      next: 'clone3() 把这条栈交给内核，返回新的 tid。',
      cite: 'facts.syscallSeq.threads seq 465/466（mmap 与 clone3 原文；1048576−0xfef80=4224 可复算，tls/child_tid 两个指针同在这行里）；seq 466 之后对该区间无任何 mprotect，全表唯一那条 16KB PROT_NONE 是 seq 482 的 0x7efba5d00000（实测，与 w1 栈无关）；facts.proc.maps（thread (anon) rw-p 20 条 / ---p 13 条，实测 sizeKb 1008/16）；facts._provenance.syscallSeq.cmd',
      evidence: { cmd: 'strace -f -e trace=mmap,mprotect,clone3 java -Xms64m -Xmx64m Multi', out: [
        '465 mmap(NULL, 1048576, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS|MAP_STACK, -1, 0) = 0x7efb79dff000',
        '466 clone3({flags=CLONE_VM|CLONE_FS|CLONE_FILES|CLONE_SIGHAND|CLONE_THREAD|CLONE_SYSVSEM|CLONE_SETTLS|CLONE_PARENT_SETTID|CLONE_CHILD_CLEARTID, exit_signal=0, stack=0x7efb79dff000, stack_size=0xfef80} => {parent_tid=[92236]}, 88) = 92236'] }
    },
    // ── 226 ── clone3：w1 出生
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'os', focus: 'maps',
      src: { kind: 'os', cls: null, note: 'clone3() → 新内核任务 92236' },
      pc: { thread: 'w1', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'w1',
      threads: th([worker('w1', HI1), mainThread(32, [], null), IDLE[0], IDLE[1]]),
      maps: { upsert: [JVM.seg('thread (anon)', 'thread (anon)', 'rw-p', { nth: 1, nmt: 'Thread' })],
              highlight: 'thread (anon)' },
      what: '内核 `clone3` 返回 92236：w1 从此是一条真正的任务，CLONE_VM|CLONE_THREAD 意味着它与 main 共用同一个 mm_struct —— 一份地址空间、两条执行流。',
      why: '这一步才是"线程被创建"。它的 VM 栈已经存在（刚 mmap 的那 1MB）但还没有任何 Java 帧，frames 数组是空的；栈基址取 facts.threads.multiWorkersFromThrLog 里 w1 的 stackHi（0x00007eff74822000，thr.log 的 "stack dimensions" 实测），与 strace 那次运行的地址不同属 ASLR（设计文档 §十 风险 6）。同一条"哪个内核任务是 w1"的归属也是跨运行推出来的：strace 那次的 pid 是 92218、两条 worker 返回 92236/92237，thr.log 那次是 92008/92009 —— 两次采样不同进程，号不能互用，只能按"创建顺序 + 栈大小 1024k + 两条栈不重叠"这三条约束对齐（facts.threads.multiWorkersFromThrLog 的 nameEvidence 就是 inferred）。',
      next: '新线程从 java_start 起跑：JavaThread::run → thread_main_inner → 调 Thread.run()。',
      cite: 'facts.syscallSeq.threads seq 463（openat Multi.class）→ 465 → 466 的实测先后次序，463 在前：类先加载、之后才有本程序的 worker；facts.threads.multiWorkersFromThrLog[0].{osTid:92008,stackHi,stackKb,nid}（另一次采样）；os_linux.cpp 的 java_start / Thread::start',
      evidence: { cmd: 'strace -f -e trace=clone3 java -Xms64m -Xmx64m Multi（facts.syscallSeq.threads seq 466 逐字）', out: [
        '466 clone3({flags=CLONE_VM|CLONE_FS|CLONE_FILES|CLONE_SIGHAND|CLONE_THREAD|CLONE_SYSVSEM|CLONE_SETTLS|CLONE_PARENT_SETTID|CLONE_CHILD_CLEARTID, child_tid=0x7efb79efe990, parent_tid=0x7efb79efe990, exit_signal=0, stack=0x7efb79dff000, stack_size=0xfef80, tls=0x7efb79efe6c0} => {parent_tid=[92236]}, 88) = 92236'] }
    },
    // ── 227 ── JavaThread::run + eetop 回填
    {
      scene: 'multi', phase: 's3-start', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'javaThread.cpp', note: 'JavaThread::run → thread_main_inner → 回填 eetop' },
      pc: { thread: 'w1', klass: null, method: 'JavaThread::run', bci: null, kind: 'native', sym: 'JavaThread::run@libjvm.so' },
      currentThread: 'w1',
      threads: th([{ tid: 'w1', name: 'w1', kind: 'java', state: 'RUNNABLE', stackBase: HI1, stackKb: 1024,
        pc: { thread: 'w1', klass: null, method: 'JavaThread::run', bci: null, kind: 'native', sym: 'JavaThread::run@libjvm.so' },
        frames: [], nativeFrames: [{ sym: 'java_start', lib: 'libjvm.so', off: 0x006b0aa0 },
                                   { sym: 'JavaThread::run', lib: 'libjvm.so', off: 0x006b0c80 },
                                   { sym: 'JavaThread::thread_main_inner', lib: 'libjvm.so', off: 0x006b0d40 }] },
        { tid: 'main', state: 'RUNNABLE',
          pc: { thread: 'main', klass: 'java/lang/Thread', method: 'start', bci: 29, kind: 'java' },
          frames: [mainAt(32, [], null), startFrame(29, [], '#204')], nativeFrames: [] }]),
      heap: { used: 2097664, upsert: [JVM.threadObj240(A(0x1110), { name: 'w1', tid: '22（号段推演）', target: 'Multi$$Lambda$14@0x1100',
        mark: '0x0000000000000001（unlocked：低 2 位 01，JEP 374 起无偏向锁）',
        eetop: '0x00007efb8804a000 ← JavaThread* 已回填（值随 ASLR 变，位段实测）', status: '1（RUNNABLE）',
        locals: 'ThreadLocalMap@0x…（install_thread_local_archive 之后）' })] },
      phys: { upsert: [{ cat: 'Thread', reservedKb: 22582, committedKb: 986, note: 'w1 已上线：+1 条线程的账（基线 21 条）' }] },
      what: '★ 接上的一瞬间：堆上 Thread@0x1110 的 eetop 从 0 变成 JavaThread 的地址，threadStatus 从 0（NEW）翻成 1（RUNNABLE）。',
      why: 'eetop 与 jcmd Thread.print 打的 `tid=0x…` 是同一个值 —— 见 facts.threads.atMain：main 的 tid=0x00007239b401b310 就是它的 JavaThread*，也就是它 Java 侧 eetop 的内容。所以"Java 线程对象"和"HotSpot 线程"是双向指针连起来的两个对象，各有各的生命周期。地址数值本身随 ASLR 变，标 inferred。',
      next: 'thread_main_inner 通过 callJavaThread 调 Thread.run()：w1 的第一个 Java 帧即将建立。',
      cite: 'facts.threads.atMain[*].tid（Thread.print 的 tid= 字段）；javaThread.cpp 的 JavaThread::run / thread_main_inner；Thread.java 的 eetop 字段与 VM 侧 java_lang_Thread::set_thread_status',
      evidence: { cmd: 'jcmd <pid> Thread.print', out: [
        '"main" #1 prio=5 os_prio=0 cpu=87.95ms elapsed=0.61s tid=0x00007239b401b310 nid=0x16488 waiting on condition',
        '   // tid= 就是 JavaThread*，也就是 Java 侧那个 long eetop 字段的内容'] }
    },
    // ── 228 ── w1 的第一条字节码：Thread.run bci 0
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: RB(0, 'aload_0'),
      pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'run', bci: 0, kind: 'java' },
      currentThread: 'w1',
      threads: th([{ tid: 'w1', name: 'w1', kind: 'java', state: 'RUNNABLE', stackBase: HI1, stackKb: 1024,
        pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'run', bci: 0, kind: 'java' },
        frames: [runFrame(0, [], '#142')], nativeFrames: [] }, mainThread(32, [], null)]),
      mt: { currentClass: 'java/lang/Thread' },
      what: 'w1 的第一条 Java 字节码：`java/lang/Thread.run()V` 的 bci 0 aload_0。栈空、局部表只有 this=Thread@0x1110 —— 这条线程从此有了自己的 VM 栈。',
      why: 'Thread.run 的默认实现就是"如果 target 不为 null 就调 target.run()"。w1 没有覆写 run，所以它跑的是这段库代码；LineNumberTable 实测 839→0、840→7、842→16。',
      next: 'bci 1 getfield #142 把 target（那个共享的 Runnable）读出来。',
      cite: 'sources.js java.lang.Thread methods["run:()V"]（codeLength 17 / maxStack 1 / maxLocals 1 / 7 条指令 / locals this@0）；JVMS §6.5 aload_0',
      evidence: { cmd: 'javap -c -p -l java.lang.Thread', out: [
        '  public void run();', '    Code:', '      0: aload_0', '      1: getfield      #142  // Field target:Ljava/lang/Runnable;',
        '      4: ifnull        16', '      7: aload_0', '      8: getfield      #142', '     11: invokeinterface #212,  1', '     16: return',
        '    LineNumberTable: line 839: 0  line 840: 7  line 842: 16'] }
    },
    // ── 229 ── run bci 1
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: RB(1, 'getfield #142'),
      pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'run', bci: 1, kind: 'java' },
      currentThread: 'w1',
      threads: th([{ tid: 'w1', name: 'w1', kind: 'java', state: 'RUNNABLE', stackBase: HI1, stackKb: 1024,
        pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'run', bci: 1, kind: 'java' },
        frames: [runFrame(1, [{ val: 'Thread@0x1110', sig: 'Ljava/lang/Thread;' }], '#142')], nativeFrames: [] },
        mainThread(32, [], null)]),
      what: '`aload_0` 压好 this（栈深 1，与 V4 按 JVMS §2.11 反算的一致）；即将 `getfield #142 // Field target:Ljava/lang/Runnable;`。',
      why: 'getfield 弹 objectref、推 value，栈深不变（1 → 1）—— 这类"一进一出"的指令是操作数栈最容易写错的地方，所以本阶段一律用 src.kind=byte 让 V4 复算。',
      next: 'bci 4 的 ifnull：target 非 null（就是那个共享的 lambda），所以要跳过去调它。',
      cite: 'sources.js java.lang.Thread cp #142 Fieldref `#2.#143 // java/lang/Thread.target:Ljava/lang/Runnable;`；JVMS §2.11.2 getfield/ifnull'
    },
    // ── 230 ── run bci 4
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: RB(4, 'ifnull 16'),
      pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'run', bci: 4, kind: 'java' },
      currentThread: 'w1',
      threads: th([{ tid: 'w1', name: 'w1', kind: 'java', state: 'RUNNABLE', stackBase: HI1, stackKb: 1024,
        pc: { thread: 'w1', klass: 'java/lang/Thread', method: 'run', bci: 4, kind: 'java' },
        frames: [runFrame(4, [{ val: 'Multi$$Lambda$14@0x1100', sig: 'Ljava/lang/Runnable;' }], '#142')], nativeFrames: [] },
        mainThread(32, [], null)]),
      what: 'target 已读出（栈上一格 Multi$$Lambda$14@0x1100）；即将 `ifnull 16` —— 非 null，所以不跳到 return。',
      why: '两条线程从 0x1100 读到的是同一个对象：Runnable 在线程之间是共享的。互不干扰的是各自这一摞帧与操作数栈，此刻 main 的栈停在 main@32/start@29，w1 的栈是 run@4 —— 同一个方法区、同一个堆，两份私有状态。',
      next: 'bci 7/8 再读一次 target，bci 11 invokeinterface #212 Runnable.run()。',
      cite: 'sources.js java.lang.Thread methods["run:()V"].jumpTargets={"4":[16]}；JVMS §6.5 ifnull、§2.6 VM 栈是线程私有',
      evidence: { cmd: 'javap -v -p java.lang.Thread', out: ['    #212 = InterfaceMethodref #213.#214  // java/lang/Runnable.run:()V'] }
    },
    // ── 231 ── invokeinterface → 运行时生成的 Lambda.run() → lambda$main$0
    {
      scene: 'multi', phase: 's3-start', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'Multi', line: 6, expect: 'Runnable r = () ->' },
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 0, kind: 'java' },
      currentThread: 'w1',
      threads: th([{ tid: 'w1', name: 'w1', kind: 'java', state: 'RUNNABLE', stackBase: HI1, stackKb: 1024,
        pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 0, kind: 'java' },
        frames: [runFrame(11, [{ val: 'Multi$$Lambda$14@0x1100', sig: 'Ljava/lang/Runnable;' }], '#212'),
                 { klass: 'Multi$$Lambda$14', method: 'run', bci: null, locals: [{ slot: 0, name: 'this', sig: 'LMulti$$Lambda$14;', val: 'Multi$$Lambda$14@0x1100' }],
                   operands: [], cpRef: null, monitored: false }],
        nativeFrames: [] }, mainThread(32, [], null)]),
      mt: { currentClass: 'Multi' },
      what: 'invokeinterface #212 分派到 Multi$$Lambda$14.run()，它的实现只是一句"调 Multi.lambda$main$0()V"；w1 马上进入本场景真正的主角。栈上只有**一格** objectref（Runnable），不是两格。',
      why: '格数是被实测钉住的：`java/lang/Thread.run()V` 的 Code 属性写着 stack=1、locals=1，而 bci 7/8 的 aload_0+getfield 只是"把 this 换成 target"（一进一出，深度不变），bci 11 的 `invokeinterface #212, 1` 那个 `, 1` 就是参数个数 1 —— Runnable.run()V 不收参数，所以此刻栈深恒为 1。内层那个 Multi$$Lambda$14.run 帧的 this 就是这一格。这一帧标 inferred：运行时生成的那个类不在 sources.js 里（抽取脚本的 notes 明写"lambda 目标由 LambdaMetafactory 运行时生成，字节码不在 class 文件里"），所以我不伪造它的字节码，只按 BootstrapMethods 表的第三个参数（#71 MethodHandle REF_invokeStatic Multi.lambda$main$0:()V）说明它转调谁。左栏 Java 列高亮的是源码第 6 行 —— lambda 就写在那一行。',
      next: '下一阶段 s3-inter：两条线程在 lambda$main$0 里逐帧交错，抢同一把 LOCK。',
      cite: 'sources.js Multi.java 的 cp #63/#71 与 methods["lambda$main$0:()V"]（codeLength 38 / maxStack 2 / maxLocals 3 / 22 条指令）；java.lang.Thread methods["run:()V"] 的 stack=1 与 `11: invokeinterface #212, 1`；JVMS §6.5 invokeinterface、§2.9 接口方法分派',
      evidence: { cmd: 'javap -v -p java.lang.Thread（run() 的 Code 段，逐字取 tools/.javap-raw/java.lang.Thread.javap.txt:1473-1479）', out: [
        '    Code:', '      stack=1, locals=1, args_size=1', '      7: aload_0',
        '      8: getfield      #142                // Field target:Ljava/lang/Runnable;',
        '     11: invokeinterface #212,  1          // InterfaceMethod java/lang/Runnable.run:()V'] }
    },
    // ── 232 ── main 回到 bci 32
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(32, 'aload_3'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 32, kind: 'java' },
      currentThread: 'main',
      threads: th([mainThread(32, [], null), worker('w1', HI1), IDLE[0], IDLE[1]]),
      what: 'main 从 start() 回到自己的帧（bci 32）；即将 aload_3 把 t2 推上栈。此刻线程表里已经多了 w1 —— 它与 main 并行，动画只能把顺序编出来（见 s3-inter 的 demo 标记）。',
      why: 'main 的栈回到了 1 帧、局部表 4 格不变；w1 的栈完全独立（stackBase 不同、frames 各一摞）。这正是 Tab3「线程私有」那一列要画两栏的原因。',
      next: 'bci 33 第二次 invokevirtual #20：t2.start()。',
      cite: 'sources.js Multi.java main（29: invokevirtual #20 size 3 → 32: aload_3 size 1 → 33: invokevirtual #20）；JVMS §2.6 每条线程一个 VM 栈'
    },
    // ── 233 ── main bci 33：第二次 start
    {
      scene: 'multi', phase: 's3-start', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(33, 'invokevirtual #20'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 33, kind: 'java' },
      currentThread: 'main',
      threads: th([mainThread(33, [{ val: 'Thread@0x1200', sig: 'Ljava/lang/Thread;' }], '#20'), worker('w1', HI1), IDLE[0], IDLE[1]]),
      heap: { used: 2097664 },
      phys: { upsert: [{ cat: 'Thread', reservedKb: 23606, committedKb: 1002,
        note: '基线 21 条 + w1 + w2：每条 +1024KB 预留（facts.nmt.Thread 是 21 条时的实测值，此处按条数推演）' }] },
      what: '即将执行第二次 `invokevirtual #20`，目标是 Thread@0x1200。同一条字节码、同一个 CP 项、同一个 Method*，只是栈上的接收者不同 —— 走的是与 t1 一模一样的路。',
      why: 'w2 的出生实测在同一份 strace 里紧跟着：seq 478 `mmap(NULL, 1048576, … MAP_STACK) = 0x7efb79cff000`、seq 479 `clone3(… stack=0x7efb79cff000, stack_size=0xfef80) => {parent_tid=[92237]}`，与 w1 那一对（465/466）同构。它的效果（第二条 thread (anon) rw-p 栈、eetop 回填、w2 上线）落在下一阶段的锚点上。',
      next: '阶段 s3-inter：w1/w2 各自进到 lambda$main$0 的第 0 条指令，开始抢 LOCK。',
      cite: 'facts.syscallSeq.threads seq 478/479（strace 原文）；facts.threads.multiWorkersFromThrLog[1].{stackHi,stackKb,nid:0x16769}；sources.js Multi.java main 33: invokevirtual #20；JVMS §2.11.8 方法调用'
    }
  );
})();
