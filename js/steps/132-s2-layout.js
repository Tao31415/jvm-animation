// 阶段 s2-layout（20 帧 / 步 132–151）：链接期的实例字段重排（宽字段优先、8 字节对齐、父类字段在前）、
// vtable 槽位（Object 的可覆写槽 → Shape.area 拿槽 N → Circle.area 复用同一槽）、itable（接口偏移）、
// describe() 的 invokespecial / invokevirtual 对照。
// ⚠ 槽位号与字段偏移都是 InstanceKlass 布局算法推演出来的，class 文件里没有这两样（design §七），一律 inferred；
//   唯一的 verified 是对象尺寸 24B（facts.objSizes 实测）。

(function () {
  'use strict';
  var JVM = window.JVM;
  var S = JVM.STEPS;
  var R0 = JVM.READY;
  var R = { threads: R0.threads, classes: R0.classes, bars: R0.bars,
            objs: JVM.BASE_OBJS, mappings: JVM.SEGS.ready };
  var H = JVM.HEAP;

  function cls(name, flags, methods, extras) {
    var c = { name: name, flags: flags, methods: methods };
    for (var k in (extras || {})) c[k] = extras[k];
    return c;
  }
  // Object 的可覆写槽：0..10 共 11 个非私有实例方法（顺序 = Object.java 声明序，推演）
  function objSlot(i, m) { return { slot: i, self: 'java/lang/Object', m: m }; }
  var OBJ_SLOTS = [objSlot(0, 'getClass()Ljava/lang/Class;'), objSlot(1, 'hashCode()I'), objSlot(2, 'equals(Ljava/lang/Object;)Z'),
    objSlot(3, 'clone()Ljava/lang/Object;'), objSlot(4, 'toString()Ljava/lang/String;'), objSlot(5, 'notify()V'),
    objSlot(6, 'notifyAll()V'), objSlot(7, 'wait(J)V'), objSlot(8, 'wait(JI)V'), objSlot(9, 'wait()V'),
    objSlot(10, 'finalize()V')];
  var SLOT_AREA = 11, SLOT_DESCRIBE = 12, SLOT_TAG = 13;

  var SHAPE = cls('Shapes$Shape', 'ACC_ABSTRACT ACC_SUPER', [
    { name: '<init>', desc: '()V', flags: '', codeLen: 5 },
    { name: 'area', desc: '()D', flags: 'ACC_ABSTRACT', codeLen: null },
    { name: 'describe', desc: '()Ljava/lang/String;', flags: '', codeLen: 10, maxStack: 1, maxLocals: 1 }],
    { cpCount: 45, classBytes: 857, superName: 'java/lang/Object', interfaces: ['Shapes$Resolvable'], fields: [],
      fieldsCount: 0, nextFields: 12,
      vtable: [OBJ_SLOTS[0], OBJ_SLOTS[1], OBJ_SLOTS[2], OBJ_SLOTS[3], OBJ_SLOTS[4],
        { slot: SLOT_AREA, self: 'Shapes$Shape', m: 'area()D', target: 'abstract → AbstractMethodError 入口', abstract: true },
        { slot: SLOT_DESCRIBE, self: 'Shapes$Shape', m: 'describe()Ljava/lang/String;' },
        { slot: SLOT_TAG, self: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'abstract（miranda：接口继承来的抽象方法）', miranda: true }] });
  var CIRCLE = cls('Shapes$Circle', 'ACC_SUPER', [
    { name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 },
    { name: 'area', desc: '()D', flags: '', codeLen: 14, maxStack: 4, maxLocals: 1 },
    { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC', codeLen: 3, maxStack: 1, maxLocals: 1 }],
    { cpCount: 31, classBytes: 470, superName: 'Shapes$Shape', interfaces: [], fields: [{ name: 'r', sig: 'D', flags: '', offset: 16 }],
      fieldsCount: 1, nextFields: 24, size: 24,
      vtable: OBJ_SLOTS.concat([
        { slot: SLOT_AREA, self: 'Shapes$Shape', m: 'area()D', target: 'Shapes$Circle.area()D', vtableIndex: SLOT_AREA },
        { slot: SLOT_DESCRIBE, self: 'Shapes$Shape', m: 'describe()Ljava/lang/String;', target: 'Shapes$Shape.describe()（未覆写）' },
        { slot: SLOT_TAG, self: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'Shapes$Circle.tag()Ljava/lang/String;', vtableIndex: SLOT_TAG }]),
      itable: [{ offset: 0, iface: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'Shapes$Circle.tag()Ljava/lang/String;' }] });
  var SQUARE = cls('Shapes$Square', 'ACC_SUPER', [
    { name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 },
    { name: 'area', desc: '()D', flags: '', codeLen: 10, maxStack: 4, maxLocals: 1 },
    { name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC', codeLen: 3, maxStack: 1, maxLocals: 1 }],
    { cpCount: 29, classBytes: 460, superName: 'Shapes$Shape', interfaces: [], fields: [{ name: 'side', sig: 'D', flags: '', offset: 16 }],
      fieldsCount: 1, nextFields: 24, size: 24,
      vtable: OBJ_SLOTS.concat([
        { slot: SLOT_AREA, self: 'Shapes$Shape', m: 'area()D', target: 'Shapes$Square.area()D', vtableIndex: SLOT_AREA },
        { slot: SLOT_DESCRIBE, self: 'Shapes$Shape', m: 'describe()Ljava/lang/String;', target: 'Shapes$Shape.describe()（未覆写）' },
        { slot: SLOT_TAG, self: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'Shapes$Square.tag()Ljava/lang/String;', vtableIndex: SLOT_TAG }]),
      itable: [{ offset: 0, iface: 'Shapes$Resolvable', m: 'tag()Ljava/lang/String;', target: 'Shapes$Square.tag()Ljava/lang/String;' }] });
  var FIVE = R.classes.concat([cls('Shapes', 'ACC_PUBLIC ACC_SUPER', [], { cpCount: 83, classBytes: 1382 }), SHAPE, CIRCLE, SQUARE,
    cls('Shapes$Resolvable', 'ACC_INTERFACE ACC_ABSTRACT', [{ name: 'tag', desc: '()Ljava/lang/String;', flags: 'ACC_PUBLIC ACC_ABSTRACT', codeLen: null }],
      { cpCount: 13, classBytes: 216, isInterface: true })]);

  function f(opt) { opt.scene = 'shapes'; opt.phase = 's2-layout'; return opt; }
  function J(cls_, line, expect, method) { var o = { kind: 'java', cls: cls_, line: line, expect: expect }; if (method) o.method = method; return o; }
  function CPP(note, sym) { return { kind: 'cpp', cls: 'instanceKlass.cpp', note: note, sym: sym }; }

  S.push(
    // ── 132 ────────────────────────────────────────────────────────────────
    f({
      anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'cpp', cls: 'instanceKlass.cpp', note: 'InstanceKlass::compute_offsets' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'LinkService::compute_class_size' },
      currentThread: 'main', threads: { upsert: R.threads },
      heap: { base: H.base, size: H.size, regionSize: H.regionSize, gen: 'young',
              tlab: { top: H.base + 0x2000, end: H.base + 0x100000 }, used: 2097152, gcCount: 0, upsert: R.objs },
      mt: { loadedCount: 935, metaspaceUsedKb: 767, classSpaceUsedKb: 66, currentClass: 'Shapes$Shape', classes: FIVE },
      maps: { base: JVM.MAPS_BASE, upsert: R.mappings },
      phys: { upsert: R.bars.slice(2, 10) },
      term: { lines: [''] },
      what: '五个类都进了系统字典，链接阶段开始算两件 class 文件里没有的东西：实例字段偏移，和 vtable / itable 的槽位号。',
      why: '布局发生在任何字节码执行之前 —— 本阶段每一帧画的都是"还没跑就已经定下来"的事实。锚点把 s2-load 解析好的五个类（含方法表、CP 项数、字节数）全量带过来，跳回本阶段首帧才看得见两张表。',
      next: '先排字段：HotSpot 不按声明序，按宽度和类别重排。',
      cite: 'JVMS §5.4 链接、§5.3.3 准备；HotSpot instanceKlass.cpp 的 compute_offsets / compute_vtable_size；design §七「槽位号是推演」'
    }),
    // ── 133 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: CPP('LinkService::compute_class_size', 'instanceKlass::compute_class_offsets'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_offsets' },
      what: 'field_info 里只有 name_index / descriptor_index / access_flags / attributes —— 没有任何"这个字段在对象第几字节"的字段。偏移是 JVM 在链接期自己算的。',
      why: '这是本项目最容易画错的一格：把 `r` 写成"偏移 12"看起来更像 class 文件的样子，但 JVMS §4.5 压根没给偏移，各 JVM 想怎么排就怎么排。所以本阶段的偏移全部标 inferred，并给出推演依据：HotSpot 的重排规则 + 8 字节对齐 + 实测总大小 24B 反推。',
      next: '重排规则的第一条：宽字段优先。',
      cite: 'JVMS §4.5 field_info；design §五 s2-layout 行「字段重排（oops 优先、double 8 字节对齐、父类字段在前）」'
    }),
    // ── 134 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Circle', 10, 'double r'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_offsets' },
      what: 'HotSpot 的分桶顺序：先 long/double（8 字节，对齐要求最大）→ int/float → short/char → byte/boolean → 引用（压缩 oop 4B）→ 数组。桶内的次序本帧不主张：仓库里唯一能对照的多样本是 String 的 jol（hash@12 → coder@16 → gap@18 → value@20），它只支持"按宽度分桶 + 8 字节对齐"，撑不起"桶内一定逆序"这种更细的规则。',
      why: '设计文档 §五 写的"oops 优先"是 HotSpot 的旧口径（-XX:CompactObjectHeaders 之前的另一套分派）；JDK 9 起 instanceKlass.cpp 里的 k_oop_first 分派已不是默认，默认走宽字段优先。两种排法在本程序里结果一样 —— 只有一个 double、没有引用字段，所以空隙都落在同一处。',
      next: '父类先排：Shape 的 fields_count 是 0。',
      cite: 'instanceKlass.cpp 的 FieldLayout/field_iterate 与 k_longFirst 一类分派（本帧为推演，桶内次序无仓库内实测支撑）；design §五 s2-layout；分桶形状参照 facts._provenance.objSizes.out 的 java/lang/String 段',
      mt: { currentClass: 'Shapes$Circle', classes: [{ name: 'Shapes$Circle', fields: [{ name: 'r', sig: 'D', flags: '', offset: '待定（宽字段优先）' }] }] }
    }),
    // ── 135 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Shape', 4, 'static abstract class Shape'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_offsets（父类先）' },
      what: '父类字段永远在前：`java/lang/Object` 的 fields_count 0、`Shapes$Shape` 的 fields_count 也是 0 —— 所以 Circle 的继承部分只有 12 字节的头（markWord 8B + compressed klass 4B）。',
      why: '这就是"父类字段在前"在本程序里的全部作用：没有父类字段要继承，`r` 直接顶着 12 字节头往上排。如果 Shape 有一个 int 字段，r 就会被挤到 int 之后再对齐 —— 继承链越深，子类布局只能追加、不能插到父类字段中间（否则父类方法的 getfield 偏移就得重写）。',
      next: '开始排 Circle：头 12B + 对齐空隙 + double。',
      cite: 'sources.js classFile：Shapes$Shape.fieldsCount=0、java.lang.Object.fieldsCount=0；JVMS §2.7（对象的表示：字段与布局）',
      mt: { currentClass: 'Shapes$Shape', classes: [{ name: 'Shapes$Shape', fields: [], nextFields: 12 }] }
    }),
    // ── 136 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Circle', 10, 'double r'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_offsets' },
      what: 'Circle 的落位结果：0–7 markWord（8B）、8–11 compressed klass（4B）、12–15 对齐空隙（4B）、16–23 `r`（8B）→ next_fields = 24。',
      why: '推演链条：UseCompressedClassPointers=true（facts.flags 实测）⇒ klass 只占 4B ⇒ 头 12B；ObjectAlignmentInBytes=8（同实测）且 double 要求自身大小对齐 ⇒ 起始偏移必须 %8==0 ⇒ 12 不合法，往后挪到 16。那 4 字节空隙就是 padding，它是"能塞进一个 int"的碎片。',
      next: '把 padding 单独看一眼：它是重排的代价。',
      cite: 'facts.flags.UseCompressedClassPointers=true / ObjectAlignmentInBytes=8；JVMS §2.7；偏移为推演（design §七）',
      mt: { classes: [CIRCLE] }
    }),
    // ── 137 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Circle', 10, 'double r'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_offsets' },
      what: 'padding 单独一格：如果按声明序硬排，`r` 落在偏移 12，那条 `getfield #7` 就要走非对齐访问；HotSpot 宁可空 4 字节换 8 字节对齐。',
      why: '非对齐 double 在 x86-64 上不会崩，但会跨 cache line、且 GC/压缩指针的位段假设会破。代价写在总大小上：12 + 8 = 20 → 按 8 对齐到 24，padding 与对齐取整是同一件事的两半。',
      next: '总大小要和实测值对账：24 字节。',
      cite: 'JVMS §2.7；facts.flags.ObjectAlignmentInBytes=8；对齐收益属实现层解释（推演）',
      mt: { classes: [{ name: 'Shapes$Circle', fields: [{ name: 'r', sig: 'D', flags: '', offset: 16 }], padding: [{ off: 12, sz: 4, name: 'alignment gap' }] }] }
    }),
    // ── 138 ────────────────────────────────────────────────────────────────
    f({
      tag: 'verified', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Circle', 10, 'double r'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::next_fields()' },
      what: '总大小与实测对账：facts.objSizes["Shapes$Circle"] = 24、["Shapes$Square"] = 24、["java/lang/Object"] = 16、["java/lang/String"] = 24。推演出的 24B 命中实测。',
      why: '这是本阶段唯一一帧 verified，而 verified 的只有"24 字节"这一个数：它出自 jol 探针的 Instance size（tools/extract-facts.mjs 逐段解析成 facts.objSizes，并对 Shapes$Circle===24 下了硬断言）。规则 = 头 12 + gap 4 + double 8 = 24，且 24 % 8 == 0，不需要再补尾部填充。⚠ Circle 自己的逐字段打印行在 facts 的采集串里被 "[truncated 4028 chars]" 截掉了，所以偏移 16 仍是 136 帧那套推演、不是 jol 原文；下面贴的是同一份 jol 里没被截断的两个真实样本段。',
      next: 'Square 同构：字段名不同，偏移一模一样。',
      cite: 'facts.objSizes（jol ClassLayout.parseInstance 口径）+ facts._provenance.objSizes.out 的 java/lang/Object 与 java/lang/String 两段原文（Circle 段被截断，见该串尾部标记）；JVMS §2.7',
      mt: { classes: [{ name: 'Shapes$Circle', size: 24, fields: [{ name: 'r', sig: 'D', flags: '', offset: 16 }] }] },
      evidence: { cmd: 'jol-core 0.17：java -cp jol-core.jar:classes:jolcls --add-opens java.base/java.lang=ALL-UNNAMED JolProbe（命令原文见 facts._provenance.objSizes.cmd；探针第 8 节 show("Shapes$Circle", inst("Shapes$Circle", double.class, 2.0))）', out: [
        'facts.objSizes = { "Shapes$Circle": 24, "Shapes$Square": 24, "java/lang/Object": 16, "java/lang/String": 24 }',
        '@SEC java/lang/Object —— 未被截断的真格式（列名是 object header: mark / class / object alignment gap）',
        'OFF  SZ   TYPE DESCRIPTION               VALUE',
        '  0   8        (object header: mark)     0x0000000000000001 (non-biasable; age: 0)',
        '  8   4        (object header: class)    0x00000d68',
        ' 12   4        (object alignment gap)',
        'Instance size: 16 bytes',
        '@SEC java/lang/String —— 同样"头 12B 起算"、总 24B 的实测样本',
        ' 12   4       int String.hash               0',
        ' 16   1      byte String.coder              0',
        ' 17   1   boolean String.hashIsZero         false',
        ' 18   2           (alignment/padding gap)',
        ' 20   4    byte[] String.value              [72, 101, 108, 108, 111, 44, 32, 119, 111, 114, 108, 100]',
        'Instance size: 24 bytes',
        '@SEC Shapes$Circle —— 这一段在 facts 里连着 java/lang/Thread 之后被 "[truncated 4028 chars]" 截掉：只有解析出的 24 进了 objSizes，逐字段行没有原文'] }
    }),
    // ── 139 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Square', 17, 'double side'),
      pc: { thread: 'main', klass: 'Shapes$Square', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_offsets' },
      what: 'Square 的落位：markWord 8B + klass 4B + gap 4B + `side`@16 = 24B。字段名是 side、Circle 是 r，但偏移相同、大小相同。',
      why: '两个类的 area() 各自 `getfield #7`（Fieldref 分别指向 r 与 side），解析后是两个不同的字段偏移常量，写在各自的 Method* 里 —— 所以分派根本不需要知道字段叫什么名字，vtable 槽里躺着的 Method* 自带它的字节码。',
      next: '字段排完了，开始排方法表：vtable。',
      cite: 'sources.js Shapes$Square.cp #7 = Fieldref Shapes$Square.side:D、Circle.cp #7 = Fieldref Shapes$Circle.r:D；偏移推演同 137 帧',
      mt: { currentClass: 'Shapes$Square', classes: [{ name: 'Shapes$Square', fields: [{ name: 'side', sig: 'D', flags: '', offset: 16 }], size: 24 }] }
    }),
    // ── 140 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: CPP('instanceKlass::compute_vtable_size', 'vtable'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_vtable_size' },
      what: 'vtable 是什么：每个 InstanceKlass 尾部挂一张 Method* 指针数组。`invokevirtual` 的执行 = 取被调对象的 klass → 读 klass 的 vtable[index] → 跳进去。而字节码里写的那个操作数只是**常量池下标**（`#19` 是 CP 项号，不是槽号）：槽号是链接期解析这个 CP 项时由实现算出来的，解析结果作为直接引用写回 CP 项、并缓存在调用点（HotSpot 放在解析后的 Method* / 内联缓存里），运行期不再回查 class 文件。',
      why: '分派代价因此与继承深度无关：不管父类链多长，都是"一次数组下标 + 一次跳转"。代价换来的是每个类都要在链接期把整张表拷一份、覆写要占用的槽位提前定死。两张表别混成一张：class 文件里有的是 CP 下标，vtable 槽号在 class 文件里根本没有（JVMS §2.8 明说"索引由实现决定"），它只活在这个 JVM 的 Metaspace 里 —— 所以本帧起全部标 inferred。',
      next: '先看这张表的前 11 格：Object 给的。',
      cite: 'JVMS §5.4.6 方法表、§5.4.3.3 方法解析、§6.5 invokevirtual；instanceKlass.cpp:compute_vtable_size（槽位推演）'
    }),
    // ── 141 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: CPP('compute_vtable_size：父类槽位照抄', 'Object vtable[0..10]'),
      pc: { thread: 'main', klass: 'java/lang/Object', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::compute_vtable_size' },
      what: 'Object 的可覆写槽占 vtable[0..10] 共 11 格：getClass、hashCode、equals、clone、toString、notify、notifyAll、wait(J)、wait(JI)、wait()、finalize。private/static 的 registerNatives 与 <init> 都不入表。',
      why: '推演依据两条：① 入表条件 = 实例方法且非 private、非 <init>/<clinit>，顺序 = method_info 声明序；② final 方法照样占槽（getClass/wait×3/notify/notifyAll 都是 final）—— 覆写禁止是编译期与校验期的规则，不是表里没有位置。Object 的方法表只把 <init> 烘进了 sources.js（抽取脚本对库类取白名单），所以这 11 格的顺序是声明序推演，不是 javap 实测。',
      next: 'Shape 在这 11 格后面追加自己的：area、describe、再加一格继承来的 tag。',
      cite: 'java.lang.Object 的 public/protected 实例方法清单（JDK 17）；JVMS §5.4.5 方法的重写、§5.4.6；顺序为推演',
      mt: { currentClass: 'Shapes$Shape', classes: [{ name: 'Shapes$Shape', vtable: OBJ_SLOTS }] }
    }),
    // ── 142 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Shape', 5, 'abstract double area', 'area'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: null, bci: null, kind: 'vm', sym: 'instanceKlass::methods_and_parameters' },
      what: 'Shape 追加三格：area()D → slot 11、describe()String → slot 12、tag()String → slot 13。前两个来自自己的方法表（按 area、describe 的声明序），第三格是 miranda —— 从接口 Resolvable 继承来、自己没实现的那个抽象方法。',
      why: '为什么需要 miranda：describe() 里那条 `invokevirtual Shapes$Shape.tag` 要求 tag 在 Shape 的 vtable 里有一格，可 Shape 的方法表里根本没有 tag（javac 不给继承来的接口方法生成桥）。HotSpot 于是在布局期把"接口声明、本类未实现"的方法补进 vtable 尾部，这就是 miranda 槽。',
      next: '抽象方法也占一格，那一格里放的是什么？',
      cite: 'JVMS §5.4.3.3 方法解析（第 4 步沿父接口找 tag）、§5.4.6；miranda 方法见 HotSpot instanceKlass.hpp 的 vtable_length / miranda 处理（推演）',
      mt: { classes: [SHAPE] }
    }),
    // ── 143 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Shape', 5, 'abstract double area', 'area'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'area', bci: null, kind: 'vm', sym: 'vtable[11] = abstract method entry' },
      what: '★ 槽 11 里放的不是指令：抽象方法在 vtable 里占一格，格子里是一个"抽象方法入口"（跳进去就抛 AbstractMethodError）。Shape 自己 new 不出来，这格通常永远不会被跑。',
      why: '这一格把 s2-load 第 117 帧的"area() 没有 Code 属性"和分派接上了：没有 Code 就不需要方法体地址，但槽位照样要占 —— 否则子类的 area 就没有"同一格"可对。抽象与具象在表里同构，只差格子里那个入口指向什么，这就是多态能在链接期定死槽位的根本原因。',
      next: 'Circle 来覆写槽 11。',
      cite: 'JVMS §5.4.6 方法表的使用；AbstractMethodError 的抛出点（HotSpot 的 runtime_abstract_method_entry，推演）',
      mt: { classes: [{ name: 'Shapes$Shape', vtable: SHAPE.vtable, methods: [{ name: 'area', desc: '()D', flags: 'ACC_ABSTRACT', codeLen: null, vtableIndex: SLOT_AREA }] }] }
    }),
    // ── 144 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Circle', 12, 'double area()', 'area'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'area', bci: null, kind: 'vm', sym: 'vtable[11] = Circle.area 的 Method*' },
      what: 'Circle 覆写：槽 11 的 Method* 从"抽象入口"换成 `Shapes$Circle.area()D` 的真身，槽号一个字没改；describe 未覆写 → 槽 12 仍指向父类的 Method*；tag → 槽 13 指向自己的。',
      why: '关键点：Circle 没有新增槽位。它声明的两个实例方法（area、tag）都命中已有格子，所以 Circle 的 vtable 长度 = Shape 的长度 = 14。这就是"子类覆写不改布局"—— 调用点里那个 index=11 的常量，对父类引用和子类引用是同一个数。',
      next: 'Square 也覆写同一格， Method* 却是另一个。',
      cite: 'JVMS §5.4.5 方法的重写（同一 name+descriptor ⇒ 同一索引）；槽位号推演，见 141/142 帧依据',
      mt: { currentClass: 'Shapes$Circle', classes: [CIRCLE] }
    }),
    // ── 145 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Square', 19, 'double area()', 'area'),
      pc: { thread: 'main', klass: 'Shapes$Square', method: 'area', bci: null, kind: 'vm', sym: 'vtable[11] = Square.area 的 Method*' },
      what: 'Square 的槽 11 = `Shapes$Square.area()D`。把两张表并到一处看：slot 11 在两种类里同号、两个 Method*；slot 12 两种类同一个 Method*（describe 谁都没覆写）；slot 13 又分成两个。',
      why: '面板只展开"当前类"一张表，所以对照靠切 currentClass + 这张 evidence 里的文本表；两种类在 11/13 两格分道、在 12 格同源 —— 而调用点完全不知道，它只知道 index。这就是 s2-end 第 193（area 那对）与 194（tag 那对）两帧的出处。',
      next: '另一张表：itable，接口方法走的是接口偏移。',
      cite: 'JVMS §5.4.5、§5.4.6；槽位号推演',
      mt: { currentClass: 'Shapes$Square', classes: [SQUARE] },
      evidence: { cmd: '推演：两张 vtable 的 11/12/13 格并排', out: [
        'slot  Shape                    Circle                   Square',
        ' 11   area()D → abstract       → Shapes$Circle.area     → Shapes$Square.area',
        ' 12   describe()String         → （继承同一个 Method*）',
        ' 13   tag()String (miranda)    → Shapes$Circle.tag      → Shapes$Square.tag'] }
    }),
    // ── 146 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: CPP('compute_secondary_tables', 'itable'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'tag', bci: null, kind: 'vm', sym: 'instanceKlass::compute_secondary_tables' },
      what: 'itable：另一个维度的表 —— 每项是 (接口 klass, 该接口方法在接口方法表里的下标) → 本类的 Method*。Circle 的 itable 第 0 项：`Shapes$Resolvable` + offset 0 → `Shapes$Circle.tag()String`。',
      why: '接口方法没有全局槽位可占：一个类可能实现十几个互不相关的接口，接口也可能被无关的两个类各自实现，所以 invokeinterface 的字节码里没有整数索引，只有 (符号引用 + 参数个数)。运行时要拿"被调对象的 klass + 方法签名"去 itable 里配对。',
      next: '配对要扫表，这就是它比 vtable 慢的那一格。',
      cite: 'JVMS §5.4.6、§6.5 invokeinterface；instanceKlass::compute_secondary_tables / itable stub 生成（推演）',
      mt: { currentClass: 'Shapes$Circle', classes: [CIRCLE] }
    }),
    // ── 147 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: J('Shapes$Circle', 13, 'public String tag', 'tag'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: 'tag', bci: null, kind: 'vm', sym: 'itable_stub' },
      what: '代价对照：invokevirtual = 定长下标取一格；invokeinterface = 生成一段 itable stub，把本类 itable 里属于该接口的连续区间扫一遍找到 offset，再跳。接口方法越多，扫得越久。',
      why: '所以本程序故意让 `tag()` 走 vtable（describe 里那条 invokevirtual）而不是 itable —— 两条路的最终目标其实是同一个 Method*。这不是钻空子，但加速机制要说准：C2 处理单态 invokeinterface 时不是"把它改写成 vtable 下标查找"（接口方法根本没有全局槽号可查），而是拿类型谱/profile 证明只有一个实现后直接内联，或退一步插一个 profile guard + 发一条直接调用，从而整段跳过 itable 扫描。本帧的"慢"是实现层结论，标 inferred。',
      next: '回到 describe 的字节码，看那条 invokevirtual 到底引用了什么。',
      cite: 'JVMS §6.5 invokeinterface；HotSpot runtime/itable_stub 生成（方法调用点若无实测则属推演）',
      mt: { classes: [{ name: 'Shapes$Circle', itable: CIRCLE.itable }] }
    }),
    // ── 148 ────────────────────────────────────────────────────────────────
    f({
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Shape', 6, 'String describe()', 'describe'),
      pc: { thread: 'main', klass: 'Shapes$Shape', method: 'describe', bci: 1, kind: 'java', sym: 'invokevirtual #7 → Shapes$Shape.tag', target: 'Shapes$Shape.tag()Ljava/lang/String;', cpRef: '#7' },
      what: '★ describe() 的实测字节码：`0 aload_0 / 1 invokevirtual #7 / 4 invokedynamic #13, 0 / 9 areturn`，#7 = Methodref `Shapes$Shape.tag:()Ljava/lang/String;` —— 助记符是 invokevirtual，不是 invokeinterface。',
      why: '为什么 verified：这一条来自 sources.js 的 instrs，能逐字节复算。它的含义是：javac 看到 `tag()` 的接收者是 this、静态类型是 Shapes$Shape（一个类），于是发 invokevirtual 引用类；只有当静态类型是接口时 javac 才发 invokeinterface。结果 tag() 走的是 vtable[13]（miranda 槽），itable 在这条调用点上根本没被用到。',
      next: '顺手对个否定证据：整个 Shapes 场景的 javap 里一条 invokeinterface 都没有。',
      cite: 'sources.js methods["describe:()Ljava/lang/String;"].instrs（bci 1 = invokevirtual，operand #7）+ cp #7 Methodref；JVMS §6.5 invokevirtual、§5.4.3.3',
      mt: { currentClass: 'Shapes$Shape', classes: [SHAPE] }
    }),
    // ── 149 ────────────────────────────────────────────────────────────────
    f({
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes', 23, 'static void print', 'print'),
      pc: { thread: 'main', klass: 'Shapes', method: 'print', bci: null, kind: 'vm', sym: 'ClassFile::methods[print]' },
      what: 'print 方法体里的三种调用：`4: invokevirtual #13 (Shape.describe)`、`8: invokevirtual #19 (Shape.area)`、`11: invokedynamic #23, 0`，加上外层 main 的 `13: invokespecial #37 (Circle.<init>)` 与 `53: invokestatic #45 (Shapes.print)` —— 四种调用全凑齐了。',
      why: '两个 invokevirtual 的静态解析目标都是 `Shapes$Shape` 里的方法：describe 没人覆写 → 槽 12 只有一个候选；area 是抽象且被两处覆写 → 槽 11 有两个候选。差别只在字节码上完全看不出来（同一条指令、同一个 #19），这正是本场景的教学靶心。',
      next: '最后对一下 invokespecial 与 invokevirtual 的分派差异。',
      cite: 'sources.js methods["print:(LShapes$Shape;)V"].instrs + Shapes.cp #13/#19/#23/#45；JVMS §6.5 各 invoke* 条目',
      mt: { currentClass: 'Shapes', classes: [{ name: 'Shapes', methods: [{ name: 'print', desc: '(LShapes$Shape;)V', flags: 'ACC_STATIC', codeLen: 20, maxStack: 4, maxLocals: 1 }] }] },
      evidence: { cmd: 'javap -c -p Shapes.class', out: [
        '  static void print(Shapes$Shape);',
        '    0: getstatic     #7   // Field java/lang/System.out:Ljava/io/PrintStream;',
        '    3: aload_0',
        '    4: invokevirtual #13  // Method Shapes$Shape.describe:()Ljava/lang/String;',
        '    7: aload_0',
        '    8: invokevirtual #19  // Method Shapes$Shape.area:()D',
        '   11: invokedynamic #23,  0  // BootstrapMethod makeConcatWithConstants:(Ljava/lang/String;D)Ljava/lang/String;',
        '   16: invokevirtual #27  // Method java/io/PrintStream.println:(Ljava/lang/String;)V'] }
    }),
    // ── 150 ────────────────────────────────────────────────────────────────
    f({
      tag: 'verified', layer: 'jvms', focus: 'jvm',
      src: J('Shapes$Circle', 11, 'Circle(double r)', '<init>'),
      pc: { thread: 'main', klass: 'Shapes$Circle', method: '<init>', bci: 1, kind: 'java', sym: 'invokespecial #1 → Shapes$Shape.<init>', target: 'Shapes$Shape.<init>()V', cpRef: '#1' },
      what: 'invokespecial 与 invokevirtual 的分派差异：`1: invokespecial #1 // Shapes$Shape."<init>":()V` 直接把解析后的 Method* 拿来调，绕开 vtable；同样的签名如果写成 invokevirtual，就会在运行时按实际类型再查一次槽。',
      why: '为什么构造器必须不虚分派：Circle.<init> 调 Shape.<init> 时，被调对象的实际类型正是 Circle —— 若走 vtable，槽里找到的还是 Circle.<init>，就是无限递归。JVMS §6.5 invokespecial 因此规定方法解析结果即目标（对 <init> 更严：直接用解析出来的那个方法）。私有方法与 super 调用同理。',
      next: '布局完成，进 s2-run：第一个 new 走 TLAB 指针碰撞。',
      cite: 'sources.js methods["<init>:(D)V"].instrs bci 1 + Circle.cp #1 Methodref Shapes$Shape."<init>":()V；JVMS §6.5 invokespecial、§5.4.3.3',
      mt: { classes: [{ name: 'Shapes$Circle', methods: [{ name: '<init>', desc: '(D)V', flags: '', codeLen: 10, maxStack: 3, maxLocals: 3 }] }] }
    }),
    // ── 151 ────────────────────────────────────────────────────────────────
    f({
      tag: 'inferred', layer: 'hotspot', focus: 'jvm',
      src: { kind: 'os', cls: null, note: '布局完成，五个 InstanceKlass 定形' },
      pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::initialize' },
      currentThread: 'main',
      threads: { upsert: [{ tid: 'main', state: 'RUNNABLE',
        pc: { thread: 'main', klass: null, method: null, bci: null, kind: 'vm', sym: 'InstanceKlass::initialize' },
        frames: [] }] },
      mt: { currentClass: 'Shapes$Circle', loadedCount: 935, metaspaceUsedKb: 769, classSpaceUsedKb: 67,
            classes: [SHAPE, CIRCLE, SQUARE] },
      maps: { highlight: 'class (anon)' },
      what: '收图：字段偏移两份（r@16 / side@16，各 24B）+ vtable 三张（Shape / Circle / Square 各 14 格，槽 11 与槽 13 分歧）+ itable 两份（Resolvable 偏移 0）。',
      why: '这五张表全在 Metaspace 的 Class Space 里，堆一个字节都没占 —— 本阶段堆用量仍是 2097152B，锚点里的六个引导期对象一个没动。增量 2K 属推演（每张 14 格 vtable + InstanceKlass 头）。',
      next: '阶段 s2-run：main 的第 0 条指令 iconst_2，开始逐条走。',
      cite: '本阶段各帧的 cite 汇总；facts.heap（base 0xfc000000 / 64MB / region 1MB）；design §五 s2-layout 行的收口',
      evidence: { cmd: '推演汇总（非单条命令）', out: [
        '字段：Circle.r @16 (D)  |  Square.side @16 (D)  |  size 24B（实测 facts.objSizes）',
        'vtable：0..10 Object ｜ 11 area ｜ 12 describe ｜ 13 tag(miranda)',
        'itable：off 0 → Resolvable.tag → Circle.tag / Square.tag'] }
    })
  );
})();
