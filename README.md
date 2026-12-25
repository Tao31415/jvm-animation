# JVM 运行动画 · HotSpot JDK 17 从 `java` 命令到输出结果

纯 HTML + CSS + 原生 JS，**零依赖、零构建、零后端**。

**Windows 直接双击 `index.html` 就能跑**（数据全部烘成 `.js`，`file://` 下不需要 `fetch`）。

跟着字节码走一遍 HotSpot 跑四个 Java 程序的过程：JVM 从零启动并打印 `Hello, world`、类继承与多态的动态分派、两条线程交错跑临界区、跨 JNI 边界调进 `.so`。

## 怎么用

| 操作 | 说明 |
|------|------|
| `◀ 上一步` / `下一步 ▶` | 一帧一步。倒放无撤销栈，一律从本阶段锚点重放 |
| `▶▶ 自动执行` / `⏸ 暂停执行` | 默认 `1×` = 700ms/帧 |
| `←` / `→` | 上一步 / 下一步 |
| `空格` | 播放 / 暂停 |
| `Home` / `End` | 首帧 / 末帧 |
| `1`–`4` | 跳到四个场景的锚点 |
| `[` / `]` | 本场景内跳上/下一阶段锚点 |
| `E` | 开关「取证抽屉」（本帧事实出自哪条真实命令） |
| URL `#step=N` | 直接定位到第 N 帧，可分享 |

## 三个必须先看懂的约定

1. **右栏显示的内存是"这一步执行之前"的布局。** 左栏高亮的是**即将执行**的那条指令，它的副作用打在**下一帧**。顶栏最右侧 `● 本帧内存 = 第 N 步执行之前` 常驻提醒这件事，NOTE 区第三行 `↦ 下一步` 会预告即将发生什么。
2. **左栏双列的同步关系来自 `javap -l` 的 `LineNumberTable`**，不是人眼对齐。Java 行 ↔ 字节码 bci 的对应烘在 `js/data/sources.js` 里，渲染层只查表。
3. **每个数字要么实测、要么显式标 `inferred`。** 顶栏 `依据` chip 三态：`实测` / `⚠ 推演值` / `⚠ 演示时序`（后者只出现在 S3 的交错帧 —— 交错顺序是编排的，真实调度不保证此序）。

## 四个场景 · 18 个阶段 · 352 帧

步号由 `merge.js` 按帧表数组下标统一赋值（帧里不手写 `no`），所以下表的区间是当前帧表的真实布局。

| 场景 | 阶段 | 步号 | 帧数 |
|---|---|---|---|
| ①启动 → Hello | `launch` 进程装载 | 0–17 | 18 |
| | `meminit` 内存子系统 | 18–45 | 28 |
| | `bootstrap` 引导类 | 46–67 | 22 |
| | `runhello` 跑 `Hello.main` | 68–109 | 42 |
| ②继承与多态 | `s2-load` 五个类解析 | 110–131 | 22 |
| | `s2-layout` 字段与表布局 | 132–151 | 20 |
| | `s2-run` 动态分派 | 152–189 | 38 |
| | `s2-end` 两目标对照 | 190–197 | 8 |
| ③多线程 | `s3-thread` lambda 与线程对象 | 198–211 | 14 |
| | `s3-start` `start0` 到 `clone` | 212–233 | 22 |
| | `s3-inter` 两线程交错 | 234–265 | 32 |
| | `s3-join` `join` 与唤醒 | 266–275 | 10 |
| | `s3-safep` GC 安全点 | 276–279 | 4 |
| ④JNI | `s4-load` `dlopen` | 280–297 | 18 |
| | `s4-bind` 名字捆绑 | 298–311 | 14 |
| | `s4-call` 跨 JNI 边界 | 312–327 | 16 |
| | `s4-env` `JNIEnv` 函数表 | 328–341 | 14 |
| | `s4-return` 返回值回 Java | 342–351 | 10 |

可信度分布（帧的 `tag` 字段，三值合计恰为 352）：`verified` 194 / `inferred` 126 / `demo` 32。32 个 `demo` 帧全在 `s3-inter`（步 234–265），**V11 有断言**"demo 帧出现在 s3-inter 之外即失败"。

四个场景终点帧的控制台文本，逐条对得上真跑的 stdout：

