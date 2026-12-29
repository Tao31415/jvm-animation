# JVM 运行动画 · HotSpot JDK 17 从 `java` 命令到输出结果

纯 HTML + CSS + 原生 JS，**零依赖、零构建、零后端**。

桌面浏览器直接打开 `index.html`。数据随本地脚本加载，支持 `file://` 离线使用。

跟着字节码走一遍 HotSpot 跑四个 Java 程序的过程：JVM 从零启动并打印 `Hello, world`、类继承与多态的动态分派、两条线程交错跑临界区、跨 JNI 边界调进 `.so`。

桌面端维护文档 · [审查报告与截图](docs/jvm-desktop-review.md) · [分步修复方案与验收标准](docs/jvm-desktop-fix-plan.md)

## 怎么用

| 操作 | 说明 |
|------|------|
| `◀ 上一步` / `下一步 ▶` | 一帧一步。倒放无撤销栈，一律从本阶段锚点重放 |
| `▶ 自动执行` / `⏸ 暂停执行` | 默认 `1×` = 700ms/帧，到达场景末尾自动暂停，可重播本场景 |
| `←` / `→` | 上一步 / 下一步 |
| `空格` | 播放 / 暂停 |
| `Home` / `End` | 首帧 / 末帧 |
| `1`–`4` | 跳到四个场景的锚点 |
| `[` / `]` | 本场景内跳上/下一阶段锚点 |
| `E` | 暂停并打开控制台取证，再按一次返回此前视图 |
| 自动跟随 | 点面板可停留 8 步。关闭跟随后固定当前面板，其他面板有更新时显示未读点 |
| 原理与出处 | 展开说明，查看本步依据及其适用范围 |
| URL `#step=N` | 直接定位到第 N 帧，可分享 |

## 三个必须先看懂的约定

1. **字节码帧显示执行前的状态**，高亮指令的效果在后继帧出现。回看、绑定预览、合并说明和机制演示单独标记。例如第 101 步仍未取得锁，第 103 步仍持锁。
2. **源码与字节码通过 LineNumberTable 对应**。库方法只展示已采集的部分。没有对应源码的调用关系用函数符号说明。
3. **实测、推演和演示时序各有范围**。javap 证明指令与偏移，运行时状态按示例推演。堆地址采用统一示意偏移，首个区域用于年轻代分配，第二个区域放置标为老年代的对象。虚表以方法名标识示意槽。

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
| | `s3-safep` 安全点根扫描 | 276–279 | 4 |
| ④JNI | `s4-load` `dlopen` | 280–297 | 18 |
| | `s4-bind` 名字捆绑 | 298–311 | 14 |
| | `s4-call` 跨 JNI 边界 | 312–327 | 16 |
| | `s4-env` `JNIEnv` 函数表 | 328–341 | 14 |
| | `s4-return` 返回值回 Java | 342–351 | 10 |

帧表含 126 个 `verified`、194 个 `inferred` 和 32 个 `demo`。演示时序集中在第 234–265 步，实际调度可能不同。

四个场景终点帧的控制台文本，逐条对得上真跑的 stdout：

| 终点帧 | 程序 | 控制台文本 | facts 键 |
|---|---|---|---|
| 109 | `Hello` | `Hello, world` | `facts.run.hello.stdout` |
| 197 | `Shapes` | `shape:circle 12.56636` + `shape:square 9.0`（两行） | `facts.run.shapes.lines` |
| 279 | `Multi` | `6` —— 跑三遍输出完全一致才烘（`facts.run.multi.runs` = 3、`identical` = true） | `facts.run.multi.stdout` |
| 351 | `JniDemo` | `HELLO FROM JNI / 42` | `facts.so.loadLibraryRun.stdoutTrimmed` |

四个示例的实跑退出码均为 0。第 109、351 步展示进程退出，第 197、279 步只标示演示结束。退出码不能证明 JNI_OnUnload 执行。

## 目录

| 位置 | 作用 |
|---|---|
| `index.html`、`css/` | 离线入口与桌面样式 |
| `java/` | 四个 Java 示例及 JNI 库的 C 源码 |
| `js/data/` | 采样与字节码生成物、场景、阶段及状态栏 |
| `js/steps/` | 18 个阶段的锚点与增量帧，文件前缀为起始步号 |
| `js/merge.js`、`js/verify.js` | 状态重建与 12 组不变量 |
| `js/player.js`、`js/ui-*.js` | 导航、播放、面板与动画 |
| `tools/`、`test/` | 数据采集、离线检查、浏览器回归与单测 |

## 重新生成数据（改过 `java/` 或换 JDK 之后必须重跑）

下面这些命令都从**项目根目录**跑，本地输出限于当前项目。采样机 Java 源码目录可独立用 `JVM_JAVA_SRC_WSL` 指定，默认沿用原 WSL 路径：

```
node tools/extract-javap.mjs   # → js/data/sources.js
node tools/extract-facts.mjs   # → js/data/facts.js（除 so / jniTable 之外的键）
node tools/extract-jni.mjs     # → gcc 编 libjnidemo.so + readelf/nm/jni.h，并入 facts.js 的 so / jniTable
```

三条默认口径（**不是"只跑本机 JDK"**）：

- javac / javap / java / gcc 全在 **WSL `Ubuntu-24.04`** 里跑（OpenJDK `17.0.20+8`），跟动画的事实基线是同一份 JVM；`--jdk win` 才退回本机 JDK，`--distro <名>` 换发行版。
- `extract-javap.mjs --parse-only` 跳过 javac/javap、直接吃 `tools/.javap-raw/` 里缓存的原始 javap 输出；不带它时原始 stdout 全量落到那个目录（中间产物，不进仓库、可删）。
- `extract-facts.mjs` / `extract-jni.mjs` **默认重放 `<临时目录>/jvm-facts-capture/` 里的原始采集**，产出逐字节相同的 `facts.js`；加 `--refresh` 才重新量一遍（那时 ASLR/PID 类字段会动：`proc.maps` 的 start/end、线程 tid/nid、`proc.rollup.rssKb`；类名级字段和 `heap.base=0xFC000000` 不动）。另有 `--cache` / `--nocache` / `--dump`。

