// 阶段 s2-load（22 帧 / 步 110–131）：五个类逐个 ClassFile 解析 —— this_class / super_class / interfaces、
// 方法表 flags（ACC_ABSTRACT / ACC_PUBLIC）、Shape.area() 没有 Code 属性、CP 项数与 category 2 空号。
// 本阶段结构性数字全部来自 js/data/sources.js（javap -v -p -c -l 烘出来的），loadedCount/用量类数字属推演。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;

  // cls(name, cpCount, flags, methods, extras) —— extras 里放 class 头的实测数字。
  function cls(name, cpCount, flags, methods, extras) {
    var c = { name: name, cpCount: cpCount, flags: flags, methods: methods };
    for (var k in (extras || {})) c[k] = extras[k];
    return c;
  }
  function cp() {
    var a = [], i;
    for (i = 0; i < arguments.length; i += 3) a.push({ idx: arguments[i], kind: arguments[i + 1], text: arguments[i + 2] });
    return a;
  }
  // 五个类的头部（全部 verified：sources.js 的 classFile / cp / methods）
  var HEAD_SHAPES = { magic: '0xCAFEBABE', major: 61, minor: 0, classBytes: 1382, access: 33,
                      thisClass: 46, superClass: 2, interfacesCount: 0, fieldsCount: 0, methodsCount: 3, attributesCount: 4 };
  var HEAD_SHAPE = { magic: '0xCAFEBABE', major: 61, minor: 0, classBytes: 857, access: 1056,
                     thisClass: 8, superClass: 2, interfacesCount: 1, fieldsCount: 0, methodsCount: 3, attributesCount: 4 };
  var HEAD_CIRCLE = { magic: '0xCAFEBABE', major: 61, minor: 0, classBytes: 470, access: 32,
                      thisClass: 8, superClass: 2, interfacesCount: 0, fieldsCount: 1, methodsCount: 3, attributesCount: 3 };
  var HEAD_SQUARE = { magic: '0xCAFEBABE', major: 61, minor: 0, classBytes: 460, access: 32,
                      thisClass: 8, superClass: 2, interfacesCount: 0, fieldsCount: 1, methodsCount: 3, attributesCount: 3 };
  var HEAD_IFACE = { magic: '0xCAFEBABE', major: 61, minor: 0, classBytes: 216, access: 1536,
                     thisClass: 1, superClass: 3, interfacesCount: 0, fieldsCount: 0, methodsCount: 1, attributesCount: 3 };

  function f(scene, phase, opt) {
    opt.scene = scene; opt.phase = phase;
    return opt;
  }
  function J(cls_, line, expect, method) { var o = { kind: 'java', cls: cls_, line: line, expect: expect }; if (method) o.method = method; return o; }

  S.push(
    // ── 110 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      anchor: true, tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: { kind: 'os', cls: null, note: 'JVM 已就绪，开始加载 Shapes' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm' },
      currentThread: 'main', threads: { upsert: R.threads },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: H.base + 0x2000, end: H.base + 0x100000 }, used: 2097152, gcCount: 0, upsert: R.objs },
      mt: { loadedCount: 930, metaspaceUsedKb: 760, classSpaceUsedKb: 64, currentClass: null, classes: R.classes },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: 'S2 起步：JVM 已就绪（930 个类、System.out 在堆上、main 线程可跑），接下来把 Shapes 那五个 class 文件读进来。',
      next: 'main 线程对 `Shapes` 发出加载请求 —— 一个 class 文件对应一个 InstanceKlass。',
      cite: 'javap -v -p Shapes.class；基线 930 = facts.nmt.Class（classes=930，Linux 侧 Hello 那次的实测终值），本场景逐帧的 931…935 是在这条基线上按加载步推（Shapes 那次没有单独取 NMT 样本）；本锚点是 spec:impl §3.2 规则 2 要求的全量世界',
      why: 'S2 从"JVM 已就绪"起步，不重放 S1 的启动链：每个阶段的首帧都是全量锚点，跳步与倒放都从它正向重放。TLAB 的 top 停在 base+0x2000：下面那几 KB 是引导期对象（PrintStream / String / Thread）。'
    }),
    // ── 111 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'systemDictionary.cpp', note: 'SystemDictionary::resolve_or_null' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'SystemDictionary::resolve_or_null' },
      currentThread: 'main',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'SystemDictionary::resolve_or_null' },
        frames: [] }] },
      mt: { currentClass: null, loadedCount: 930 },
      what: '五个类不是一次进来的：`Shapes` 先解析，解析到 super/interface 引用时才把 `Shapes$Shape`、`Shapes$Resolvable` 拖进来，再往下才是 Circle/Square。',
      why: '类装载顺序由符号引用驱动（resolve_or_null → load_class → define_class）。`Shapes$Circle` 的 super_class 指向 `Shapes$Shape`，所以 Shape 一定先于 Circle 完成链接 —— 下一阶段的字段重排与 vtable 才有父类可继承。',
      next: '外层类 Shapes：1382 字节、CP 到 #83、方法表 3 条。',
      cite: 'JVMS §5.3 加载、§5.4.3.1 类解析；systemDictionary.cpp 的 resolve_or_null（用量与顺序为推演）'
    }),
    // ── 112 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 1, 'public class Shapes'),
      pc: { thread: 'main', klass: 'Shapes', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_class_file' },
      what: '`Shapes` 的头十字段：magic 0xCAFEBABE、minor 0 / major 61、access_flags 33 = ACC_PUBLIC|ACC_SUPER、this_class #46、super_class #2 → java/lang/Object、interfaces_count 0、fields_count 0、methods_count 3。',
      why: 'major 61 就是 JDK 17 的 class 版本；access 里的 32 是 ACC_SUPER（javac 从 JDK 1.7 起一律写上，它改变 invokespecial 的查找语义），而"静态嵌套类"的 ACC_STATIC 根本不在 class 的 access_flags 里 —— 它属于 InnerClasses 属性，129 帧那格再对账。',
      next: '方法表之前先把常量池读完：81 项、最大编号 #83。',
      cite: 'javap -v -p Shapes.class（sources.js 的 classFile：bytes=1382 magic=0xCAFEBABE major=61 access=33 thisClass=46 superClass=2）；JVMS §4.1',
      mt: { loadedCount: 931, currentClass: 'Shapes', classes: [cls('Shapes', 83, 'ACC_PUBLIC ACC_SUPER', [], HEAD_SHAPES)] }
    }),
    // ── 113 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 1, 'public class Shapes'),
      pc: { thread: 'main', klass: 'Shapes', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_constant_pool' },
      what: '`Shapes` 的常量池：表里 81 项、最大编号 #83 —— #36 与 #43 是空号，因为 #35（2.0d）和 #42（3.0d）是 Double，各占两格。',
      why: 'category 2 常量（long/double）吃掉两个索引，所以 constant_pool_count ≠ 项数。这个空号在下一步的 `ldc2_w #35` 上还会再见一次：一条指令、两个栈格。',
      next: '读字段表（0 项）与方法表：print 与 main 都在里面。',
      cite: 'sources.js 的 JVM_SOURCES["Shapes.java"].cp（#35 Double 2.0d、#36 不存在、#42 Double 3.0d）；JVMS §4.4、§2.11.1',
      mt: { classes: [{ name: 'Shapes', cp: [
        cp(2, 'Class', 'java/lang/Object')[0],
        cp(7, 'Fieldref', 'java/lang/System.out:Ljava/io/PrintStream;')[0],
        cp(13, 'Methodref', 'Shapes$Shape.describe:()Ljava/lang/String;')[0],
        cp(14, 'Class', 'Shapes$Shape')[0],
        cp(19, 'Methodref', 'Shapes$Shape.area:()D')[0],
        cp(23, 'InvokeDynamic', '#0:makeConcatWithConstants:(Ljava/lang/String;D)Ljava/lang/String;')[0],
        cp(33, 'Class', 'Shapes$Circle')[0],
        cp(35, 'Double', '2.0d')[0],
        cp(37, 'Methodref', 'Shapes$Circle."<init>":(D)V')[0],
        cp(45, 'Methodref', 'Shapes.print:(LShapes$Shape;)V')[0],
        cp(46, 'Class', 'Shapes')[0],
        cp(58, 'Class', '[LShapes$Shape;')[0]] }] }
    }),
    // ── 114 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 23, 'static void print', 'print'),
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_method' },
      what: '方法表第 2 条 `print(LShapes$Shape;)V`：access_flags = ACC_STATIC（没有 ACC_FINAL），code_length 20、max_stack 4、max_locals 1，8 条指令。',
      why: '静态方法不进 vtable —— 调用点用 invokestatic，编译期就把方法定死了。它同时也是这一场景里唯一"接收 Shape、内部再虚分派"的入口，两个 invokevirtual 都写在它的方法体里。',
      next: '方法表第 3 条 main：36 条指令、max_stack 7、max_locals 6。',
      cite: 'sources.js methods["print:(LShapes$Shape;)V"] = flags ACC_STATIC / codeLength 20 / maxStack 4 / maxLocals 1 / instrs 8；JVMS §4.6',
      mt: { classes: [{ name: 'Shapes', methods: [
        { name: 'print', desc: '(LShapes$Shape;)V', flags: 'ACC_STATIC', codeLen: 20, maxStack: 4, maxLocals: 1 }] }] }
    }),
    // ── 115 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 26, 'Shape[] arr', 'main'),
      pc: { thread: 'main', klass: 'Shapes', method: 'main', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code' },
      what: '`main([Ljava/lang/String;)V`：code_length 63、max_stack 7、max_locals 6、36 条指令；LineNumberTable 只有三条锚：26→0、27→31、28→62；跳转目标 42→62、59→39。',
      why: 'max_stack 7 不是凑出来的：`new Circle(2.0)` 那一瞬间栈上是 数组、数组、下标、引用、引用、再加一个占两格的 double。max_locals 6 则是 for 循环的脚手架把 slot1..4 全占了 —— 这些数字是 s2-run 逐条复算操作数栈的天花板。',
      next: '外层类读完，开始读第一个成员类 Shapes$Shape。',
      cite: 'sources.js methods["main:([Ljava/lang/String;)V"]（lineNumberTable / jumpTargets 42:[62] 59:[39]）；JVMS §4.7.3 Code、§4.7.4 LineNumberTable',
      mt: { classes: [{ name: 'Shapes', methods: [
        { name: '<init>', desc: '()V', flags: 'ACC_PUBLIC', codeLen: 5, maxStack: 1, maxLocals: 1 },
        { name: 'main', desc: '([Ljava/lang/String;)V', flags: 'ACC_PUBLIC ACC_STATIC', codeLen: 63, maxStack: 7, maxLocals: 6,
          slots: 6 }] }] }
    }),
    // ── 116 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Shape', 4, 'static abstract class Shape', '<init>'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_class_file' },
      what: '`Shapes$Shape`：857 字节、access 1056 = ACC_ABSTRACT|ACC_SUPER、this_class #8、super_class #2 → java/lang/Object、interfaces_count 1（#17 → Class `Shapes$Resolvable`）、fields_count 0、methods_count 3。',
      why: '一个类"实现某接口"这件事只写在它自己的 class 里，子类的 interfaces_count 是 0：Circle 不直接声明 Resolvable，它是从 Shape 继承来的。接口方法因此要沿继承链找一遍 —— itable 的复杂度就来自这里。',
      next: '方法表第一条 area()D：flags 里有 ACC_ABSTRACT，属性表里没有 Code。',
      cite: 'sources.js classFile（bytes 857 / access 1056 / thisClass 8 / superClass 2 / interfacesCount 1）+ cp #17 Class Shapes$Resolvable；JVMS §4.1、§4.6 access_flags',
      mt: { loadedCount: 932, currentClass: 'Shapes$Shape', classes: [cls('Shapes$Shape', 45, 'ACC_ABSTRACT ACC_SUPER', [], HEAD_SHAPE)] }
    }),
    // ── 117 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Shape', 5, 'abstract double area', 'area'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'area', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_methods' },
      what: '★ 本阶段最重要的一格：`area()D` 的 access_flags = ACC_ABSTRACT，attribute_count 里没有 Code —— 没有 code_length、没有 max_stack、没有指令字节，方法表里连一个字节码都没有。',
      why: 'JVMS §4.7.3：Code 属性对 abstract 与 native 方法强制缺席，对其余方法强制存在。所以"调用点不知道该跳去哪"不是修辞，是字节码层的物理事实 —— 解释器在这里没有任何可执行的字节，只能靠被调对象的 klass 去查表，这就是 vtable 存在的全部理由。',
      next: '同一个类的 describe() 是有 Code 的：10 字节、4 条指令。',
      cite: 'sources.js methods["area:()D"] = flags ACC_ABSTRACT / abstract=true / codeLength null / instrs 0；JVMS §4.6、§4.7.3（abstract 方法必须无 Code）',
      mt: { classes: [{ name: 'Shapes$Shape', methods: [
        { name: 'area', desc: '()D', flags: 'ACC_ABSTRACT', codeLen: null, abstract: true, vtableIndex: null }] }] }
    }),
    // ── 118 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Shape', 6, 'String describe()', 'describe'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'describe', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code' },
      what: '`describe()Ljava/lang/String;`：flags 空（包私有、非 static、非 final → 可被覆写、要进 vtable），code_length 10、max_stack 1、4 条指令：`0 aload_0 / 1 invokevirtual #7 / 4 invokedynamic #13, 0 / 9 areturn`。',
      why: '注意第 1 条：`invokevirtual #7`，#7 是 Methodref `Shapes$Shape.tag:()Ljava/lang/String;` —— javac 为"调用自己继承来的接口方法"发的是 invokevirtual，不是 invokeinterface。这一条把 describe 送进 vtable 而不是 itable，下一阶段第 148 帧与运行期的 173 帧都围着它转。',
      next: 'Shape 的方法表第三条：<init>()V。',
      cite: 'sources.js methods["describe:()Ljava/lang/String;"] 的 instrs + Shapes$Shape.cp 的 #7 Methodref / #13 InvokeDynamic；JVMS §6.5 invokevirtual',
      mt: { classes: [{ name: 'Shapes$Shape', methods: [
        { name: 'describe', desc: '()Ljava/lang/String;', flags: '', codeLen: 10, maxStack: 1, maxLocals: 1 }],
        cp: [cp(7, 'Methodref', 'Shapes$Shape.tag:()Ljava/lang/String;')[0],
             cp(13, 'InvokeDynamic', '#0:makeConcatWithConstants:(Ljava/lang/String;)Ljava/lang/String;')[0],
             cp(36, 'String', 'shape:\\u0001')[0]] }] }
    }),
    // ── 119 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Shape', 4, 'static abstract class Shape', '<init>'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: '<init>', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_methods' },
      what: '第三条 `<init>()V`：flags 空（包私有构造器）、code_length 5、3 条指令（aload_0 / invokespecial #1 Object.<init> / return）。抽象类照样有构造器。',
      why: 'abstract 只禁止"直接 new 这个类"，不禁止被子类用 invokespecial 调它的构造器 —— Circle 的 <init> 第一条就是它。methods_count 3 到这一格读满：area / describe / <init>，字段表 0 项。',
      next: '接口 Shapes$Resolvable：只有 216 字节。',
      cite: 'sources.js methods["<init>:()V"]（flags 空 / codeLength 5）+ classFile.methodsCount=3 fieldsCount=0；JVMS §2.9.1（实例初始化方法）、§6.5 invokespecial',
      mt: { classes: [{ name: 'Shapes$Shape', methods: [
        { name: '<init>', desc: '()V', flags: '', codeLen: 5, maxStack: 1, maxLocals: 1 }] }] }
    }),
    // ── 120 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Resolvable', 2, 'interface Resolvable', 'tag'),
      pc: { thread: 'main', klass: 'Shapes$Resolvable', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_class_file' },
      what: '`Shapes$Resolvable`：216 字节、access 1536 = ACC_INTERFACE|ACC_ABSTRACT、this_class #1、super_class #3 → java/lang/Object、interfaces_count 0、fields_count 0、methods_count 1。',
      why: '两个容易读错的点：① 接口的 super_class 依然指向 Object（但它不继承 Object 的方法实现，HotSpot 用 AccessFlags::flags_for_interface 把这段忽略掉）；② access 里没有 ACC_PUBLIC —— 源码里它写的是不带修饰符的 `interface Resolvable`，包私有接口在 class 文件里就是 1536，而不是常见的 1537。',
      next: '它唯一的方法 tag()：public abstract，也没有 Code。',
      cite: 'sources.js classFile（bytes 216 / access 1536 / thisClass 1 / superClass 3）；JVMS §4.1、§4.5 类访问标志',
      mt: { loadedCount: 933, currentClass: 'Shapes$Resolvable', classes: [cls('Shapes$Resolvable', 13, 'ACC_INTERFACE ACC_ABSTRACT', [], HEAD_IFACE)] }
    }),
    // ── 121 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Resolvable', 2, 'interface Resolvable', 'tag'),
      pc: { thread: 'main', klass: 'Shapes$Resolvable', method: 'tag', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_methods' },
      what: '`tag()Ljava/lang/String;`：flags = ACC_PUBLIC|ACC_ABSTRACT，无 Code 属性。整个接口的常量池只有 13 项 —— 没有 Methodref、没有 Fieldref，只有 10 个 Utf8 加 **3 个 Class**（#1 自己、#3 java/lang/Object、#10 Shapes）。',
      why: 'JVMS §4.6：接口里声明的方法必须 ACC_ABSTRACT（JDK 8 之后才允许 default，JDK 17 的 javac 对普通方法照样补 public）。接口自身没有可执行代码，所以它自己那张表里没有 invoke* 要引用的项 —— 13 项里连一个 Methodref 都没有（那 3 个 Class 项是 this/super/NestHost 三个"我是谁、我爹是谁、我住在哪个 nest"的头部项，不是调用点），这正是"纯抽象"的物理证据。',
      next: 'Concrete 的一侧：Shapes$Circle 的头部。',
      cite: 'sources.js methods["tag:()Ljava/lang/String;"] = flags "ACC_PUBLIC, ACC_ABSTRACT" / abstract true / codeLength null；cp 全表 13 项实测分类 = 10 Utf8 + 3 Class（#1 Class Shapes$Resolvable / #3 Class java/lang/Object / #10 Class Shapes，见 tools/.javap-raw/Shapes-Resolvable.java.javap.txt）；JVMS §4.6、§2.9',
      mt: { classes: [{ name: 'Shapes$Resolvable', methods: [
        { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC ACC_ABSTRACT', codeLen: null, abstract: true }] }] }
    }),
    // ── 122 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Circle', 9, 'static class Circle'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_class_file' },
      what: '`Shapes$Circle`：470 字节、access 32（只有 ACC_SUPER）、this_class #8、super_class #2 → **Shapes$Shape**、interfaces_count 0、fields_count 1、methods_count 3。',
      why: '这一格是"多态"在 class 头里的全部信息：super 不再是 Object 而是 Shape，interfaces 为空（Resolvable 是从父类继承来的）。继承深度到此为 2，但 invokevirtual 的分派代价与深度无关 —— 槽位号在链接期就算完了。',
      next: '那 1 个字段：r:D。',
      cite: 'sources.js classFile（bytes 470 / access 32 / thisClass 8 / superClass 2 / fieldsCount 1 / methodsCount 3）；JVMS §4.1',
      mt: { loadedCount: 934, currentClass: 'Shapes$Circle', classes: [cls('Shapes$Circle', 31, 'ACC_SUPER', [], HEAD_CIRCLE)] }
    }),
    // ── 123 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Circle', 10, 'double r'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_fields' },
      what: '字段表 1 项：`r`，descriptor_index #12 = "D"，flags 空（包私有）。class 文件里到此为止没有偏移量 —— `r` 在对象里第几字节，class 文件根本没写。',
      why: 'field_info 只有 name / descriptor / flags / attributes 四样，实例布局是 HotSpot 在链接期自己排的（design §七 明说这一层只能推演）。父类 Shape 的 fields_count 是 0，所以 r 前面只有 Object 那 12 字节的头 —— 下一阶段的第一个帧就把它排出来。',
      next: 'Circle 的三个方法：<init>(D)V / area()D / tag()String。',
      cite: 'sources.js fields = [{name:"r",sig:"D",flags:""}] + cp #7 Fieldref Shapes$Circle.r:D / #12 Utf8 "D"；JVMS §4.5',
      mt: { classes: [{ name: 'Shapes$Circle', fields: [{ name: 'r', sig: 'D', flags: '' }],
        cp: [cp(7, 'Fieldref', 'Shapes$Circle.r:D')[0], cp(8, 'Class', 'Shapes$Circle')[0], cp(13, 'Double', '3.14159d')[0]] }] }
    }),
    // ── 124 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Circle', 11, 'Circle(double r)', '<init>'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: '<init>', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code' },
      what: '`<init>(D)V`：flags 空、code_length 10、max_stack 3、max_locals 3，6 条指令：`0 aload_0 / 1 invokespecial #1 / 4 aload_0 / 5 dload_1 / 6 putfield #7 / 9 return`。',
      why: 'max_locals 是 3 而不是 2：this 占 slot0，参数 r 是 double 占 slot1+slot2。构造器的第一个动作永远是 invokespecial 父类 <init> —— #1 是 Methodref `Shapes$Shape."<init>":()V`，专到不虚分派。',
      next: 'area()D：Shape 那一格抽象方法在这里被实现。',
      cite: 'sources.js methods["<init>:(D)V"] + locals（slot0 this / slot1 r:D）+ cp #1 Methodref Shapes$Shape."<init>":()V；JVMS §4.6、§2.6.1',
      mt: { classes: [{ name: 'Shapes$Circle', methods: [
        { name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 }] }] }
    }),
    // ── 125 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Circle', 12, 'double area()', 'area'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'area', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code' },
      what: '`area()D`：flags 空 —— 没有 ACC_ABSTRACT、没有 ACC_FINAL，code_length 14、max_stack 4、8 条指令，第一条是 `0: ldc2_w #13 // double 3.14159d`（3 字节，所以下一条在 bci 3）。',
      why: '同名字节码、同签名，Shape 那份带 ACC_ABSTRACT 且无 Code，Circle 这份带 Code 且 flags 干净 —— "覆写"在 class 文件层就是这两张方法表项的对照。code_length 14 与 max_stack 4 也和抽象那份的"没有"形成反差。',
      next: 'tag()：实现接口方法必须把 public 写回来。',
      cite: 'sources.js methods["area:()D"]（flags "" / codeLength 14 / maxStack 4 / instrs 8，bci 0 是 ldc2_w）+ cp #13 Double 3.14159d；JVMS §4.7.3、§2.11.1',
      mt: { classes: [{ name: 'Shapes$Circle', methods: [
        { name: 'area', desc: '()D', flags: '', codeLen: 14, maxStack: 4, maxLocals: 1 }] }] }
    }),
    // ── 126 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Circle', 13, 'public String tag', 'tag'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'tag', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code' },
      what: '`tag()Ljava/lang/String;`：flags = ACC_PUBLIC（源码里显式写了 public），code_length 3、只有两条：`0: ldc #15 // String circle` / `2: areturn`。',
      why: '接口方法一旦落到实现类上就必须是 public（JVMS §2.9 的强制）；同一个方法的符号引用在 Shape 里是 Methodref、在 Resolvable 里是 InterfaceMethodref 的候选 —— 助记符选 invokevirtual 还是 invokeinterface，看的是调用点的静态类型，下一阶段第 148 帧实测对账。',
      next: '最后一个类 Shapes$Square：与 Circle 同构，460 字节。',
      cite: 'sources.js methods["tag:()Ljava/lang/String;"]（flags ACC_PUBLIC / codeLength 3）+ cp #15 String "circle"；JVMS §2.9、§4.6',
      mt: { classes: [{ name: 'Shapes$Circle', methods: [
        { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC', codeLen: 3, maxStack: 1, maxLocals: 1 }],
        cp: [cp(15, 'String', 'circle')[0]] }] }
    }),
    // ── 127 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Square', 16, 'static class Square'),
      pc: { thread: 'main', klass: 'Shapes$Square', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::run' },
      what: '`Shapes$Square`：460 字节、access 32、this_class #8、super_class #2 → Shapes$Shape、fields 1（`side:D` → Fieldref #7）、methods 3（<init>(D)V / area()D / tag()String）。',
      why: '比 Circle 小 10 字节、方法表指令少 2 条：`area()` 里没有常量乘数，`0: aload_0 / 1: getfield #7 / 4: aload_0 / 5: getfield #7 / 8: dmul / 9: dreturn`，code_length 10 而不是 14。两个类的方法表结构完全对称，是实现内容不同 —— 这正是后面"同一条字节码、两个 Method*"的前提。',
      next: '五个类都读完头部与方法表，回头对账 NestHost / InnerClasses。',
      cite: 'sources.js classFile（460 / access 32 / fieldsCount 1 / methodsCount 3）+ methods 表（area codeLength 10、instrs 6）；JVMS §4.1、§4.6',
      mt: { loadedCount: 935, currentClass: 'Shapes$Square', classes: [cls('Shapes$Square', 29, 'ACC_SUPER', [
        { name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 },
        { name: 'area', desc: '()D', flags: '', codeLen: 10, maxStack: 4, maxLocals: 1 },
        { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC', codeLen: 3, maxStack: 1, maxLocals: 1 }],
        { fields: [{ name: 'side', sig: 'D', flags: '' }] }, HEAD_SQUARE)] }
    }),
    // ── 128 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Square', 20, 'public String tag'),
      pc: { thread: 'main', klass: 'Shapes$Square', method: 'tag', bci: null, kind: 'vm', sym: 'ClassFileParser::parse_code' },
      what: 'Square 的常量池 29 项、无空号（它没有 long/double 常量）；`tag()` 压的是 `#13 // String square`，而 Circle 压在 #15 —— 同一个方法名、同一个签名，字面量所在的下标两边不一样。',
      why: '常量池是"每个 class 各一份"的，编号互不可比：invokevirtual 的分派靠 (klass, name, descriptor)，跟 CP 下标无关。这一格是"同一个 CP 项 vs 两个不同 Method*"那帧的对照底料。',
      next: '五个类的 class 级属性：NestHost / NestMembers / InnerClasses。',
      cite: 'sources.js Shapes$Circle.cp（#13 Double、#15 String circle）与 Shapes$Square.cp（#13 String square，无 Double 项、共 29 项）；JVMS §5.1、§2.8',
      mt: { classes: [{ name: 'Shapes$Square', cp: [cp(7, 'Fieldref', 'Shapes$Square.side:D')[0], cp(13, 'String', 'square')[0]] }] }
    }),
    // ── 129 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 1, 'public class Shapes'),
      pc: { thread: 'main', klass: 'Shapes', method: null, bci: null, kind: 'vm', sym: 'ClassFileParser::parse_attributes' },
      what: '类级属性：`Shapes` 有 NestMembers（#63 → Shapes$Resolvable 等四个成员）、InnerClasses（#75 Shape / #76 Circle / #77 Square / #78 Resolvable）；四个成员类各自有 NestHost #27 → Shapes。',
      why: '"嵌套类"在 class 文件层面就是名字带 $ 的普通类：Circle 的 access 里没有 ACC_STATIC，它靠 InnerClasses 属性里的 inner_class_access_flags 表达"static 嵌套"。JDK 11 引入 NestBased 之后，私有成员访问不再靠合成类，而是靠 NestHost/NestMembers 划定 class 级边界。',
      next: '五个类都进了系统字典，开始读它们的方法计数与字节数合计。',
      cite: 'sources.js Shapes.cp 的 #62 Utf8 NestMembers / #63 Class Shapes$Resolvable / #74 Utf8 InnerClasses；Circle.cp 的 #26 Utf8 NestHost / #27 Class Shapes；JVMS §4.7.23、§4.7.6',
      mt: { classes: [{ name: 'Shapes', cp: [cp(63, 'Class', 'Shapes$Resolvable')[0]] },
                     { name: 'Shapes$Circle', cp: [cp(27, 'Class', 'Shapes')[0]] }] }
    }),
    // ── 130 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 1, 'public class Shapes'),
      pc: { thread: 'main', klass: 'Shapes', method: null, bci: null, kind: 'vm', sym: 'SystemDictionary::define_instance_class' },
      what: '五个类的账收口：字节 1382 + 857 + 470 + 460 + 216 = 3385；指令数 47 / 7 / 16 / 14 / 0（接口方法无 Code）；抽象方法 2 个（Shape.area、Resolvable.tag），构造器 4 个，字段 2 个（都是 double）。',
      why: '这四个数字是 `javap -c -p` 直接可数的，不是估的：Shapes 的 47 条 = <init> 3 + print 8 + main 36；Shape 的 7 条 = <init> 3 + describe 4 + area 0；Resolvable 的 0 条 —— 抽象方法一条都没有。',
      next: '装载完了，校验器要问一句：非抽象的 Circle 真的把 area 和 tag 都实现了吗？',
      cite: 'javap -c -p 实测指令数（design §四 / §七 表）；sources.js 各方法 instrs.length 合计；JVMS §4.1、§4.6',
      mt: { currentClass: 'Shapes', loadedCount: 935, classes: [] }
    }),
    // ── 131 ────────────────────────────────────────────────────────────────
    f('shapes', 's2-load', {
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: '五个 InstanceKlass 落进 Class Space' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::initialize' },
      currentThread: 'main',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::initialize' },
        frames: [] }] },
      heap: { used: 2097152 },
      mt: { loadedCount: 935, metaspaceUsedKb: 767, classSpaceUsedKb: 66, currentClass: 'Shapes$Circle' },
      maps: { highlight: 'class (anon)' },
      what: '阶段收尾：五个 InstanceKlass 落进 Class Space，类数量 930 → 935（930 是 facts 的实测基线，那 +5 才是按加载步推的）；校验（结构 + 语义）通过 —— Circle / Square 都是非抽象类，却各自把 area() 和 tag() 实现了，否则这里就是 VerifyError。',
      why: '语义校验里就有多态的第一道闸：JVMS §4.10.1 要求非抽象类必须实现父类与接口的全部抽象方法（缺一个 → "Class Shapes$Circle must be declared abstract"）。元空间 +7K、Class Space +2K 是按 3385 字节 class 与 InstanceKlass 头推演的用量，不是实测。',
      next: '阶段 s2-layout：链接期把字段偏移排出来，再给 area/describe/tag 排 vtable 槽位。',
      cite: 'JVMS §5.3.5 验证、§4.10.1 语义约束；facts.nmt.Class = reserved 1048696KB / committed 248KB / classes=930（Linux 实测口径，同一次 Hold 运行；+5 与 metespace 增量是推演，Shapes 那次没有单独取 NMT 样本）',
      evidence: { cmd: 'javap -v -p Shapes$Circle.class（快照 tools/.javap-raw/Shapes-Circle.java.javap.txt:8–11）', out: [
        '  flags: (0x0020) ACC_SUPER',
        '  this_class: #8                          // Shapes$Circle',
        '  super_class: #2                         // Shapes$Shape',
        '  interfaces: 0, fields: 1, methods: 3, attributes: 3' ] }
    })
  );
})();