| 终点帧 | 程序 | 控制台文本 | facts 键 |
|---|---|---|---|
| 109 | `Hello` | `Hello, world` | `facts.run.hello.stdout` |
| 197 | `Shapes` | `shape:circle 12.56636` + `shape:square 9.0`（两行） | `facts.run.shapes.lines` |
| 279 | `Multi` | `6` —— 跑三遍输出完全一致才烘（`facts.run.multi.runs` = 3、`identical` = true） | `facts.run.multi.stdout` |
| 351 | `JniDemo` | `HELLO FROM JNI` + `42` | `facts.so.loadLibraryRun.stdoutTrimmed` |

四次跑的退出码都是 0（`facts.run.*.exit` 与 `facts.so.loadLibraryRun.exitCode`）。但**控制台的退出码 chip 只在步 351 这一帧出现**：全帧表只有 `js/steps/342-s4-return.js` 写过 `term.exit`，`ui-term.js` 的兜底也只在末帧取 `facts.so.loadLibraryRun.exitCode`，其余 351 帧显示"进程还在跑"。同理 `term.errs`（stderr 红字）0 帧使用 —— 实测那次 `stderr` 是空串。

## 目录

```
index.html          三栏骨架 + 33 个 <script src>（顺序即依赖顺序）
java/               ★ 5 个源文件：Hello / Shapes / Multi / JniDemo 四个被测程序 + jni/jnidemo.c（37 行）
                     —— 全项目唯一真值源，定稿后冻结
css/                9 个文件：theme.css / layout.css / anim.css + 6 个 panel-*.css（statusbar/code/phys/maps/jvm/term）
js/merge.js         帧 → 全量 State（唯一的"逻辑"，查表 + if/switch）—— 390 行
js/player.js        步号 / 播放 / 速度 / hash / 键盘 / 场景跳转 —— 219 行
js/verify.js        352 帧的 12 组不变量断言（含 V4 的 JVMS 栈模拟器）—— 1218 行
js/ui-tabs.js       两级 Tab（场景条 + 阶段条）与右栏视图 Tab、自动跟随 —— 141 行
js/ui-*.js          七个 ui 文件 = 六个面板（statusbar / code / phys / maps / jvm / term）+ 上面那个 tabs
js/data/            5 个文件：
  scenes.js         4 场景 + 18 阶段边界（Tab2 的地址空间底图也在这里，只画教学子集）
  phases.js         阶段表
  statusline.js     顶栏两套 chip（Java 口径 / native 口径）
  sources.js        ★ 生成物：源码行 + 字节码 + 常量池 + LineNumberTable + LocalVariableTable
  facts.js          ★ 生成物：/proc/maps、NMT、jcmd、jol 对象尺寸、jni.h 函数表、ELF 段与符号
js/steps/           18 个帧表文件（每阶段一个，文件名前缀 = 起始步号），只做 JVM.STEPS.push(...)
tools/              6 个脚本：check.mjs / check-cites.mjs / extract-javap.mjs / extract-facts.mjs /
                     extract-jni.mjs / facts-util.mjs；另有 .javap-raw/ 是 javap 原始输出的缓存目录
test/               merge.test.mjs —— 合并引擎单测，22 个用例
```

## 重新生成数据（改过 `java/` 或换 JDK 之后必须重跑）

下面这些命令都从**仓库根目录**跑（本节三条 + 下一节四条）：

```
node jvm-animation/tools/extract-javap.mjs   # → js/data/sources.js
node jvm-animation/tools/extract-facts.mjs   # → js/data/facts.js（除 so / jniTable 之外的键）
node jvm-animation/tools/extract-jni.mjs     # → gcc 编 libjnidemo.so + readelf/nm/jni.h，并入 facts.js 的 so / jniTable
```

三条默认口径（**不是"只跑本机 JDK"**）：

- javac / javap / java / gcc 全在 **WSL `Ubuntu-24.04`** 里跑（OpenJDK `17.0.20+8`），跟动画的事实基线是同一份 JVM；`--jdk win` 才退回本机 JDK，`--distro <名>` 换发行版。
- `extract-javap.mjs --parse-only` 跳过 javac/javap、直接吃 `tools/.javap-raw/` 里缓存的原始 javap 输出；不带它时原始 stdout 全量落到那个目录（中间产物，不进仓库、可删）。
- `extract-facts.mjs` / `extract-jni.mjs` **默认重放 `<临时目录>/jvm-facts-capture/` 里的原始采集**，产出逐字节相同的 `facts.js`；加 `--refresh` 才重新量一遍（那时 ASLR/PID 类字段会动：`proc.maps` 的 start/end、线程 tid/nid、`proc.rollup.rssKb`；类名级字段和 `heap.base=0xFC000000` 不动）。另有 `--cache` / `--nocache` / `--dump`。