`extract-facts.mjs` 实际是 **7 个 stage**：①环境 + 编译四个被测程序 + gcc 出 `.so`、②5 次 `Hold` 挂起运行（探针反射调 `main`，好让 jcmd/procfs 量一个活着且静默的 JVM）、③`-XX:+PrintFlagsFinal`、④JDK 静态布局、⑤strace×3、⑥jol-core 0.17 量对象尺寸、⑦**真跑 `Hello` / `Shapes` / `Multi` 收 stdout**（烘成 `facts.run`；`Multi` 跑三遍、输出完全一致才烘）。

`sources.js` / `facts.js` 是生成物，**别手改**。两个抽取 facts 的脚本各自读回 `facts.js`、并入自己那半个键、再整体写回，所以先后顺序无所谓。解析失败一律 `exit 1` 并打印原始输出，不会静默写 0。

## 自检

从包含 `index.html` 的项目目录执行。帧检查按 HTML 中声明的脚本顺序加载，DOM 相关脚本在 Node 中仅检查语法。

```sh
node --test test/merge.test.mjs test/frame-invariants.test.mjs
node tools/check.mjs
node tools/check-cites.mjs
```

- V2、V3 和 V4 校验字节码、源行、连续性、栈深与局部槽。Hello 还校验 writeln 的持锁区间。
- V9 检查对象大小、堆边界、不重叠、G1 分区和 TLAB。V11 核对接收者、分派目标与四个示例的最终输出。
- 章节检查能发现不存在的节号。引用是否准确仍需对照原文。`--docs` 仅适用于同时保留上级仓库原设计文档的工作树。

### 浏览器回归

Playwright 仅用于开发验证。可在独立目录安装并指定 Node 模块路径。以下命令适用于 macOS 与 Linux。

```sh
PW_DIR="$(mktemp -d)"
npm install --prefix "$PW_DIR" playwright
"$PW_DIR/node_modules/.bin/playwright" install chromium
export NODE_PATH="$PW_DIR/node_modules"
node tools/check-desktop.mjs
```

默认使用 Chromium，按 `file://` 加载全部步号，再检查 9 个视口和交互。最小桌面视口为 900 × 500。布局检查逐步核对 Java 和字节码高亮行是否被固定标题遮挡，交互检查覆盖小屏放大、桌面缩小和手动滚动后的窗口调整。

传入 `247` 可单独核对一个链接，`--links`、`--layout`、`--flows` 分别运行链接、布局和交互检查。失败详情和前 8 张截图保存在 `output/playwright/`，可用 `JVM_REPORT` 指定目录。

要测 HTTP，在本目录启动 `python3 -m http.server 8080 --bind 127.0.0.1`，在另一终端设置同一 `NODE_PATH` 并运行下列命令。Firefox 和 WebKit 需用上面的 Playwright CLI 另外安装各自引擎。

```sh
JVM_URL=http://127.0.0.1:8080/index.html node tools/check-desktop.mjs
JVM_URL=http://127.0.0.1:8080/index.html JVM_BROWSER=firefox node tools/check-desktop.mjs
JVM_URL=http://127.0.0.1:8080/index.html JVM_BROWSER=webkit node tools/check-desktop.mjs
```

传入 `JVM_SHOTS=docs/assets` 可另存第 26、244、247 步的复测图。详见[正式复测记录](docs/jvm-desktop-fix-plan.md#正式复测环境)。

## 事实基线

**Linux x86_64 / OpenJDK 17.0.20+8**（WSL Ubuntu-24.04；`facts.java.version` = `17.0.20`、`facts.java.vmBuild` = `17.0.20+8-1-24.04-Ubuntu`），统一启动参数（`facts.cmd.flags`）：

```
java -Xms64m -Xmx64m -XX:-UseAdaptiveSizePolicy -XX:NativeMemoryTracking=summary
```

### 关键实测值

下面每个数都写成"`facts.<键路径>`"的形式——别信这份文档的转抄，自己读：
`node -e "globalThis.window=globalThis; require('./js/data/facts.js'); console.log(window.JVM_FACTS.nmt.total)"` → `{"reservedKb":1532019,"committedKb":153895}`（把键换成任意一个即可）。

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

当前 142 帧直接对应字节码，全部经过 V4 反算。97 帧另附独立证据或推演对照表，其余帧不继承旧命令。

Windows 本机那份 Temurin `17.0.16+8` 的量法（`NMT total 1527862/150826`、`classes #527`、`thread #19`、`GC 62315`、`Compiler 169`、`Metaspace used 169K`、`class space used 8K`）**只作交叉验证**，不当"已实测"用：跨机只能对分类名与每线程/每池的粒度，总数对不上是预期结果（对账表见取证笔记的"跨机对账"一节）。本项目口径只有一个：上面那批 `facts.*`。

原始采样信息见 `js/data/facts.js` 的 `_provenance`。本项目另有[审查时的规范与实现对照](docs/jvm-desktop-review.md)。

## 架构上的两个取舍

- 每个阶段首步保存锚点。直接进入、回退和重播都从当前阶段的锚点顺序合并。取证、连线和视图焦点只属于当前步。
- 进程地址空间把段和空洞裁到当前窗口。有名段最小显示高度 20 px，间隔最小 3 px。附近窗口为中心左右各 16 MiB，边界使用十六进制偏移。
