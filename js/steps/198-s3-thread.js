// 阶段 s3-thread（14 帧 / 步 198–211）：main 的前 13 条指令 —— invokedynamic #7 造 Runnable（运行时生成
// Multi$$Lambda$… 类，进 Metaspace）→ 两次 new Thread + invokespecial Thread.<init>(Runnable,String)。
// 教学核心：堆上的 java.lang.Thread 对象 eetop=0（这个字段是 long，0 即 C++ 侧的 nullptr）—— "Java 线程对象还不是线程"。
// 数据出处：js/data/sources.js["Multi.java"]（javap -v -p -c -l 烘出来的一张表，指令数/bci/栈深都以它为准）。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.APP_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;
  var A = JVM.heapAddr;

  function k(name, flags, methods, extras) {
    var c = { name: name, flags: flags, methods: methods };
    for (var x in (extras || {})) c[x] = extras[x];
    return c;
  }
  // javap -v -p Multi.class 实测：class 1429B、major 61、this_class #33、super #2、fields 2、methods 4。
  // main 的 Code 属性 code_length 54、26 条指令、max_stack 4、max_locals 4（sources.js methods["main"]）。
  var MULTI = k('Multi', 'ACC_PUBLIC ACC_SUPER', [
    { name: '<clinit>', desc: '()V', flags: 'ACC_STATIC', codeLen: 11 },
    { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 54, maxStack: 4, maxLocals: 4 },
    { name: 'lambda$main$0', desc: '()V', flags: 'ACC_PRIVATE ACC_STATIC ACC_SYNTHETIC', codeLen: 38, maxStack: 2, maxLocals: 3 }],
    { cpCount: 80, classBytes: 1429, magic: '0xCAFEBABE', major: 61, thisClass: 33, superClass: 2,
      fieldsCount: 2, methodsCount: 4,
      fields: [{ name: 'LOCK', sig: 'Ljava/lang/Object;', flags: 'ACC_STATIC ACC_FINAL' },
               { name: 'counter', sig: 'I', flags: 'ACC_STATIC' }],
      cp: [{ idx: 7, kind: 'InvokeDynamic', text: '#0:#8 // #0:run:()Ljava/lang/Runnable;', state: 'unresolved' },
           { idx: 11, kind: 'Class', text: '#12 // java/lang/Thread', state: 'resolved' },
           { idx: 13, kind: 'String', text: '#14 // w1', state: 'unresolved' },
           { idx: 15, kind: 'Methodref', text: '#11.#16 // java/lang/Thread."<init>":(Ljava/lang/Runnable;Ljava/lang/String;)V', state: 'unresolved' },
           { idx: 18, kind: 'String', text: '#19 // w2', state: 'unresolved' },
           { idx: 32, kind: 'Fieldref', text: '#33.#34 // Multi.counter:I', state: 'unresolved', value: '0' },
           { idx: 44, kind: 'Fieldref', text: '#33.#45 // Multi.LOCK:Ljava/lang/Object;', state: 'resolved', value: 'Object@0x100080' }] });
  // Multi$$Lambda$… 不在 sources.js 里（运行时生成，见 sources.js 的 notes 与下面几帧的 tag:'inferred'）。
  // 这里只写"名字规则 + 一个实现 Runnable 的 run()"，不伪造它的字节码。
  var LAMBDA = k('Multi$$Lambda$14/0x00007f2c3c004400', 'ACC_FINAL', [
    { name: '<init>', desc: '(Ljava/lang/Runnable;)V', flags: 'ACC_PRIVATE', codeLen: null },
    { name: 'run', desc: '()V', flags: 'ACC_PUBLIC', codeLen: null }],
    { cpCount: null, generated: true, superName: 'java/lang/Object', interfaces: ['java/lang/Runnable'] });
  var LOCK = { addr: JVM.oldAddr(0x80), cls: 'java/lang/Object', size: 16, gen: 'old', layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked：低 2 位 01；JDK 15 起 JEP 374 已删偏向锁）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x00000d68（jol 实测 java.lang.Object 的 klass id）' },
    { off: 12, sz: 4, name: 'padding', val: '—' } ] };
  // compressed klass 一律只写"jol 实测采到的那一枚"：facts._provenance.objSizes 的 jol 原文只有 6 个段
  // （java/lang/Object 0x00000d68、Hello 0x01084208、String 0x0000ec10、byte[12] 与 byte[0] 都是 0x00006838、
  // Thread 段截断在 @Contended 处所以没有 klass 值）。凡不在这 6 个里的类（本文件的 lambda）一律写成
  // "0x…（未采到：…）"，不给一个看着像实测的数 —— 压缩 klass 是本次运行 Klass 分配序 + 移位的结果，抄不来。
  var LAMBOBJ = { addr: A(0x1100), cls: 'Multi$$Lambda$14', size: 16, gen: 'young', layout: [
    { off: 0, sz: 8, name: 'markWord', val: '0x0000000000000001（unlocked：低 2 位 01，identity hash 未算）' },
    { off: 8, sz: 4, name: 'compressed klass', val: '0x…（未采到：jol 的 6 个样本里没有 Multi$$Lambda$14，探针自述 jol 量不了 VM 生成的 lambda 类）' },
    { off: 12, sz: 4, name: '（无捕获字段）', val: '—' } ] };

  // Thread 对象的地址一律落在"TLAB 碰撞前那一格"上（见帧 200/202/208 的 tlab.top），与 A() 同一套字节坐标；
  // markWord 走 threadObj240 的默认值会是 0x…0100000001（bit32 落在 hash 域里 = 已算过 hash），刚 new 出来不该是它。
  var MARK_NEW = '0x0000000000000001（unlocked：低 2 位 01，JEP 374 起无偏向锁）';
  function threadObj(addr, w) {
    var o = w || {};
    if (!o.mark) o.mark = MARK_NEW;
    if (!o.eetop) o.eetop = '0 ← Java 线程对象还不是线程（这个字段是 long，0 即 nullptr）';
    return JVM.threadObj240(addr, o);
  }
  var MAIN = R.threads[0];
  function mainFrames(bci, locals, operands, cpRef) {
    return { upsert: [{ tid: 'main', name: MAIN.name, kind: 'java', state: 'RUNNABLE',
      stackBase: MAIN.stackBase, stackKb: MAIN.stackKb,
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: bci, kind: 'java' },
      frames: [{ klass: 'Multi', method: 'main', bci: bci, locals: locals, operands: operands, cpRef: cpRef, monitored: false }],
      nativeFrames: [] }] };
  }
  function B(bci, expect) { return { kind: 'byte', cls: 'Multi', method: 'main', bci: bci, expect: expect }; }
  var ARGS = { slot: 0, name: 'args', sig: '[Ljava/lang/String;', val: 'String[]@0x1040' };
  var RR = { slot: 1, name: 'r', sig: 'Ljava/lang/Runnable;', val: 'Multi$$Lambda$14@0x1100' };
  var T1 = { slot: 2, name: 't1', sig: 'Ljava/lang/Thread;', val: 'Thread@0x1110' };
  var UNB = { val: 'Thread@0x1110（未初始化）', sig: 'Ljava/lang/Thread;' };
  var UNE = { val: 'Thread@0x1200（未初始化）', sig: 'Ljava/lang/Thread;' };
  var SRc = { val: 'Multi$$Lambda$14@0x1100', sig: 'Ljava/lang/Runnable;' };
  var SW1 = { val: 'String "w1"@CP#13', sig: 'Ljava/lang/String;' };
  var SW2 = { val: 'String "w2"@CP#18', sig: 'Ljava/lang/String;' };

  S.push(
    {
      scene: 'multi', phase: 's3-thread', anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'JVM 已就绪，Multi 刚加载完' },
      pc: { thread: 'main', klass: 'Multi', method: null, bci: null, kind: 'vm' },
      currentThread: 'main', threads: { upsert: R.threads },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: A(0x1100), end: A(0x100000) }, used: 2097168, gcCount: 0, upsert: R.objs.concat([LOCK]) },
      mt: { loadedCount: 931, metaspaceUsedKb: 762, classSpaceUsedKb: 64, currentClass: 'Multi',
            classes: R.classes.concat([MULTI]) },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'S3 起步：JVM 已就绪，Multi 已加载，静态字段 LOCK 指向的那个 Object 就在堆上。',
      cite: 'javap -c -p Multi.class 的 <clinit>（0: new #2 / 4: invokespecial #1 / 7: putstatic #44 Multi.LOCK）；本锚点把 S2 末帧之后的世界整张重新播种（跨场景锚点：V10 只豁免堆对象一格，threads / mappings 两通道照样逐条回查，所以这里端的是 facts.threads.atMain 的全 6 条 VM 级线程）',
      why: 'S3 的锚点比 S1/S2 多一个 LOCK 对象：`static final Object LOCK = new Object()` 是 <clinit> 里建的，此刻就在堆上，两条 worker 线程后面要抢它。堆面板只有一套线性字节坐标（base 0xfc000000 + 偏移）：底图里 PrintStream@0x100200、main 的 Thread@0x1002c0、Class@0x101000 都是启动期落到 old 侧的格子，本轮 young 分配的 TLAB 起点则取 0x1100，之后每 new 一个对象就把它当前的 top 作为对象地址、再按实测尺寸往前碰。',
      next: 'main 的第 0 条指令：invokedynamic #7 造 Runnable。'
    },
    // ── 199 ── bci 0：invokedynamic（即将执行，栈空）
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(0, 'invokedynamic #7'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 0, kind: 'java' },
      currentThread: 'main', threads: mainFrames(0, [ARGS], [], '#7'),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 7, state: 'unresolved' }] }] },
      what: '即将执行 bci 0 的 `invokedynamic #7, 0`：操作数栈是空的，局部表只有 slot0 args；引导方法还没跑。',
      why: 'lambda 不是内部类的语法糖：class 文件里只有一条 invokedynamic + BootstrapMethods 属性（#63 MethodHandle → LambdaMetafactory.metafactory，#71 MethodHandle → Multi.lambda$main$0），运行的类是运行时生成的 —— 所以下一帧方法区才会多出一格。',
      next: 'BootstrapMethods 表被读出来，LambdaMetafactory.metafactory 用 Lookup.defineHiddenClass 生成 Multi$$Lambda$… 并实例化。',
      cite: 'sources.js Multi.java methods["main"] 第 0 条 `0: invokedynamic #7, 0 // InvokeDynamic #0:run:()Ljava/lang/Runnable;`（5 字节宽，下一条在 bci 5）+ cp #63/#64/#71/#72；JVMS §6.5 invokedynamic、§4.7.23 BootstrapMethods',
      evidence: { cmd: 'javap -v -p Multi.class', out: [
        '  #7 = InvokeDynamic      #0:#8         // #0:run:()Ljava/lang/Runnable;',
        ' #63 = MethodHandle 6:#64  // REF_invokeStatic java/lang/invoke/LambdaMetafactory.metafactory:…',
        ' #71 = MethodHandle 6:#72  // REF_invokeStatic Multi.lambda$main$0:()V',
        '  0: invokedynamic #7,  0              // InvokeDynamic #0:run:()Ljava/lang/Runnable;'] }
    },
    // ── 200 ── bci 5：astore_1（invokedynamic 的效果落在这一帧）
    {
      scene: 'multi', phase: 's3-thread', tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: B(5, 'astore_1'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 5, kind: 'java' },
      currentThread: 'main', threads: mainFrames(5, [ARGS], [SRc], '#7'),
      mt: { loadedCount: 932, metaspaceUsedKb: 765, currentClass: 'Multi$$Lambda$14', classes: [LAMBDA] },
      heap: { used: 2097184, tlab: { top: A(0x1110) }, upsert: [LAMBOBJ] },
      what: '`invokedynamic` 的效果：方法区多出一个运行时生成的类 Multi$$Lambda$14（实现 Runnable），堆上 TLAB 从 top=0x1100 碰出 16B 给它（→0x1110，对象地址就写 0x1100：对象地址 = 碰撞前的 top，二者是同一套字节坐标）；这一帧即将 astore_1 把它存进 slot1。',
      why: '这个类住在 Metaspace（HotSpot 里是 hidden class，由 Lookup.defineHiddenClass 建）、名字带 `0x00007f2c…` 的地址后缀 —— 每次跑都可能不同，所以 facts 里只能记名字规则不能记全名。sources.js 的 notes 就写着"lambda 目标由 LambdaMetafactory 运行时生成，字节码不在 class 文件里"，因此本帧标 inferred，实例大小也按无捕获 lambda 推演。堆头那一格 compressed klass 同理留白："未采到"是本项目对 klass id 的唯一合法写法 —— facts._provenance 的 jol 原文只有 6 个段（Object / Hello / String / byte[12] / byte[0] / Thread，最后一段还截断在 @Contended 处），里面根本没有 Multi$$Lambda$14，而探针自述 jol 也量不了 VM 生成的 lambda 类（`Class is not found: JolProbe$$Lambda$78/0x…`）；压缩 klass 是本次运行 Klass 分配序右移 3 位的结果，推不出来，也不该编一个像实测的数。',
      next: 'slot1 落定 r；bci 6 的 new #11 要建第一个 Thread 对象。',
      cite: 'sources.js Multi.java notes + java.lang.invoke.LambdaMetafactory 的 metafactory 字节码（0: new #7 … 55: invokespecial #33 / 58: astore 6 / 70: areturn，max_stack 11）；实例 16B 推演依据：facts.objSizes["lambda(no-capture)"]=null（jol 取不到），按"与 java/lang/Object 同形 = markWord 8 + compressed klass 4 + 4B 对齐位"算',
      evidence: { cmd: 'javap -v -p Multi.class | sed -n "/BootstrapMethods/,$p"', out: [
        'BootstrapMethods:',
        '  0: MethodHandle #63: java/lang/invoke/LambdaMetafactory.metafactory:…',
        '    arguments: [ MethodType #70: ()V, MethodHandle #71: REF_invokeStatic Multi.lambda$main$0:()V, MethodType #70 ]'] }
    },
    // ── 201 ── bci 6：new #11（astore_1 的效果：slot1 = r）
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(6, 'new #11'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 6, kind: 'java' },
      currentThread: 'main', threads: mainFrames(6, [ARGS, RR], [], '#11'),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 11, kind: 'Class', text: '#12 // java/lang/Thread', state: 'resolved' }] }],
            currentClass: 'Multi' },
      what: '`astore_1` 已把 Runnable 引用存进 slot1（LocalVariableTable：r 的作用域从 bci 6 开始）。即将执行 `new #11`：栈上还空着。',
      why: 'new 只做一件事 —— 按 InstanceKlass 的实例大小（这里是 240B）在 TLAB 上指针碰撞，把 markWord/klass 两个头字段写好，然后推一个"未初始化引用"上栈。对象在此刻不可用：JVMS 要求它必须先被 invokespecial 初始化，否则 verifier 报错。',
      next: 'bci 9 的 dup 把这格复制成两格（一份留给构造器，一份留给 astore_2）。',
      cite: 'sources.js Multi.java methods["main"]（6: new #11，size 3；locals 表 r 的 start=6）+ cp #11 Class java/lang/Thread；JVMS §6.5 new、§4.10.1.2 未初始化对象验证规则',
      evidence: { cmd: 'javap -c -p -l Multi.class', out: [
        '      6: new           #11                 // class java/lang/Thread',
        '      LocalVariableTable: slot 1 name r sig Ljava/lang/Runnable; start 6 end 54'] }
    },
    // ── 202 ── bci 9：dup（new 的效果：堆上出现 Thread@0x1110，栈上一格）
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(9, 'dup'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 9, kind: 'java' },
      currentThread: 'main', threads: mainFrames(9, [ARGS, RR], [UNB], '#11'),
      heap: { used: 2097424, tlab: { top: A(0x1200) },
              upsert: [threadObj(A(0x1110), { name: '（还没赋名字）', target: 'null', tid: '还没发号', status: '0（还没进 <init>）' })] },
      what: '`new #11` 的效果落在这里：TLAB 的 top 从 0x1110 往上碰掉 240B（→0x1200），堆上多出 java/lang/Thread@0x1110（只有 markWord + klass 两个头字段有意义），栈上一格未初始化引用；即将执行 dup。',
      why: '注意 Java 侧的对照：这个对象的 eetop 字段还是 0（它是 `private final long eetop`，0 就是 C++ 侧的 nullptr）、threadStatus 是 0、tid 还没发号 —— 此刻它和任何一个普通对象没有任何区别，Java 侧的"线程"只是一个数据结构。',
      next: 'dup 之后栈上有两格同一个引用：一份要交给构造器，一份要留在 astore_2 用。',
      cite: 'facts.objSizes["java/lang/Thread"]=240（jol Instance size）；sources.js Multi.java main 的 9: dup（size 1）；JVMS §2.11.2 dup、§6.5 new',
      evidence: { cmd: 'jol java.lang.Thread（ClassLayout.parseInstance）', out: [
        'java.lang.Thread', '  Ooops: 22  Longs: 3  …  Instance size: 240 bytes'] }
    },
    // ── 203 ── bci 10：aload_1
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(10, 'aload_1'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 10, kind: 'java' },
      currentThread: 'main', threads: mainFrames(10, [ARGS, RR], [UNB, UNB], '#11'),
      what: '`dup` 生效：同一个未初始化引用两格并排。即将 `aload_1` 把 Runnable 推上去。',
      why: '为什么要 dup？因为构造器约定"this 必须在栈上并被 invokespecial 弹掉"，而调用点还得把这个对象存进局部变量 —— 一份用完就没了，所以先复印一份。',
      next: 'bci 11 的 ldc #13 再压一格字符串常量 "w1"，四个参数就齐了。',
      cite: 'sources.js Multi.java main（9: dup size 1 / 10: aload_1 size 1）；JVMS §2.11.2 dup、§6.5 aload_1'
    },
    // ── 204 ── bci 11：ldc #13
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(11, 'ldc #13'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 11, kind: 'java' },
      currentThread: 'main', threads: mainFrames(11, [ARGS, RR], [UNB, UNB, SRc], '#13'),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 13, kind: 'String', text: '#14 // w1', state: 'resolved' }] }] },
      what: '`aload_1` 压好了 r（栈上三格）；即将执行 `ldc #13`，#13 是 String 常量 "w1"，此刻才做惰性解析。',
      why: '"w1" 这个字符串住在堆里（字符串常量池在堆、不在元空间 —— JDK 7 起就搬走了），但它所属的 class 的 CP 项在 Metaspace 的 ConstantPool 结构里。ldc 把引用压栈，不动对象本体。',
      next: 'bci 13 的 invokespecial #15 拿着四个栈格进构造器。',
      cite: 'sources.js Multi.java cp #13 String "w1" / #18 String "w2"；JVMS §5.4.3（字符串常量的解析）、§6.5 ldc、§5.1（运行时常量池住在方法区侧、String 实例本身在堆）',
      evidence: { cmd: 'javap -c -p Multi.class', out: ['     10: aload_1', '     11: ldc           #13                 // String w1'] }
    },
    // ── 205 ── bci 13：invokespecial #15
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(13, 'invokespecial #15'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 13, kind: 'java' },
      currentThread: 'main', threads: mainFrames(13, [ARGS, RR], [UNB, UNB, SRc, SW1], '#15'),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 15, kind: 'Methodref',
              text: '#11.#16 // java/lang/Thread."<init>":(Ljava/lang/Runnable;Ljava/lang/String;)V', state: 'resolved' }] }],
            currentClass: 'java.lang.Thread' },
      what: '栈上四格齐了：未初始化引用、未初始化引用、Runnable、String。即将 `invokespecial #15` 进 Thread.<init>(Runnable,String)。',
      why: 'invokespecial 不做虚分派：<init> 的目标在解析期就定死了（#15 是 Methodref，不是 InterfaceMethodref）。构造器主要往对象字段里写 target/name/priority/group，与操作系统毫无来往 —— 这是本项目里最容易讲错的一点。写进去的不止这四格：priority/group 从父线程（main）继承，contextClassLoader 与 inheritedAccessControlContext 也一起继承，tid 则在这条路径上从静态计数器 threadSeqNumber 领号。',
      next: '构造器返回后栈清空；bci 16 的 astore_2 把 t1 存进 slot2。',
      cite: 'sources.js Multi.java cp #15 + main 的 `13: invokespecial #15 // Method java/lang/Thread."<init>":(Ljava/lang/Runnable;Ljava/lang/String;)V`（size 3）；JVMS §6.5 invokespecial、§2.11.2 说明"<init> 必须恰好操作数栈为参数个数"',
      evidence: { cmd: 'javap -p java.lang.Thread | grep -E "eetop|threadStatus|target"（三个字段声明，逐字取 tools/.javap-raw/java.lang.Thread.javap.txt:644/648/688）', out: [
        '  private volatile long eetop;', '  private java.lang.Runnable target;', '  private volatile int threadStatus;'] }
    },
    // ── 206 ── bci 16：astore_2（构造器效果：eetop 仍为 0）
    {
      scene: 'multi', phase: 's3-thread', tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: B(16, 'astore_2'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 16, kind: 'java' },
      currentThread: 'main', threads: mainFrames(16, [ARGS, RR], [UNB], '#15'),
      heap: { used: 2097424, upsert: [threadObj(A(0x1110), { name: 'w1', target: 'Multi$$Lambda$14@0x1100',
        tid: '22（<init> 里向进程级计数器领的号；号段推演，见 why）', status: '0（NEW）',
        eetop: '0 ← Java 线程对象还不是线程（字段是 long，0 即 nullptr）' })] },
      what: '构造器写完了字段：name="w1"、target=Multi$$Lambda$14@0x1100、tid 已发号、threadStatus=0（NEW）—— 但 eetop 仍是 0。即将 astore_2（栈上还剩一份引用没弹）。',
      why: 'eetop 是 Java 线程对象指向 C++ 侧 JavaThread 的指针，类型是 `private volatile long eetop` —— 所以"还没连上"的画法是把 0 画进这一格（0 就是 C++ 侧的 nullptr），而不是写 null。它是 0 就说明"这条线程还不存在"，只是一张待执行的申请表：没有栈、没有内核任务、没有 _thread_in_Java 状态。tid 有号 ≠ 线程活着。号段单独说一句，因为这里是**两套号**最容易混的地方：面板这一格用的是 Java 层那套，而本项目实测到的唯一样本是 jcmd Thread.print 名字后面的 `#N`（facts.threads.atMain[].threadNo：main=1、Reference Handler=2、Finalizer=3…Common-Cleaner=21、Attach Listener=22；中间 9–14/17–18 是快照那一刻已不在清单里的号，这个计数器只递增、不回收）。javap 实测 `java.lang.Thread` 里有一个进程级静态计数器 `threadSeqNumber` 与 `private static synchronized long nextThreadID()`（`0: getstatic #7 / 3: lconst_1 / 4: ladd / 5: dup2 / 6: putstatic #7 / 9: lreturn` —— **先加后返回**，所以第一条线程拿到的是 1 而不是 0，正好对上实测的 main `#1`），`private final long tid` 就在构造器 `init(...)` 的 `242: invokestatic nextThreadID → 245: putfield #163` 那一步领号；至于"`#N` 与 `tid` 是同一个数"，那是静态阅读 HotSpot 的 JavaThreadPrinter（它从线程 mirror 取 tid）的结论 —— 本机没有 JDK 的 C++ 源码树，facts 里也没有 `getId()` 与 `#N` 的同帧对照，所以这句话标静态阅读、不算实测。22 为什么还算得出来：Attach Listener 是懒建的、由采集脚本第一次 jcmd attach 自己唤起（facts.threads 的 note 明写），一次没人 attach 的干净 Multi 运行里 1–21 之后第一个可用号就是 22；那次运行若也被 attach 过就整体后移 —— 所以 22/23 是**按号段推的下界**，实测追不到（facts.threads.atMulti=null）。',
      next: 'bci 17 再来一遍：new #11 建 t2，两条线程共用同一个 Runnable。',
      cite: 'Thread.java 的 eetop 字段与 <init>(Runnable,String)；facts.objSizes["java/lang/Thread"]=240；facts.threads.atMain[].threadNo（= Thread.print 名字后的 #N，实测 1–8/15/16/19/20/21/22）；eetop 仍为 0 与 tid=22 均属推演（构造器路径不含 os::create_thread，且 Multi 的 worker 无外部快照），标 inferred',
      evidence: { cmd: 'javap -c -p Multi.class', out: ['     13: invokespecial #15                 // Method java/lang/Thread."<init>":(Ljava/lang/Runnable;Ljava/lang/String;)V', '     16: astore_2'] }
    },
    // ── 207 ── bci 17：new #11（astore_2 效果：slot2 = t1）
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(17, 'new #11'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 17, kind: 'java' },
      currentThread: 'main', threads: mainFrames(17, [ARGS, RR, T1], [], '#11'),
      what: '`astore_2` 落定 slot2 t1（LocalVariableTable：t1 作用域从 bci 17 起）。即将再执行一次 `new #11` 建第二个 Thread 对象。',
      why: '同一个 r 被两条线程共用是合法的：Runnable 实例本身不可变也无状态（这个 lambda 不捕获任何局部变量），状态全在 lambda$main$0 的私有栈帧里 —— 这正是"线程私有 vs 共享"的第一课。',
      next: '这次分配再吃掉 240B，TLAB 指针往前碰一格。',
      cite: 'sources.js Multi.java methods["main"]（17: new #11；locals t1 start=17）；JVMS §6.5 new；G1 的 TLAB 指针碰撞见 facts.heap（base 0xfc000000 / region 1MB）'
    },
    // ── 208 ── bci 20：dup
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(20, 'dup'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 20, kind: 'java' },
      currentThread: 'main', threads: mainFrames(20, [ARGS, RR, T1], [UNE], '#11'),
      heap: { used: 2097664, tlab: { top: A(0x12f0) },
              upsert: [threadObj(A(0x1200), { name: '（还没赋名字）', target: 'null', tid: '还没发号', status: '0（还没进 <init>）' })] },
      what: '堆上第二个 Thread 对象 @0x1200 就位（240B），栈上一格未初始化引用；即将 dup 成两格。',
      why: '此刻堆上 java/lang/Thread 有三个对象：main 自己那个（0x1002c0，启动期建的、`eetop` 已回填，在底图的 old 侧）、w1（0x1110）、w2（0x1200）—— 后两个才是 main 在 TLAB 上碰出来的 young 对象，地址与帧里的 `tlab.top` 严丝合缝（0x1100 给 lambda、0x1110 给 w1、0x1200 给 w2，每次碰撞 +240B）。w1/w2 的 `eetop` 此刻都还是 0，要到帧 227/234 之后才回填。三样都是 240B，区别只在字段值 —— 对象尺寸与线程数量无关，只与 java.lang.Thread 的字段表有关：class 文件 fields_count 实测 29（含 static），jol 量到 Instance size 240B = 22 个实例字段 + 132B 的 @Contended 空隙；两个数是两套口径，别当成矛盾。',
      next: 'aload_1 / ldc #18 把参数补齐，再走一次构造器。',
      cite: 'javap -v -p java.lang.Thread 实测 fields_count=29（sources.js 的 classFile）；facts.objSizes["java/lang/Thread"]=240；JVMS §2.11.2 dup'
    },
    // ── 209 ── bci 21：aload_1
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(21, 'aload_1'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 21, kind: 'java' },
      currentThread: 'main', threads: mainFrames(21, [ARGS, RR, T1], [UNE, UNE], '#11'),
      what: 'dup 之后两格同一个引用；即将 `aload_1` 再压 r —— 和 t1 那一轮完全一样的三步。',
      why: '两条线程的 slot1 读出来是同一个地址 0x1100：Runnable 是共享的，"各自私有"的是后面每条线程自己的 VM 栈与栈帧。这一帧的栈深 2、下一帧 3，全都能被 JVMS §2.11 反算（V4 就按这条查）。',
      next: 'bci 22 压 "w2"，bci 24 invokespecial 进构造器。',
      cite: 'sources.js Multi.java main（21: aload_1 size 1 / 22: ldc #18 size 2 / 24: invokespecial #15 size 3）；JVMS §2.11.1 操作数栈'
    },
    // ── 210 ── bci 22：ldc #18
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(22, 'ldc #18'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 22, kind: 'java' },
      currentThread: 'main', threads: mainFrames(22, [ARGS, RR, T1], [UNE, UNE, SRc], '#18'),
      mt: { classes: [{ name: 'Multi', cp: [{ idx: 18, kind: 'String', text: '#19 // w2', state: 'resolved' }] }] },
      what: 'aload_1 生效（三格）；即将 `ldc #18 // String w2`。',
      why: 'max_stack 4 就是这个瞬间撑出来的：两格未初始化引用 + Runnable + String = 4。javap 给的 max_stack 从来不是摆设，它是这条路径上操作数栈的历史最大值 —— 下一帧就能亲眼对上。',
      next: 'bci 24 的 invokespecial #15 一次弹掉四格。',
      cite: 'sources.js Multi.java methods["main"].maxStack=4 与 cp #18 String "w2"；JVMS §4.7.3 Code 的 max_stack、§2.11.2 ldc',
      evidence: { cmd: 'javap -c -p -v Multi.class | grep -A3 "main"', out: [
        '  descriptor: ([Ljava/lang/String;)V', '    flags: ACC_PUBLIC, ACC_STATIC', '    Code:', '      stack=4, locals=4, args_size=1'] }
    },
    // ── 211 ── bci 24：invokespecial #15（第二个构造器；效果落在 s3-start 的锚点）
    {
      scene: 'multi', phase: 's3-thread', tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: B(24, 'invokespecial #15'),
      pc: { thread: 'main', klass: 'Multi', method: 'main', bci: 24, kind: 'java' },
      currentThread: 'main', threads: mainFrames(24, [ARGS, RR, T1], [UNE, UNE, SRc, SW2], '#15'),
      heap: { used: 2097664 },
      what: '四格齐（本阶段栈深最高点 = max_stack 4），即将第二次 `invokespecial #15`。这是 s3-thread 的最后一条指令 —— 它的效果打在下一阶段开头。',
      why: '到此为止 main 只做了两件事：造了个 lambda 对象、造了两个 Thread 对象。两个对象的 eetop 都是 0，进程里的线程数一点没变（Tab1 的 NMT Thread 账与 Tab2 的 thread (anon) 段都没有新增）—— 这就是"Java 线程对象 ≠ 线程"的全部证据。',
      next: 'bci 27 astore_3 收 t2，然后 bci 28/29 才是真正创建线程的那条路：invokevirtual Thread.start()。',
      cite: 'sources.js Multi.java main 的 24: invokespecial #15（size 3，下一条 27: astore_3）；JVMS §6.5 invokespecial；交错与真实调度无关，本阶段全部按 main 的单线程顺序走',
      evidence: { cmd: 'javap -c -p Multi.class', out: [
        '     22: ldc           #18                 // String w2',
        '     24: invokespecial #15                 // Method java/lang/Thread."<init>":(Ljava/lang/Runnable;Ljava/lang/String;)V',
        '     27: astore_3', '     28: aload_2', '     29: invokevirtual #20  // Method java/lang/Thread.start:()V'] }
    }
  );
})();