`extract-facts.mjs` 实际是 **7 个 stage**：①环境 + 编译四个被测程序 + gcc 出 `.so`、②5 次 `Hold` 挂起运行（探针反射调 `main`，好让 jcmd/procfs 量一个活着且静默的 JVM）、③`-XX:+PrintFlagsFinal`、④JDK 静态布局、⑤strace×3、⑥jol-core 0.17 量对象尺寸、⑦**真跑 `Hello` / `Shapes` / `Multi` 收 stdout**（烘成 `facts.run`；`Multi` 跑三遍、输出完全一致才烘）。

`sources.js` / `facts.js` 是生成物，**别手改**。两个抽取 facts 的脚本各自读回 `facts.js`、并入自己那半个键、再整体写回，所以先后顺序无所谓。解析失败一律 `exit 1` 并打印原始输出，不会静默写 0。

## 自检

```
node jvm-animation/tools/check.mjs               # 在 Node 里跑浏览器同一份断言，无需 DOM
node jvm-animation/tools/check-cites.mjs         # 规范章节号体检：节号不存在、或编号对但语境用错（§5.4.3.x 那类）
node jvm-animation/tools/check-cites.mjs --docs  # 同上，再把三份 jvm-animation 设计/UI/实现文档一起查
node --test jvm-animation/test/merge.test.mjs    # 合并引擎单测
```

四条都是本轮在 Windows（Git Bash）实测过的，全部 `exit 0`：

| 命令 | 关键输出 | 退出码 |
|---|---|---|
| `check.mjs` | `JVM verify: 352 帧 · 12 项断言 · 0 项失败`；末行 `（按 index.html 顺序求值 25 个脚本，跳过需 DOM 的 8 个只做语法解析，缺失 0 个）`。括号里的毫秒数只反映机器负载（多轮实测 246–298ms），不参与断言 | 0 |
| `check-cites.mjs` | `章节号体检：402 处外部规范引用 · 0 处节号不存在`（范围 = `js/**` + 本 README） | 0 |
| `check-cites.mjs --docs` | `章节号体检：427 处外部规范引用 · 0 处节号不存在`（多出的 25 处来自三份 specs） | 0 |
| `node --test …/merge.test.mjs` | `tests 22 / pass 22 / fail 0` | 0 |

**单测命令必须写全文件名**：`node --test jvm-animation/test/`（传目录）在 Windows 上会把目录本身当成一条用例、报 `fail 1`。`check-cites.mjs` 按"最近的前置书名标记"判断节号归属，同一句里同时出现 JNI 与 JVMS 会算错，写引用时一句只谈一本书。

12 组断言里值得知道的几条：

- **V3** 逐帧查 `pc.bci` 序列是否等于 `javap` 的真实指令顺序（跳转帧须命中 `jumpTargets`）。配套的 **V3b** 不看 `src.kind`：只要帧写了 Java 口径的 bci，就回查实测指令表 —— 本轮真验 **136 个 (类::方法::bci) 点位 / 0 逃逸**，且 `js/verify.js` 里有一道"点位只许 ≥ 136"的**地板断言**，覆盖率掉了直接红
- **V4** 用 JVMS §2.11 的栈规则**离线复算**每条指令前后的操作数栈深度与局部槽位，和帧里手写的值比对；它自带一组**不读任何数据文件的自证**（故意造"多一格 / 少一格 / `ladd` 后没减"三类错栈，确认断言真的会红）。本轮**真反算 141 帧 / 跳过 0 帧**，同样带"≥ 141"的地板断言
- **V5** 查帧里引用的 `#N` 是否真是该类常量池的一项、且 kind 与指令匹配
- **V6** 把 `maps` 面板画的每一段回查 `facts.proc.maps` 的实测行（Tab2 只画教学子集，见下）
- **V8** 线程三件套 1:1:1（每条 Java 线程恰有一个栈基址、一摞帧、一个 PC；`NATIVE` 态的线程 PC 必须是 native 帧且 Java 栈冻结）
- **V9** 352 帧逐帧把堆对象的字节区间两两求交，本轮 **0 对重叠**
- **V11** 值级抽查（本轮 16 条）：`Hello.class` 422B / CP 28 项 / major 61、堆 64MB / region 1MB、两次 `invokevirtual` 目标不同但 vtable 槽位相同、`w1`/`w2` 栈基址不同且等于 `facts.threads` 实测、`GetStringUTFChars` 表索引 == `jni.h` 数出来的 169、`demo` 帧只许出现在 `s3-inter`、四个场景末帧的控制台文本

## 事实基线

