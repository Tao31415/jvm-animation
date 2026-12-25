// 阶段 s3-inter（32 帧 / 步 234–265）：两条 worker 在 Multi.lambda$main$0 里逐帧交错 ——
// getstatic LOCK → monitorenter（w1 抢到：markWord 00 + 栈上 BasicLock；w2 抢不到：inflate ObjectMonitor、
// _EntryList 排队、state BLOCKED）→ getstatic counter / iconst_1 / iadd / putstatic 在两条线程各自的
// 栈上并排跑 → monitorexit → 唤醒交接 → 回边进第二轮。最后一帧是"若无锁会怎样"的对照。
// 本阶段是全项目唯一允许 tag:'demo' 的地方（设计文档 §十 风险 3）：交错顺序由帧表决定，真实调度不保证此序。
// 字节码真值：sources.js Multi.java methods["lambda$main$0:()V"]（code_length 38、max_stack 2、
// max_locals 3、22 条指令、jumpTargets {"4":[37],"13":[26],"23":[31],"34":[2]}）。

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
  var ORDER = '交错顺序由帧表决定，真实调度不保证此序';

  // ── 堆上的三个关键对象：LOCK（markWord 会随锁状态变）、共享的 Runnable、两个 Thread 对象 ──
  function lockObj(mark) {
    return { addr: A(0x80), cls: 'java/lang/Object', size: 16, gen: 'old', layout: [
      { off: 0, sz: 8, name: 'markWord', val: mark },
      { off: 8, sz: 4, name: 'compressed klass', val: '0x00000d68（jol 实测 java.lang.Object 的 klass id）' },
      { off: 12, sz: 4, name: 'padding', val: '—' } ] };
  }
  // 起点值钉死为 jol 实测的那一枚：facts._provenance.objSizes 的四段样本里 object header: mark 全是
  // 0x0000000000000001 (non-biasable; age 0) —— 低 2 位 01 = unlocked、age 域 0、偏向位 0（JEP 374 已删偏向锁）。
  var MARK_UNLOCKED = '0x0000000000000001（unlocked：低 2 位 01；起点值 = jol 实测的 non-biasable; age 0）';
  var MARK_THIN_W1 = '0x00007eff74821f80（thin lock：低 2 位 00，高位 = w1 栈上 BasicLock 的地址）';
  // 膨胀之后 markWord 放的是 ObjectMonitor* | 0b10（十进制末位 2，不是 0/4/8 那种 00/01 组合）。
  // 同一个监视器 = 同一个指针，所以"归谁持有"绝不能改数值，只能改尾注：下面三个常量共用 MONITOR，
  // 差别只在 _owner 那句话 —— 帧 244/245…250 用 OWNER_W1，251/252/259 用 FREE，253…258 用 OWNER_W2。
  var MONITOR = '0x00007efb88050402';
  var MARK_FAT_OWNER_W1 = MONITOR + '（fat：低 2 位 10，高位 = ObjectMonitor*；_owner=w1）';
  var MARK_FAT_FREE = MONITOR + '（fat：低 2 位 10，高位 = ObjectMonitor*；_owner=0：持有者已退出，等下一个 enter 认领，也等 deflation 才缩回薄锁）';
  var MARK_FAT_OWNER_W2 = MONITOR + '（fat：低 2 位 10，高位 = ObjectMonitor*；_owner=w2）';
  var LAMBOBJ = { addr: A(0x1100), cls: 'Multi$$Lambda$14', size: 16, gen: 'young', layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked：低 2 位 01，identity hash 未算）' },
    // compressed klass 不给编造的数：jol 的 6 个样本（Object/Hello/String/byte[12]/byte[0]/Thread-截断）里没有 lambda 类。
    { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：jol 的 6 个样本里没有 Multi$$Lambda$14）' },
    { off: 12, sz: 4, name: '（无捕获字段）', val: '—' } ] };
  // tid 22/23 是**号段下界推演**，不是实测：实测到的只有 Thread.print 名字后的 `#N`（facts.threads.atMain[].threadNo
  // =1–8/15/16/19/20/21/22，号只递增不回收），"`#N` 就是 Java 层那个 private final long tid"属静态阅读 HotSpot
  // JavaThreadPrinter 的结论（本机没有 C++ 源码树）；Attach Listener 的 22 是采集时 jcmd attach 唤起的懒建线程，
  // 所以没人 attach 的干净运行里 1–21 之后第一个可用号是 22。完整推理见 198-s3-thread.js 帧 206 与 212 文件头注。
  // 另两套口径别混：Thread.print 行里的 tid=0x… 是 JavaThread* 指针、NMT 的 (thread #N) 是条数、ps -T 的 SPID 是内核 tid。
  function threadObj(addr, name, status, blocker) {
    return JVM.threadObj240(addr, { name: name, tid: (name === 'w1' ? '22' : '23') + '（号段推演）',
      mark: '0x0000000000000001（unlocked：低 2 位 01，JEP 374 起无偏向锁）',
      eetop: '0x00007efb8804' + (name === 'w1' ? 'a000（JavaThread*）' : 'b000（JavaThread*）'),
      target: 'Multi$$Lambda$14@0x1100', locals: 'ThreadLocalMap@0x…',
      status: status, blocker: blocker || 'null' });
  }
  var OBJS = R.objs.concat([lockObj(MARK_UNLOCKED), LAMBOBJ,
    threadObj(A(0x1110), 'w1', '1（RUNNABLE）'), threadObj(A(0x1200), 'w2', '1（RUNNABLE）')]);
  var CLASSES = R.classes.concat([
    { name: 'Multi', cpCount: 80, classBytes: 1429, flags: 'ACC_PUBLIC ACC_SUPER', methods: [
      { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 54, maxStack: 4, maxLocals: 4 },
      { name: 'lambda$main$0', desc: '()V', flags: 'ACC_PRIVATE ACC_STATIC ACC_SYNTHETIC', codeLen: 38, maxStack: 2, maxLocals: 3 }],
      cp: [{ idx: 44, kind: 'Fieldref', text: '#33.#45 // Multi.LOCK:Ljava/lang/Object;', state: 'resolved', value: 'Object@0x80' },
           { idx: 32, kind: 'Fieldref', text: '#33.#34 // Multi.counter:I', state: 'resolved', value: '0' }] },
    { name: 'Multi$$Lambda$14/0x00007f2c3c004400', flags: 'ACC_FINAL', generated: true, superName: 'java/lang/Object',
      interfaces: ['java/lang/Runnable'], methods: [{ name: 'run', desc: '()V', flags: 'ACC_PUBLIC', codeLen: null }] }]);

  // ── 帧构造器：tid/bci/局部表/操作数栈/CP 指针；monitored 只在临界区里为真 ──
  function lam(tid, bci, iv, operands, cpRef, monitored, state) {
    var locals = [];
    if (bci >= 2) locals.push({ slot: 0, name: 'i', sig: 'I', val: String(iv) });
    if (bci >= 12) locals.push({ slot: 1, name: 'lockref', sig: 'Ljava/lang/Object;', val: 'Object@0x80（astore_1 存的副本）' });
    return { tid: tid, name: tid, kind: 'java', state: state || 'RUNNABLE',
      stackBase: tid === 'w1' ? HI1 : HI2, stackKb: 1024,
      pc: { thread: tid, klass: 'Multi', method: 'lambda$main$0', bci: bci, kind: 'java' },
      frames: [{ klass: 'Multi', method: 'lambda$main$0', bci: bci, locals: locals, operands: operands,
                 returnBci: null, cpRef: cpRef, monitored: !!monitored }], nativeFrames: [] };
  }
  function lamBlocked(tid, iv) {   // 停在 monitorenter 上、栈上留着那个引用
    return lam(tid, 12, iv, [{ val: 'Object@0x80', sig: 'Ljava/lang/Object;' }], '#44', false, 'BLOCKED');
  }
  function mainAt(bci, operands, cpRef) {
    return { tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE',
      stackBase: R.threads[0].stackBase, stackKb: R.threads[0].stackKb,
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: bci, kind: 'java' },
      frames: [{ klass: 'Multi', method: 'main', bci: bci,
        locals: [{ slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040' },
                 { slot: 1, name: 'r', sig: 'Ljava/lang/Runnable;', val: 'Multi$$Lambda$14@0x1100' },
                 { slot: 2, name: 't1', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' },
                 { slot: 3, name: 't2', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1200' }],
        operands: operands, cpRef: cpRef, monitored: false }], nativeFrames: [] };
  }
  function L(v) { return { val: String(v), sig: 'I' }; }
  var LCK = { val: 'Object@0x80', sig: 'Ljava/lang/Object;' };
  function BB(bci, expect) { return { kind: 'byte', cls: 'Multi', method: 'lambda$main$0', bci: bci, expect: expect }; }
  function th(list) { return { upsert: list }; }
  function cp32(v) { return { mt: { classes: [{ name: 'Multi', cp: [{ idx: 32, kind: 'Fieldref',
    text: '#33.#34 // Multi.counter:I', state: 'resolved', value: String(v) }] }] } }; }

  S.push(
    // ── 234 锚点：两条线程都站在 lambda$main$0 的第 0 条指令，各自的局部表与栈 ──
    {
      scene: 'multi', phase: 's3-inter', anchor: true, tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(0, 'iconst_0'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 0, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 0, 0, [], null, false), lam('w2', 0, 0, [], null, false),
                   mainAt(36, [], '#23')].concat(R.threads.slice(1))),
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x12f0), end: A(0x100000) }, used: 2097664, gcCount: 0, upsert: OBJS },
      mt: { loadedCount: 932, metaspaceUsedKb: 765, classSpaceUsedKb: 64, currentClass: 'Multi', classes: CLASSES },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: '交错开始：w1 与 w2 都停在 Multi.lambda$main$0 的第 0 条 `iconst_0`，栈空、局部表还没有 i；main 已跑到 bci 36（join 之前）。',
      why: '从这一帧起 Tab3 的「线程私有」那一列必须并排画两栏：两条线程跑同一份字节码（同一个 Method*、同一个类、同一个堆），但各有自己的 VM 栈、局部表、操作数栈与 PC —— 这一阶段就是把这件事一帧一帧摊开。交错顺序是编排的，所以整段标 demo。',
      next: 'w1 先跑：for 循环的 i=0 与三次比较。',
      cite: 'sources.js Multi.java methods["lambda$main$0:()V"]（0: iconst_0 / 1: istore_0 / 2: iload_0 / 3: iconst_3 / 4: if_icmpge 37，max_stack 2、max_locals 3、code_length 38）；' + ORDER
    },
    // ── 235 w1 bci 1：iconst_0 的效果 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(1, 'istore_0'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 1, kind: 'java' },
      currentThread: 'w1', threads: th([lam('w1', 1, 0, [L(0)], null, false), lam('w2', 0, 0, [], null, false)]),
      what: 'w1 栈上一格 int 0（即将 istore_0 收进 slot0）；w2 仍在 bci 0 原地 —— 它没有被调度，栈也没动。',
      why: '规则 F1 在这里最好使：帧 234 指向 iconst_0 并画它执行之前（栈空），本帧画它执行之后（栈多一格），而本帧自己即将执行的是 istore_0。两栏并排看，"谁改了谁的栈"一目了然。',
      next: 'bci 2 iload_0 把它读回来，准备与 3 比。',
      cite: 'JVMS §2.11.2 iconst_0/istore_0；sources.js 同方法的 size 表（每条 1 字节）；' + ORDER
    },
    // ── 236 w1 bci 2：istore_0 的效果 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(2, 'iload_0'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 2, kind: 'java' },
      currentThread: 'w1', threads: th([lam('w1', 2, 0, [], null, false), lam('w2', 2, 0, [], null, false)]),
      what: 'slot0 i=0 已写入（LocalVariableTable 实测 i 的作用域 start=2 bci、end=37），栈空；w2 也已跑到同一个位置。',
      why: '两个 `i` 是两回事：同一个 slot0、两份栈帧、两份值。这就是为什么 lambda 不需要把 i 放进堆 —— 循环变量是栈上的，天然线程私有。',
      next: 'bci 3 压常量 3，bci 4 比大小。',
      cite: 'sources.js Multi.java methods["lambda$main$0"].locals = [{slot:0,name:"i",sig:"I",start:2,end:37}]；JVMS §2.6、§4.7.13；' + ORDER
    },
    // ── 237 w1 bci 3 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(3, 'iconst_3'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 3, kind: 'java' },
      currentThread: 'w1', threads: th([lam('w1', 3, 0, [L(0)], null, false), lam('w2', 3, 0, [L(0)], null, false)]),
      what: 'iload_0 生效：栈上一格 0；即将压循环上界 3。',
      why: 'max_stack=2 就是这一瞬间：两格 int 并排，if_icmpge 一次性弹掉。方法头 Code 属性里那个 stack=2 不是装饰，是这条路径的栈深历史最大值。',
      next: 'bci 4 的 if_icmpge 决定这一轮进不进循环体。',
      cite: 'JVMS §2.11.2 iload_0/iconst_3、§4.7.3 max_stack；' + ORDER
    },
    // ── 238 w1 bci 4：if_icmpge ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(4, 'if_icmpge 37'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 4, kind: 'java' },
      currentThread: 'w1', threads: th([lam('w1', 4, 0, [L(0), L(3)], null, false), lam('w2', 4, 0, [L(0), L(3)], null, false)]),
      what: '两格并排（0 与 3），即将 `if_icmpge 37`：0 >= 3 不成立 → 落到 bci 7 进循环体，不跳到 37 的 return。',
      why: 'if_icmpge 弹两个 int、净减 2 格，所以下一帧的栈又是空的。跳转目标 37 必须真在字节码表里 —— V3 拿 sources.js 的 jumpTargets {"4":[37]} 对账，编不出假路径。回边 bci 34 → 2 也是同一张表里的。',
      next: 'bci 7：getstatic #44 取 LOCK —— synchronized 块的第一个动作。',
      cite: 'sources.js Multi.java methods["lambda$main$0"].jumpTargets={"4":[37],"13":[26],"23":[31],"34":[2]}；JVMS §6.5 if_icmpge、§2.11.7；' + ORDER
    },
    // ── 239 w1 bci 7：getstatic LOCK ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(7, 'getstatic #44'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 7, kind: 'java' },
      currentThread: 'w1', threads: th([lam('w1', 7, 0, [], null, false), lam('w2', 7, 0, [], null, false)]),
      what: '循环体开始：w1/w2 都站在 `getstatic #44 // Field LOCK:Ljava/lang/Object;` 前，栈空。',
      why: 'synchronized 的监视器对象来自一个静态字段 —— 静态字段在堆上（JDK 8 起 InstanceKlass 的字段表旁边），两条线程 getstatic 拿到的是同一个地址 0x80。互斥的前提就是"抢到的是同一个东西"。',
      next: 'dup / astore_1 / monitorenter：先复制一份引用留作退出时解锁用。',
      cite: 'sources.js Multi.java cp #44 Fieldref `#33.#45 // Multi.LOCK:Ljava/lang/Object;` + <clinit>（0: new #2 … 7: putstatic #44）；JVMS §6.5 getstatic、JLS §17.1（LOCK 当监视器用）；' + ORDER
    },
    // ── 240 w1 bci 10：dup ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(10, 'dup'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 10, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 10, 0, [LCK], '#44', false), lam('w2', 10, 0, [LCK], '#44', false)]),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 44, kind: 'Fieldref', text: '#33.#45 // Multi.LOCK:Ljava/lang/Object;', state: 'resolved', value: 'Object@0x80' }] }] },
      what: 'getstatic 已把 Object@0x80 压上栈（两线程各自一格、同一个地址）；即将 dup 成两格。',
      why: '为什么要 dup + astore_1？因为 monitorenter 会把栈上那格引用弹掉，而 monitorexit 还需要它 —— javac 的固定套路，与"编译器把锁对象存进一个额外局部槽"是同一件事。这就是 max_locals 是 3 而不是 1 的原因。',
      next: 'bci 11 astore_1 把副本存进 slot1，剩下一格交给 monitorenter。',
      cite: 'sources.js Multi.java methods["lambda$main$0"]（7 getstatic / 10 dup / 11 astore_1 / 12 monitorenter，maxLocals=3）；JVMS §2.11.2 dup；§6.5 monitorenter 弹 objectref；' + ORDER,
      evidence: { cmd: 'javap -c -p Multi.class', out: [
        '      7: getstatic     #44                 // Field LOCK:Ljava/lang/Object;',
        '     10: dup', '     11: astore_1', '     12: monitorenter'] }
    },
    // ── 241 w1 bci 11：astore_1 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(11, 'astore_1'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 11, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 11, 0, [LCK, LCK], '#44', false), lam('w2', 11, 0, [LCK, LCK], '#44', false)]),
      what: 'dup 生效：同一个 Object@0x80 两格并排；即将 astore_1 收进 slot1（净减 1 格）。',
      why: 'slot1 不在 LocalVariableTable 里（javac 不给合成槽起名字，本帧写成 lockref 只是给面板看），但它确实在帧里占一格 —— 证据是同方法的 StackMapTable：`full_frame offset_delta=23 locals=[int, class java/lang/Object] stack=[class java/lang/Throwable]`，校验器就是靠它确认 slot1 是引用类型。两条线程此刻的栈形：i=0 / lockref 未定 / 栈上两格。',
      next: 'bci 12 monitorenter：真正的抢锁指令，各线程在这里分胜负。',
      cite: 'sources.js Multi.java methods["lambda$main$0"].maxLocals=3（locals 表只有 i@0）与 stackMap（"locals = [ int, class java/lang/Object ]"）；JVMS §2.11.2 astore_1、§4.10.1 结构校验；' + ORDER
    },
    // ── 242 w1 bci 12：monitorenter（执行前） ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(12, 'monitorenter'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 12, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 12, 0, [LCK], '#44', false), lam('w2', 12, 0, [LCK], '#44', false)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_UNLOCKED)] },
      what: '两条线程都在 bci 12 的 monitorenter 前，栈上各留一格 Object@0x80，LOCK 的 markWord 仍是 unlocked（01）。',
      why: '★ 同一时刻同一个方法的两条线程停在同一条指令上 —— 这是全阶段最想让看的一格。区别只在"谁先执行完这条 monitorenter"，而那由调度决定，不由字节码决定。monitorenter 弹掉栈上那格引用（栈深 1 → 0），并锁住它指向的对象。',
      next: '下一帧：w1 的 CAS 成功，markWord 的锁位从 01 变 00，指向 w1 栈上的 BasicLock。',
      cite: 'JVMS §6.5 monitorenter（"objectref 弹出，若该线程未持有则获取监视器"）；sources.js 的 12: monitorenter（size 1）；' + ORDER,
      evidence: { cmd: 'javap -c -p Multi.class', out: ['     12: monitorenter', '     13: getstatic     #32                 // Field counter:I'] }
    },
    // ── 243 cpp：w1 抢到锁 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'synchronizer.cpp', note: 'ObjectMonitor::enter 的轻量级快路径（CAS markWord）' },
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 13, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 13, 0, [], '#44', true), lam('w2', 12, 0, [LCK], '#44', false)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_THIN_W1)] },
      what: 'w1 的 monitorenter 成功（无竞争的快路径）：把 markWord 的原值拷进 w1 栈上的 BasicLock.displaced markWord，然后 CAS 把 markWord 换成"薄锁 + 指向那个 BasicLock"。',
      why: '这一步没有 ObjectMonitor、没有内核 futex、没有状态切换 —— 一条 CAS 指令而已，这就是"无竞争时 synchronized 几乎零成本"的物理根据。栈上那 8+8 字节的 BasicLock 属于 w1 私有的 VM 栈，别的线程看不见；displaced header 是原 markWord 的副本，解锁时要按它写回去。JDK 17 已无偏向锁（JEP 374，JDK 15 删除），所以 markWord 低位只有 01 unlocked / 00 thin / 10 fat 三态。',
      next: 'w2 的 monitorenter 撞上来 —— 这次 CAS 会失败，锁要膨胀。',
      cite: 'objectMonitor.hpp / basicLock.hpp 的 BasicLock{displaced markWord; lock record}；hotspot/share/runtime/synchronizer.cpp 的 try_lock 快路径；01/00/10 三态位段出自 hotspot/share/oops/markWord.hpp 的注释（静态阅读：本机没有 JDK 的 C++ 源码树，jol 也印不出这张字典，所以本帧不给 evidence）；JVMS §6.5 monitorenter；' + ORDER
    },
    // ── 244 cpp：w2 抢不到 → inflate → BLOCKED ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'synchronizer.cpp', note: 'ObjectMonitor::enter：CAS 失败 → inflate → _EntryList' },
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 12, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 12, 0, [LCK], '#44', false, 'BLOCKED'), lam('w1', 13, 0, [], '#44', true)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_FAT_OWNER_W1), threadObj(A(0x1200), 'w2', '2（BLOCKED_ON_SUSPEND → Thread.State.BLOCKED）', 'Object@0x80（在 _EntryList 里）')] },
      what: 'w2 的 CAS 失败（markWord 已被 w1 改成薄锁）→ 锁膨胀成 ObjectMonitor：_owner 仍是 w1（膨胀不改持有者），w2 挂进 _EntryList，Java 侧 threadStatus/Thread.State 变 BLOCKED。',
      why: '膨胀 = 从"只在栈上动 8 字节"升级为"堆外配一个 ObjectMonitor 结构 + 内核 park"。w2 的 VM 栈此刻定格：栈上那一格 Object@0x80 还留着（它的 monitorenter 还没走完），PC 停在 bci 12，i 仍是 0 —— 一个 BLOCKED 线程的私有状态全部冻结在原地，这就是"线程私有"的反面证据。状态字那一格按本项目口径写 2：HotSpot 的 java_lang_Thread 状态位是 0=NEW、1=RUNNABLE、2=BLOCKED_ON_SUSPEND、4=BLOCKED_ON_WAIT、8=WAITING、16=TIMED_WAITING、32=TERMINATED，**等监视器（monitorenter 抢不到）是 2**，4 留给 Object.wait()（那是帧 272 的 main）。NMT 里这类结构记在 Object Monitors 分类下（facts.nmt.ObjectMonitors 实测 reserved=1KB / committed=1KB），不在 Thread 账里，所以 Tab1 的 Thread 条这一帧不该动。',
      next: 'w1 独占临界区：getstatic counter / iconst_1 / iadd / putstatic 四条，看两列栈并排跑。',
      cite: 'hotspot/share/runtime/objectMonitor.cpp 的 enter/inflate（_EntryList、_cxq）；facts.nmt.ObjectMonitors{reservedKb:1,committedKb:1}；threadStatus 的位值是本项目自己的口径（facts 里没有 BLOCKED_ON_* 的实测样本，故不写 evidence）；JLS §17.4.4（解锁 synchronizes-with 后续加锁）；' + ORDER
    },
    // ── 245 w1 bci 13：getstatic counter ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(13, 'getstatic #32'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 13, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 13, 0, [], '#32', true), lamBlocked('w2', 0)]),
      mt: cp32(0).mt,
      what: 'w1 在临界区里，即将 `getstatic #32 // Field counter:I`（此刻 counter 还是 0）；w2 一格未动地挂在 ENTRY 上。',
      why: '读静态字段是"跨线程可见"的唯一渠道之一：counter 不在任何线程的栈上，它在堆上的 Multi 类静态字段里。两条线程读同一个地址，写同一个地址 —— 中间插入另一个线程就会丢更新，这就是最后一帧的对照组。',
      next: 'bci 16 压 1，bci 17 iadd 相加。',
      cite: 'sources.js Multi.java cp #32 Fieldref `#33.#34 // Multi.counter:I`、fields=[{name:LOCK},{name:counter sig:I}]；JVMS §6.5 getstatic、JLS §17.4.1 共享变量；' + ORDER
    },
    // ── 246 w1 bci 16 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(16, 'iconst_1'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 16, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 16, 0, [L(0)], '#32', true), lamBlocked('w2', 0)]),
      mt: cp32(0).mt,
      what: 'counter 的旧值 0 已在 w1 栈上；即将压 1。',
      why: '注意这一格"旧值"：counter++ 在字节码层是 读-改-写 三步，不是原子的一条。V4 会用 JVMS §2.11 复算这一帧的栈深 = 1，与手写的格数对上才算过。',
      next: 'bci 17 的 iadd 弹两格推一格。',
      cite: 'JVMS §2.11.2 iadd；sources.js Multi.java methods["lambda$main$0:()V"] 的 16: iconst_1（size 1；main 的 bci 16 是 astore_2，别把两条混成一条）；' + ORDER
    },
    // ── 247 w1 bci 17：iadd ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(17, 'iadd'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 17, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 17, 0, [L(0), L(1)], '#32', true), lamBlocked('w2', 0)]),
      mt: cp32(0).mt,
      what: '栈上两格：读来的 0 与常量 1；即将 iadd（净减 1 格，结果 1）。',
      why: '两格都在 w1 私有的操作数栈上，堆上的 counter 一个字都还没改 —— 这就是"读改写"中间的那个窗口。若此刻切到 w2 并让它也读到 0，最后只会写入一次 1，两次 ++ 变成一次。',
      next: 'bci 18 putstatic #32 把 1 写回堆上的静态字段。',
      cite: 'JVMS §2.11.2 iadd（弹出 value2、value1，压 result）；JLS §17.4 内存模型；' + ORDER
    },
    // ── 248 w1 bci 18：putstatic ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(18, 'putstatic #32'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 18, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 18, 0, [L(1)], '#32', true), lamBlocked('w2', 0)]),
      mt: cp32(0).mt,
      what: 'iadd 已把两格折成一格 1；即将 `putstatic #32` 写进堆上的 counter —— 这一条才是真正改变共享状态的那一条。',
      why: 'monitorenter/getstatic/iadd 全在 w1 自己的栈上，只有这一条动到了共享世界。V5 会检查 #32 是 Fieldref、V4 会检查此刻栈深 1（putstatic 弹掉它之后下一帧为 0）。',
      next: 'bci 21 把 slot1 的锁引用读回来，准备解锁。',
      cite: 'sources.js Multi.java 的 18: putstatic #32（size 3 → 下一条在 21）；JVMS §6.5 putstatic；' + ORDER
    },
    // ── 249 w1 bci 21 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(21, 'aload_1'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 21, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 21, 0, [], '#32', true), lamBlocked('w2', 0)]),
      mt: cp32(1).mt,
      what: 'putstatic 生效：counter 现在是 1（栈上已空）。即将 aload_1 把当初 dup 出来的那个锁引用取回来。',
      why: '这就是 bci 10 那个 dup 的回报：monitorexit 需要栈上正好有一格 objectref，而它必须与 monitorenter 时那个是同一个对象，否则 IllegalMonitorStateException。slot1 里存着副本，两条线程各存各的。',
      next: 'bci 22 monitorexit：markWord 按 displaced header 复原。',
      cite: 'sources.js Multi.java 的 21: aload_1（size 1）；JVMS §6.5 monitorexit、JVMS §2.11.10；' + ORDER
    },
    // ── 250 w1 bci 22：monitorexit ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(22, 'monitorexit'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 22, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 22, 0, [LCK], '#44', true), lamBlocked('w2', 0)]),
      mt: cp32(1).mt,
      what: '栈上又一格 Object@0x80，即将 monitorexit（弹 1 格）。w2 还在 _EntryList 里等。',
      why: 'javac 给 synchronized 块生成的是一段带异常表的结构：sources.js 的 exceptionTable 实测两条 —— {from 13 to 23, target 26, type any} 与 {from 26 to 29, target 26, type any}。也就是从"取 counter"到"解锁"之间的任何异常（连 finally 自己抛的也算）都会跳去 bci 26：astore_2 / aload_1 / monitorexit / aload_2 / athrow —— 锁一定被释放，这就是 try/finally 在字节码层的形状。本动画走正常路径，那五条不执行（V3 的线性推演在 bci 4 之后也主动承认失效，不去猜分支）。',
      next: '下一帧解锁：薄锁那套"按 displaced header 写回 01"在这里走不通（已膨胀），改由 ObjectMonitor 交接给 w2。',
      cite: 'sources.js Multi.java methods["lambda$main$0"].exceptionTable = [{start:13,end:23,handler:26,catchType:null},{start:26,end:29,handler:26,catchType:null}]（catchType=null 就是 javap 的 any/finally）+ jumpTargets {"13":[26]}；JVMS §2.11.10 同步、§6.5 monitorexit；' + ORDER,
      evidence: { cmd: 'javap -c -p Multi.class（ExceptionTable 与 handler 段）', out: [
        '    Exception table:', '       from    to  target type', '          13    23    26   any', '          26    29    26   any',
        '         26: astore_2', '         27: aload_1', '         28: monitorexit', '         29: aload_2', '         30: athrow'] }
    },
    // ── 251 w1 bci 23：goto 31（解锁效果 + 交接到这一帧） ──
    // 锁状态机（本阶段的链，markWord 数值全程只有 MONITOR 那一个，改的是 _owner 尾注）：
    //   242 unlocked(01) → 243 thin/w1(00) → 244 fat/_owner=w1 → 245…250 保持 → 251 fat/_owner=0
    //   → 252 fat/_owner=0（w2 的 monitorenter 还没执行）→ 253 fat/_owner=w2 → 254…258 保持
    //   → 259 fat/_owner=0 → 266/276 锚点仍是 fat（deflation 之前不缩回薄锁）。
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(23, 'goto 31'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 23, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 23, 0, [], null, false), lamBlocked('w2', 0)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_FAT_FREE)] },
      what: 'monitorexit 生效：w1 的栈空了、monitored 位落下；markWord **没有**缩回 01 —— 已经膨胀过的锁仍是 fat（低 2 位 10、还是那个 ObjectMonitor*），只是 _owner 清成 0。即将 goto 31 跳到 iinc。',
      why: '无竞争时解锁的快路径才是"把 BasicLock 里存的 displaced markWord CAS 写回去"；这一刻已经膨胀，所以走的是 ObjectMonitor::exit：把 _owner 置空、从 _EntryList/_cxq 里挑一个后继 unpark。锁的归属从此由 ObjectMonitor._owner 说话，markWord 只负责"这把锁是 fat 的、监视器在哪"；缩回薄锁要等 Monitor Deflation Thread，本动画不画它那一拍。w2 此刻还是 BLOCKED（unpark 只是让它可运行，monitorenter 没跑完就不算持有），那一格状态字改到 w2 拿到锁的下一帧才翻。',
      next: 'w2 从 bci 12 的 monitorenter 上醒过来；w1 继续 iinc 回边。',
      cite: 'objectMonitor.cpp 的 ObjectMonitor::exit / ObjectMonitor::unpark（JDK 17 的名字，synchronizer.cpp 里只有 ObjectSynchronizer::*）；JVMS §6.5 monitorexit；' + ORDER
    },
    // ── 252 w2 bci 12：轮到 w2（本帧只画"上一拍已完成"：锁已空出，但 w2 还没拿到） ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(12, 'monitorenter'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 12, kind: 'java' },
      currentThread: 'w2',
      threads: th([lamBlocked('w2', 0), lam('w1', 23, 0, [], null, false)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_FAT_FREE)] },
      what: '★ 交接位：w1 已经释放（_owner=0、锁还胖着），w2 被 unpark 之后重新站在**同一条** bci 12 的 monitorenter 前 —— 栈上那格 Object@0x80 从头到尾没弹过。本帧即将执行它，所以 _owner=w2 还不能画（那是下一帧的效果）。',
      why: '同一个 bci 12、同一份字节码，两次执行结果不同 —— 差别不在程序里，在调度与锁状态里。这也是"为什么必须标 demo"：真实机器上 w2 什么时候被唤醒、唤醒后是否立刻抢到锁，都不由帧表说了算。规则 F1 在这一帧最较真：src 写的是"即将执行 monitorenter"，快照就只能停在"上一拍（w1 的 exit）已完成、本拍效果还没发生"的那一格，胖锁 _owner=0 + w2 仍记 BLOCKED 两样合起来才是这一拍的真相。',
      next: '下一帧 w2 拿到锁：markWord 的 _owner 翻成 w2，threadStatus 才回 1（RUNNABLE）。',
      cite: 'JLS §17.1（监视器的获取与释放）；objectMonitor.cpp 的 try_with_owner / _EntryList 出队；' + ORDER
    },
    // ── 253 w2 bci 13 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(13, 'getstatic #32'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 13, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 13, 0, [], '#32', true), lam('w1', 23, 0, [], null, false)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_FAT_OWNER_W2), threadObj(A(0x1200), 'w2', '1（RUNNABLE）')] },
      mt: cp32(1).mt,
      what: 'w2 的 monitorenter 已兑现：胖锁的 _owner 现在是 w2、threadStatus 回 1（RUNNABLE）、monitored 位落下。它站在临界区里即将读 counter（此刻=1，是 w1 刚写的）；w1 卡在 bci 23，还没执行 iinc。',
      why: '两栏并排：w2 的 i=0、锁引用在 slot1、monitored=true；w1 的 i=0、栈空、monitored=false（已退出块）。同一份字节码、两份完全私有的状态、一个共享的 int。',
      next: '读来的 1 与常量 1 相加 —— 这一轮的结果会是 2。',
      cite: 'sources.js Multi.java 13: getstatic #32（size 3 → 16）；JVMS §2.11.2；' + ORDER
    },
    // ── 254 w2 bci 16 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(16, 'iconst_1'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 16, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 16, 0, [L(1)], '#32', true), lam('w1', 23, 0, [], null, false)]),
      mt: cp32(1).mt,
      what: 'w2 栈上一格 1（它读到的旧值）；即将压 1。',
      why: '同一个 slot、同一条 getstatic，w1 那一轮拿到的是 0、w2 这一轮拿到的是 1 —— 差的就是锁把两步隔开了。',
      next: 'bci 17 iadd → 2。',
      cite: 'JVMS §2.11.2 iconst_1；' + ORDER
    },
    // ── 255 w2 bci 17：iadd ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(17, 'iadd'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 17, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 17, 0, [L(1), L(1)], '#32', true), lam('w1', 23, 0, [], null, false)]),
      mt: cp32(1).mt,
      what: '两格并排（旧值 1 与常量 1），即将 iadd；w1 仍在 23。',
      why: '如果此刻没有锁：w1 在 iadd 之前被打断、w2 也读到 1、两边都写 2 —— 两次 ++ 只涨了一格。锁的作用不是"让加法变原子"，而是"把读改写圈成一个不可切分的区"。',
      next: 'bci 18 putstatic 写回 2。',
      cite: 'JLS §17.4.5 happens-before、JVMS §2.11.2 iadd；' + ORDER
    },
    // ── 256 w2 bci 18：putstatic ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(18, 'putstatic #32'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 18, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 18, 0, [L(2)], '#32', true), lam('w1', 23, 0, [], null, false)]),
      mt: cp32(1).mt,
      what: 'w2 的 iadd 折成一格 2；即将 putstatic 写进共享的 counter。',
      why: '写静态字段是"发布"：monitorexit 之前的写在解锁之后对下一个进锁的线程可见（JLS §17.4.5：解锁 happens-before 后续对同一监视器的加锁）。这条边是锁给的正确性，而不是运气。',
      next: 'aload_1 / monitorexit 把 w2 的这一轮收尾。',
      cite: 'JLS §17.4.4 同步序（加锁/解锁顺序约束）、JVMS §6.5 putstatic；' + ORDER
    },
    // ── 257 w2 bci 21 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(21, 'aload_1'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 21, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 21, 0, [], '#32', true), lam('w1', 23, 0, [], null, false)]),
      mt: cp32(2).mt,
      what: 'counter 现在是 2（两条线程各加一次，账目对得上）；w2 即将取回 slot1 里的锁引用。',
      why: '此刻两条线程的 i 都还是 0 —— 因为它们都还没执行本轮的 iinc。这个"卡在同一个循环轮次里"的错位，正是交错执行最直观的样子。',
      next: 'bci 22 monitorexit。',
      cite: 'sources.js Multi.java 21: aload_1 → 22: monitorexit → 23: goto 31；JVMS §2.11.2；' + ORDER
    },
    // ── 258 w2 bci 22：monitorexit ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(22, 'monitorexit'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 22, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 22, 0, [LCK], '#44', true), lam('w1', 23, 0, [], null, false)]),
      mt: cp32(2).mt,
      what: 'w2 的栈上又一格 Object@0x80，即将 monitorexit；w1 还停在 23，它将在下一帧继续回边。',
      why: '两栏的对照：w1 的 pc=23（块外，monitored=false）、w2 的 pc=22（块内最后一格，monitored=true）。同一条字节码序列，两条线程各有一台独立的解释器状态机。',
      next: 'goto 31 → 交接回 w1 的 iinc。',
      cite: 'JVMS §6.5 monitorexit；' + ORDER
    },
    // ── 259 w2 bci 23：goto 31（seam） ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(23, 'goto 31'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 23, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 23, 0, [], null, false), lam('w1', 23, 0, [], null, false)]),
      heap: { used: 2097664, upsert: [lockObj(MARK_FAT_FREE)] },
      what: 'w2 退出临界区（锁仍是 fat、_owner 清成 0，和帧 251 那一次出口同一种状态），goto 31 走向 iinc；此刻两条线程都在 bci 23，谁先去 31 由调度决定。',
      why: '本帧之后 w1 与 w2 都只剩"iinc → 回边 → 再进锁"这一件事要做；帧表把剩下的两轮压缩成一帧陈述（下面两帧各画一次 iinc，然后一次总结），因为逐条重画 6 遍同一段字节码只会淹没重点。',
      next: 'w1 先执行 iinc 0,1：它的 i 从 0 变 1。',
      cite: 'sources.js Multi.java jumpTargets {"23":[31]}；JVMS §2.11.7 goto；' + ORDER
    },
    // ── 260 w1 bci 31：iinc ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(31, 'iinc 0, 1'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 31, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 31, 0, [], null, false), lam('w2', 23, 0, [], null, false)]),
      mt: cp32(2).mt,
      what: 'w1 在 bci 31 的 `iinc 0, 1` 前：这条指令不碰操作数栈，直接把 slot0 的 i 加 1（栈深 0 → 0）。',
      why: 'iinc 是少数"就地改局部变量"的指令：operand 实测是 "0, 1"（slot 0，增量 1），宽 3 字节。V3 用它算下一条：31+3=34 ✓。这也解释了为什么 for 的自增不需要 load/store 一对。',
      next: 'bci 34 goto 2 是回边 —— 也是解释器的安全点候选位置。',
      cite: 'sources.js Multi.java 的 31: iinc 0, 1（size 3）；JVMS §6.5 iinc、§2.11.2；' + ORDER
    },
    // ── 261 w1 bci 34：回边 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(34, 'goto 2'),
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 34, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 34, 1, [], null, false), lam('w2', 23, 0, [], null, false)]),
      mt: cp32(2).mt,
      what: 'iinc 生效：w1 的 i 现在是 1，而 w2 的 i 仍是 0 —— 两个同名局部量彻底分家。即将 `goto 2` 回到循环头。',
      why: '回边是 HotSpot 插安全点轮询的位置之一（另两个是方法调用与显式阻塞点）：S3 最后 4 帧的 SafepointSynchronize 就是靠这些位置让所有线程在同一时刻停下。这一帧的两栏 i 值不同，是"线程私有"最省纸的画法。',
      next: 'w2 也执行它那一轮的 iinc。',
      cite: 'sources.js Multi.java jumpTargets {"34":[2]}；safepointSynchronize.cpp 的 `_allow_safepoint` 与回边计数（阶段 s3-safep 展开）；JVMS §2.11.7 控制转移（回边 34→2）；' + ORDER
    },
    // ── 262 w2 bci 31：iinc ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(31, 'iinc 0, 1'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 31, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 31, 0, [], null, false), lam('w1', 3, 1, [L(1)], null, false)]),
      mt: cp32(2).mt,
      what: '轮到 w2 执行 iinc（它的 i 0→1）；同一时刻 w1 已经在第二轮的 bci 3 iload_0 之后，栈上一格它自己读来的 1。',
      why: '这一帧是"两条线程不同步"的硬证据：同一个方法、同一个 bci 序列，w1 在第二轮、w2 还在第一轮的收尾。若把它们画进一摞栈，动画就会自相矛盾 —— 所以 Tab3 必须两栏并排。',
      next: 'w2 的 goto 2 → 第二轮。',
      cite: 'sources.js Multi.java methods["lambda$main$0"]（2: iload_0 / 31: iinc 0, 1）；JVMS §2.6 每条线程一个 VM 栈；' + ORDER
    },
    // ── 263 w2 bci 34：回边 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: BB(34, 'goto 2'),
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 34, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 34, 1, [], null, false), lam('w1', 12, 1, [LCK], '#44', false)]),
      mt: cp32(2).mt,
      what: 'w2 的 i 已到 1，goto 2 回循环头；w1 已在第二轮的 bci 12 上再次抢锁（它的对手还是那把锁）。',
      why: '第二轮起每条指令都重复一遍：i=1 时读 counter=2、写 3；i=2 时读 3、写 4。锁的排队次序每轮都可能不同，动画只把"哪条线程持有 markWord"这件事在每轮开头各画一次。',
      next: '下面两帧收束：一次陈述剩下的轮次，一次给"若无锁"的对照。',
      cite: 'sources.js Multi.java 的 34: goto 2（回边，jumpTargets 实测）；' + ORDER
    },
    // ── 264 demo：第二/三轮的账 + 两列栈收束 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'Multi', line: 6, expect: 'Runnable r = () ->' },
      pc: { thread: 'w1', klass: 'Multi', method: 'lambda$main$0', bci: 4, kind: 'java' },
      currentThread: 'w1',
      threads: th([lam('w1', 4, 2, [L(2), L(3)], null, false), lam('w2', 4, 2, [L(2), L(3)], null, false)]),
      mt: cp32(4).mt,
      what: '把剩下的轮次一次结清：第二轮两条线程各进一次锁、各加一次（2→3 由 w1 写、3→4 由 w2 写）—— 两栏的 i 都到了 2，此刻都站在自己第三轮的 if_icmpge 前，栈上 2 与 3，counter=4。',
      why: '为什么不逐帧重画：同一段字节码要跑 6 遍，全部摊开是 100+ 帧且零新增信息；本阶段的重点是"两份私有状态 + 一份共享变量"，第三遍只是重复。计数账：w1 写 1、3、5，w2 写 2、4、6 —— 六次 enter/exit，最后那两次落在下一阶段的两栏里（s3-join 的锚点就是 w1 已跑完、w2 正站在第三轮的 getstatic counter 前）。每一轮的抢锁顺序都是编排的。',
      next: '最后一帧给对照组：如果没有那两把锁会怎样。',
      cite: 'sources.js Multi.java main 与 lambda$main$0 的指令表（每轮都走 2→4→7→12→13→18→22→23→31→34→2）；java Multi 实跑得 6（见 s3-join 末帧控制台）；' + ORDER
    },
    // ── 265 demo：对照组"若无锁" + 阶段收尾 ──
    {
      scene: 'multi', phase: 's3-inter', tag: 'demo', layer: 'jvms', focus: 'jvm',
      src: { kind: 'java', cls: 'Multi', line: 6, expect: 'Runnable r = () ->' },
      pc: { thread: 'w2', klass: 'Multi', method: 'lambda$main$0', bci: 4, kind: 'java' },
      currentThread: 'w2',
      threads: th([lam('w2', 4, 2, [L(2), L(3)], null, false), lam('w1', 4, 2, [L(2), L(3)], null, false), mainAt(36, [], '#23')]),
      mt: cp32(4).mt,
      what: '★ 对照组（纯推演）：如果把 bci 12/22 那两条 monitorenter/monitorexit 抹掉，两条线程可以在同一个旧值上各做一次 iadd —— 比如两边都读到 4、都算出 5、都写 5，剩下六次 ++ 里有两次凭空蒸发。',
      why: '这是全项目唯一一处"明知非真但为了讲清概念而画"的东西，也是本阶段整段标 demo 的原因：带锁的实际结果是 6（与 java Multi 的实测输出一致，见 s3-join 末帧），无锁的丢更新只是把 §2.11.2 的读改写三步摊开就能看出的可能性，不是这次跑出来的值。本帧两栏仍停在带锁的正常世界里（i=2、counter=4），对照只写在文字里，绝不改栈。',
      next: '阶段 s3-join：main 站在 bci 36/37 调 t1.join()，两条 worker 收尾退场。',
      cite: 'JLS §17.4 内存模型与不允许的乱序；本帧效果为推演，非实测（实测值 6 见 sources.js + `java -Xms64m -Xmx64m Multi`）；' + ORDER,
      evidence: { cmd: 'java -Xms64m -Xmx64m Multi', out: ['6'] }
    }
  );
})();