**Linux x86_64 / OpenJDK 17.0.20+8**（WSL Ubuntu-24.04；`facts.java.version` = `17.0.20`、`facts.java.vmBuild` = `17.0.20+8-1-24.04-Ubuntu`），统一启动参数（`facts.cmd.flags`）：

```
java -Xms64m -Xmx64m -XX:-UseAdaptiveSizePolicy -XX:NativeMemoryTracking=summary
```

### 关键实测值

下面每个数都写成"`facts.<键路径>`"的形式——别信这份文档的转抄，自己读：
`node -e "globalThis.window=globalThis; require('./jvm-animation/js/data/facts.js'); console.log(window.JVM_FACTS.nmt.total)"` → `{"reservedKb":1532019,"committedKb":153895}`（把键换成任意一个即可）。

**堆与指针压缩（`facts.heap`）**：基址 `0xFC000000`（`heap.baseHex` = `0x00000000fc000000`）、大小 64MB（`heap.sizeBytes` = 67108864）、G1 region 1MB（`heap.regionSizeBytes` = 1048576）、`Compressed Oops mode: 32-bit`（`heap.coopMode`）、堆尾 `heap.endHex` = `0x0000000100000000`。

**NMT（`facts.nmt`，单位 KB；快照 = `nmt.variants.holdHello`）**：

| 桶 | reserved | committed | 附带 |
|---|---|---|---|
| `nmt.total` | 1532019 | 153895 | — |
| `nmt.Class` | 1048696 | 248 | `classes` 930（`instanceClasses` 813 + `arrayClasses` 117）、`classSpaceUsedKb` 80 |
| `nmt.Thread` | 21558 | 970 | `count` 21 |
| `nmt.Code` | 247764 | 7628 | — |
| `nmt.GC` | 62292 | 62292 | — |
| `nmt.Compiler` | 171 | 171 | — |
| `nmt.Heap` | 65536 | 65536 | — |

"类数 / 线程数"这类数**必须点名是哪一份快照**：`facts.nmt.variants` 里有四份同格式实测 —— `holdHello` 930 类 / 21 线程、`bareHello` 670 / 19、`cdsOffHello` 679 / 19、`holdJniDemo` 939 / 20。正文默认取 `holdHello`。

**内存池 used（`facts.pools`）**：这是个**数组**，按 `name` 找（`js/data/scenes.js` 的 `usedKb()` 就是这么读的，见其 141–146 行）。`Metaspace` used 777848B（≈760K）、`Compressed Class Space` 65512B（≈64K）、`G1 Eden Space` 1048576B、`G1 Old Gen` 970752B、`G1 Survivor Space` 0。NMT 那一路只给 reserved/committed，**used 只有 `pools` 这一路有实测**。

**对象大小（`facts.objSizes`，jol-core 0.17）**：10 个键里 9 个数 + `lambda(no-capture)` 为 `null`（jol 不肯估运行时生成的类，画面上就写"未采到"）。`java/lang/Object` 16、`Hello` 16、`java/lang/String` 24、`java/lang/String.value byte[12]` 32、`byte[0]` 16、`java/lang/Thread` 240（22 个实例字段 + 132B 的 `@Contended` 空隙；**别跟 jol 输出里那个 `24` 混**，那是单个字段的宽度不是对象大小）、`java/lang/Double` 24、`Shapes$Circle` 24、`Shapes$Square` 24。`compressed klass` 只有 4 个值有实测（`Object 0x00000d68`、`Hello 0x01084208`、`String 0x0000ec10`、`[B 0x00006838`，原文在 `facts._provenance.objSizes.out` 的 jol stdout 里），其余类一律"未采到"。

**JNI 函数表（`facts.jniTable`）**：`JNINativeInterface_` 数出 `total` 234 格 × `entrySizeBytes` 8B = `tableBytes` 1872B；结构体在 `jni.h` 的 `structLines` 214–773 行，那份头文件由 `jniTable.header.path` + `header.sha256` 钉死。表号读 `jniTable.byName.<名>`：`GetVersion` 4、`FindClass` 6、`ThrowNew` 14、`NewStringUTF` 167、`GetStringUTFLength` 168、`GetStringUTFChars` 169、`ReleaseStringUTFChars` 170、`RegisterNatives` 215。

**`libjnidemo.so`（`facts.so`）**：`sizeBytes` 15688B；导出面恰好 4 个符号（`so.exportedJavaSymbols`，值取自 `so.dynsyms[].value`）：`JNI_OnLoad` 4377、`JNI_OnUnload` 4411、`Java_JniDemo_nativeAdd` 4441、`Java_JniDemo_nativeUpper` 4488。`so.loadLibraryRun` 是真 `System.loadLibrary` 起来跑的那一次：stdout `HELLO FROM JNI / 42`、`exitCode` 0。

**地址空间（`facts.proc`）**：`proc.maps` 实测 **213 行**（`proc.regionCount` 同值）、`mapsBase` = `0xFC000000`、`mapsTop` = `0x7FFCCD0FD000`、跨度 `mapsSpanTb` = 127.98TB、`proc.rollup.rssKb` = 44228。**Tab2 只画教学子集**：步 0 画 5 段、步 45 画 45 段、步 110 画 46 段、步 351 画 49 段（每段都 `measured: true`，V6 逐段回查 `proc.maps` 的实测行）—— 别把面板段数写成 213。

**线程（`facts.threads`）**：三个口径分开看 —— `Thread.print` 21 条（`javaLevelCount`；其中有名字的 Java 级 14 条 = `javaLevelNamedCount`、VM 级 7 条 = `vmLevelCount`）、NMT `thread #21`（`nmtCount`）、内核任务 22（`osTaskCount`）。多的那条是睡着的 launcher 初始线程，逐条对账写在 `threads.countReconciliation.why`。**台上清单恒 7 条** = `main` + `js/data/scenes.js` 的 `JVM.VM_THREAD_TIDS` 那 6 条 VM/GC 级，V10 断言跨场景锚点必须整张端上这 6 条。`main` 的栈基址 `0x00007239bb400000` / 1024K（`threads.atMain[0].stackHi` / `.stackKb`）；launcher 的 `[stack]` 是 `0x7FFCCD0FD000` / **132K**（`proc.maps` 里 `name:'[stack]'` 那行的 `sizeKb`；8MB 只是 rlimit，不是实测映射）。

### 口径与边界

帧侧的分布（`node jvm-animation/tools/check.mjs` 的 note 行 + 直接数 `JVM.STEPS`）：`src.kind` = byte 141 / cpp 83 / java 53 / os 52 / native 23；顶栏两套 chip 的分档是 java 318 / native 34，判据在 `js/data/statusline.js` 的 `statusMode()` —— **看本帧有没有 JNI 实据**（`pc.env`/`jclass`/`args`/`handleTable` 或 `jniState` 为 native），不看 `src.kind`；带 `evidence` 的 100 帧；`mapsWindow:'focus'` 7 帧（21/26/195/225/291/292/293）；带 `arc` 的 8 帧（10/15/23/26/30/34/290/316）；`term.errs`、`heap.dropAddrs`、`maps.drop` 三个通道 0 帧使用（stderr 实测就是空串，不是没画）。

Windows 本机那份 Temurin `17.0.16+8` 的量法（`NMT total 1527862/150826`、`classes #527`、`thread #19`、`GC 62315`、`Compiler 169`、`Metaspace used 169K`、`class space used 8K`）**只作交叉验证**，不当"已实测"用：跨机只能对分类名与每线程/每池的粒度，总数对不上是预期结果（对账表见取证笔记的"跨机对账"一节）。本项目口径只有一个：上面那批 `facts.*`。

取证过程与可复跑命令在 `../docs/superpowers/notes/2026-09-21-jvm-facts.md`。设计/UI/实现三份文档在 `../docs/superpowers/specs/2026-09-21-jvm-animation-*.md`。

## 架构上的两个取舍

- **声明式增量帧表**，不是每帧全量快照：352 帧若每帧写全量是两万多个手写值（粗算），改一个 `-Xmx` 要改几百处。代价是 `js/merge.js` 390 行的合并逻辑（`wc -l` 实数）—— 它是查表式 `if/switch`，**动画运行时 `js/**` 里没有任何解析、回溯、依赖图或缩放算法**；所有解析都离线发生在 `tools/` 的抽取脚本里，产出的 `sources.js` / `facts.js` 是纯数据。
- **两条钳位是 `js/ui-maps.js`（Tab2 地址空间）的**：有名段最小可见高 `MIN_LABEL_PX` = 20px、空隙钳 `MIN_GAP_PX` = 3px；全用户空间档总高 `SPAN` = 460px，"只看本帧附近"档是 ±16MB（`FOCUS_BYTES`），两档只是把除数换一下。物理内存条（Tab1）是另一套：`js/ui-phys.js` 的 `MIN_PX` = 2px，配"占比 < 3% 只钳成一条缝"。两个面板都不承诺宽度 = 容量，只承诺每一段都读得出字，真实字节数写在块内与 `title` 里。
