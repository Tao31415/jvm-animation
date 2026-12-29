# JVM 运行动画桌面端审查

**先保证每个链接都能看到正确的运行状态，再校正教学内容，最后调整排版和动画。** 在 `96b205a` 上，352 个步号链接有 280 个首次打开时右栏空白。即使面板正常显示，第 101 和 103 步的持锁标记也和“执行之前”的约定相反。建议优先修复这两项。

本次只审查现状。下文的截图和测量来自 Chromium，标有“临时实验”的内容来自独立副本，未合入应用。本文中的步号从 0 开始，BCI 指方法内的字节码偏移。

| 建议顺序 | 改动范围 | 可以直接复验的标准 |
|---|---|---|
| 第一批 | 链接首次加载、面板显示、证据归属 | 352 个链接冷启动均只显示一个正确面板。第 60 步的线程信息不再引用 Object 方法计数 |
| 第二批 | 启动、锁、分派、GC 和 JNI 过程 | 同一帧的代码、栈、堆、文字与出处说的是同一时刻，演示假设单独标明 |
| 第三批 | 说明区、线程对照、地址空间和动画 | 1280 × 720 到 1920 × 1080 可读，能看见操作结果，每次输出只有一个光标 |

后续工作见[分步修复方案](jvm-desktop-fix-plan.md)和[会话交接](../HANDOFF.md)。以下数据记录审查时的原始表现，修复后请在方案中另列复测结果，保留原始基线。

## 流程与字节码

### 1. 启动顺序和 Hello 的入口

**第 7–17 步**。[启动帧](../js/steps/000-launch.js#L169-L282) 先写解析参数，建线程之后才查找 `JNI_CreateJavaVM`，第 16 步已在 VM 中解析参数，第 17 步又首次跨入 VM。对本例的 Linux 启动器，可将关键动作画成下列顺序。

1. 启动器先处理选择 VM 所需的选项。`LoadJavaVM` 装入 libjvm 并用 `dlsym` 取得创建 VM 的函数指针。
2. `ParseArguments` 解析启动参数，`JVMInit` 通常安排新线程执行 `JavaMain`。
3. `InitializeJVM` 通过函数指针调用 `JNI_CreateJavaVM`，随后 HotSpot 解析自己的参数。

可对照 [libjli 主流程][launch]、[Unix 函数查找][lookup] 和 [VM 创建入口][create]。要把“拿到函数地址”和“实际调用”拆成两个事件。

**第 18–60 步**。[内存初始化帧](../js/steps/018-meminit.js#L114-L258) 先建 G1 堆、后建 CodeCache，随后又回到更早的系统调用。第 27、28、34 步分别引用 seq 117/120/123、405、64–70。[init.cpp][init] 中 `codeCache_init()` 早于负责建堆的 `universe_init()`。[thread.cpp][thread] 则在进入 `init_globals()` 前已创建 C++ 层的主 JavaThread。可以保留按子系统拆解的内容，明确标为回看。将第 60 步改成 Java 层 Thread 对象和已有主线程的关联，避免重复创建线程的印象。

**第 46–54 步**。[引导帧](../js/steps/046-bootstrap.js#L154-L247) 将共享归档和逐个解析 Object.class 串成单一路径。本次用 `-Xlog:class+load=info` 复跑，Object、String、Class 等均显示 `shared objects file`。建议分开画 CDS 命中和未命中，保留 class 文件解析作为展开说明。第 53 步还在加载 Class 之前就画出了 Object 的 Class 镜像，称其为首个堆对象。[vmClasses.cpp][mirrors] 明确在 Class 加载后才恢复或补齐这些镜像。

**第 67、86、107 步**。[第 67 步](../js/steps/046-bootstrap.js#L406) 将创建 PrintStream 归给 C++，实际由 [System.initPhase1][sysout] 在 Java 层创建并调用 `setOut0`。第 86 步把 [入口校验](../js/steps/068-runhello.js#L345-L351) 和执行合成了 `Method.invoke`。LauncherHelper 可以用反射检查 main，真正调用由 [JavaMain][main] 通过 `GetStaticMethodID` 和 `CallStaticVoidMethod` 完成。同步删除 [第 107 步](../js/steps/068-runhello.js#L591) 所说的额外反射帧，当前模型实际显示的峰值为三层。

### 2. 持锁状态必须服从“执行之前”

[第 96 步](../js/steps/068-runhello.js#L474) 把 PrintStream 本类分支描述为无锁。该分支仍会调用 `writeln(String)`。JDK 17 的 `javap -p -c java.io.PrintStream` 确认其中有 BCI 3 的 [monitorenter][enter] 和 BCI 52 的 [monitorexit][exit]。

| 步号 | 即将执行或正在讲解的动作 | 当前持锁标记 | 应显示 |
|---|---|---|---|
| [101](../js/steps/068-runhello.js#L523) | BCI 3，进入监视器之前 | 已持有 | 未持有 |
| 102 | 临界区内写出字符 | 已持有 | 已持有 |
| [103](../js/steps/068-runhello.js#L548) | BCI 52，退出监视器之前 | 未持有 | 仍持有 |
| 104 | 返回 println | writeln 帧已弹出 | 已释放 |

这里适合加一条连续四帧的状态断言。[V4](../js/verify.js#L507-L521) 能核对栈深与槽位，无法靠栈深识别锁所有权。多线程场景第 242→243、250→251 步已按正确时机更新，可作为对照。

### 3. 多态和 G1 内存布局

- **分派结论正确，槽号推导有误**。[第 141–142 步](../js/steps/132-s2-layout.js#L191-L209) 将 getClass、wait、notify 等 final 方法也计入 Object 的 11 个可覆写槽，再推出 area 在 11。HotSpot 的 [新增槽判断][vtable] 对 final 方法有明确限制，覆写已有方法可复用槽。此次 JDK 17 探针读到以 Shape 为接收类型的 area、describe、tag 索引依次为 5、6、7。不要把这组数字写成跨版本常量。第 [177](../js/steps/152-s2-run.js#L572) 和 [188](../js/steps/152-s2-run.js#L742) 步保留相同引用 #19、相同分派槽、不同接收者和目标即可。现有 [V11](../js/verify.js#L923-L941) 只验证相对关系，两个槽号一起写错也能过。
- **217 帧把两代对象放在同一个 G1 区域内**。例如第 211 步，LOCK 的偏移为 `0x80`，lambda 为 `0x1100`，两者都在首个 1 MiB 区域，却分别标成 old、young。见 [对象定义](../js/steps/198-s3-thread.js#L44-L52) 和 [G1 分区规则][g1]。若保留统一地址轴，按区域分开分配并检查 TLAB 边界。若只是演示对象身份，可以改用对象编号，避免示意偏移被理解成真实堆地址。
- **第 265 步丢更新算错**。两次自增同读 4、同写 5，顺序执行应到 6，这个例子只丢了 1 次更新。[原帧](../js/steps/234-s3-inter.js#L521) 写成丢了 2 次。


### 4. join、安全点与 GC

- [第 272 步](../js/steps/266-s3-join.js#L219-L235) 把 72 说成当前 PC。BCI 72 属于调用方 `Thread.join(long)` 的 wait 调用点，此时栈顶是 native 的 `Object.wait`。同帧文字还说 w2 正在 monitorexit，帧表已停在其后的 BCI 23。第 275 步将 `53: return` 写成已执行，276 步却继续使用 main 帧。建议将 275 收在“即将 return”。
- [第 278 步](../js/steps/276-s3-safep.js#L87-L91) 声称解释器靠每个槽的 tag 扫描引用，不按 BCI 定位。[frame.cpp][frame] 对解释帧查询 `InterpreterOopMap`，[oopMapCache.cpp][oopmap] 按方法和 BCI 匹配。还应区分 Java 层的 WAITING 和 VM 因安全点暂时停住的状态。
- **第 279 步的面板自相矛盾**。[帧数据](../js/steps/276-s3-safep.js#L101-L105) 给出 `gc.count=1`、2.1 ms 和用量下降 152 B。[合并层](../js/merge.js#L299-L309) 只点亮了 `changed.gc`，没有更新 `heap.gcCount`。[面板](../js/ui-jvm.js#L305-L311) 同时显示“本帧发生一次 GC”和“GC 0 次”。一次安全点不足以推断发生了回收，单份内存快照也推不出回收量。本地运行本例未记录 GC 暂停。建议演示根扫描时保持用量和计数不变，真要演示 GC，另附事件日志并使计数和动画读取同一事件。

### 5. JNI 边界

| 步号 | 需要校正的教学内容 | 依据 |
|---|---|---|
| [295](../js/steps/280-s4-load.js#L364-L365) | 将 JNI_OnLoad 的调用者改为 JDK 的本地库加载逻辑。先获取库句柄，再查找并调用可选钩子。RegisterNatives 也不限于这个钩子 | [NativeLibraries.c][loadlib]、[注册方法][register] |
| [302–315](../js/steps/298-s4-bind.js#L171-L173) | 第 302 步讲首次执行 invoke 才解析，随后 [310](../js/steps/298-s4-bind.js#L273) 已将 #7 置为 resolved，[312](../js/steps/312-s4-call.js#L122) 又回到 BCI 0。符号引用解析与本地实现绑定是两件事。若按本例的惰性路径讲，把绑定放在 BCI 4 的调用处，或明确将前段标为预览并隔离其状态 | [JVMS 方法解析][resolve]、[本地方法绑定][bind] |
| [305–306](../js/steps/298-s4-bind.js#L204-L215) | 内部名称中的路径分隔符 `/` 转为 `_`，下划线转为 `_1`，分号为 `_2`，左方括号为 `_3`。正确长名为 `Java_JniDemo_nativeUpper__Ljava_lang_String_2`。短名查不到才尝试长名，未重载也适用 | [JNI 名称规则][name]、[HotSpot 查找顺序][native] |
| [344–345](../js/steps/342-s4-return.js#L155-L174) | 当前先释放局部引用、解回 oop，后过 native 过渡检查。针对声称演示的 x86 解释器路径，应先展示 native_trans 检查和切回 Java，再说明句柄块复位与返回引用转换。不要把 HandleMark 与 JNI 局部引用表等同 | [x86 解释器返回路径][x86] |
| [351](../js/steps/342-s4-return.js#L266) | 退出码为 0、导出 JNI_OnUnload 均无法证明发生过回调。这个程序由应用类加载器加载，直接以进程结束收尾。把卸载钩子放到可回收自定义类加载器的条件分支 | [JNI 生命周期][unload]、[应用类加载器的处理][loader] |

### 6. 让“实测”能追溯到当前帧

- [merge.js 第 279 行](../js/merge.js#L279) 对 `evidence` 做累积合并。252 帧没有独立证据对象，其中 192 帧继承了旧命令，110 帧还标有“实测”。这些数字表示有错配风险的范围。已确认第 60 步解释线程栈时展示的是第 51 步统计 Object 的 native 方法数，第 141 步解释虚表时展示的是第 138 步的对象尺寸。证据默认应限当帧，确需复用时显式指向原步号，并注明命令能证明的那部分事实。
- 第 73、86、287 步分别出现 ClassLoader、LauncherHelper、Runtime 的“源码缺失”提示。[ui-code.js](../js/ui-code.js#L56-L64) 将 native 叙述帧也送入必需源码的分支。应补充对应的库字节码或在确实没有源码时使用符号视图。真正的字节码缺失仍应报错。
- 第 86 步还把 JVMS §5.4.5 标为方法句柄和方法解析，该节实际讲方法重写。当前检查只能证明章节号存在。引用应直达相关实现或规范条款。

## 桌面排版

### 直接打开链接时，右栏为什么会空白

在新标签打开 `index.html#step=247`，或从首页跳到第 247 步再刷新。此时“运行时数据区”已选中，图例也出现了，面板却是空的。点击已选中的标签就能恢复。逐一重新载入全部 352 个链接后，**280 个空白，全都指向运行时数据区**。另外 72 个链接显示了面板。

![第 247 步直接打开与从首页跳转的差异](assets/step-247-links.png)

[ui-tabs.js 第 27–65 行](../js/ui-tabs.js#L27-L65) 把 `current` 初始化成 `jvm`，同时将四个面板设为隐藏。[第 117 行](../js/ui-tabs.js#L117) 只在目标变化时才调用 `show`，于是首次目标恰为 `jvm` 时，四个面板仍然全隐藏。建议首次强制显示目标或把初始选中项设为空。再把视图选择移到读取几何尺寸之前，解决下文的连线问题。

### 说明栏优先让读者看到动作和结果

默认双列，100% 浏览器缩放，单元格为受影响帧数，每种尺寸共 352 帧。“未完整显示”包含“完全不可见”，均指初始位置，可以在说明区内滚动查看。这里测量的是“下一步”这一行。

| 桌面视口 | 完全不可见 | 未完整显示 | 第 247 步每线程列宽 | 临时实验后未完整显示 |
|---|---:|---:|---:|---:|
| 1280 × 720 | 295 | 350 | 75 px | 0 |
| 1366 × 768 | 270 | 348 | 81 px | 0 |
| 1440 × 900 | 259 | 342 | 86 px | 0 |
| 1920 × 1080 | 143 | 266 | 120 px | 0 |

[layout.css 第 75 行](../css/layout.css#L75) 将说明与图例统一固定为 68 px。[ui-code.js](../js/ui-code.js#L185-L197) 连续输出动作、原因、下一步和出处。建议把“这一步做什么”和“下一步”排在最前，较长的原理、出处与取证按需展开。临时实验把说明高度改为 `clamp(130px, 18vh, 184px)`，字号 12 px，行高 1.5，每步重置滚动位置。代价是减少部分代码可视高度，且长解释仍需滚动。1440 × 900 下第 247 步代码区可视高度从 613 px 降到 519 px。

![第 244 步的说明区实测对比](assets/step-244-note.png)

### 多线程对照和窄桌面窗口

- **第 247 步**。在 1440 × 900 下，线程私有区只分到右栏的 45%，再分给 w1、w2、main。线程名、PC、栈信息和当前帧头共 12 项都存在横向裁切。建议在多线程场景把线程对照放到整行，下方展示共享堆和方法区。先展示线程名、状态、BCI 与栈顶，栈基址和签名放在展开项。实验中每列从 86 px 增至 209 px。见 [panel-jvm.css](../css/panel-jvm.css#L18-L65)。
- **窄桌面窗口**。[1279 px 断点](../css/layout.css#L131-L135) 会改成上下排，但左右容器没有设置 `min-height: 0`，顶栏又拒绝换行。在 1200 × 800 下直接打开第 247 步，`#view` 只剩 2 px 高。1024 × 768 下全部 352 帧的自动跟随控件越界。建议保留桌面左右对照，控件分行，窄窗可切换单列代码。低于可用宽度时给出“请在桌面浏览器放大窗口或降低页面缩放”的提示，手机只需阅读提示和复制当前链接。
- **字号与对比**。主代码 12.5 px，面板 11.5 px，多处辅助信息只有 9.5–10 px。宜先精简常驻内容，再放大代码、说明和状态文字。241 帧的说明包含反引号或双星号，当前 `esc()` 处理后按原样显示。可以保留转义，只支持行内代码与强调两种格式。[theme.css](../css/theme.css#L21-L29) · [ui-code.js](../js/ui-code.js#L185-L197)
- **宽屏也会截断**。在 1920 × 1080 的第 92 步，“执行之前”提示内容宽 233 px，可用宽 123 px。状态条的 `.chip.view` 意外命中了通用 [`.view`](../css/layout.css#L73) 的伸缩和隐藏溢出规则。将面板规则限于 `#code` 和 `#view`，让提示整体换行。阶段条也要让当前阶段自动滚入视野，列切换按钮放在不会随标签滚走的位置。

![第 247 步多线程布局的现状和临时实验](assets/step-247-threads.png)

## 动画与操作反馈

| 复现方式 | 实际现象与原因 | 建议与验收 |
|---|---|---|
| 22→23、25→26、33→34 | [播放器](../js/player.js#L19-L35) 先渲染面板再切标签。[连线](../js/ui-maps.js#L210-L240) 在隐藏容器中读到 0 × 0，第 23 步路径起点 x 为 −90 | 先显示目标再测量。临时实验中第 23 步得到 669 × 1250 的 SVG。第 30、316 步默认看其他面板，手动切回地址空间时还需补绘。调整窗口大小时也要重算 |
| 25→26，切到附近窗口 | [地址空间](../js/ui-maps.js#L124-L147) 末尾仍把低端空洞算到地址 0，按局部比例放大。1440 × 900 的容器高 595 px，滚动高度达 33,554,432 px | 先把段裁到窗口内，低端空洞改为 `max(0, cursorHi - lo)`，低端刻度显示 `lo`。实验后第 26 步滚动高度 595 px。同时修正 [第 174 行附近](../js/ui-maps.js#L172-L178) 十进制 MiB 数值带 `0x` 的标注 |
| 101→102、349→350，停留约 400 ms | [逐字打印](../js/ui-term.js#L118-L145) 每次添加光标类却没清除上一格，分别留下 13 和 20 个闪烁光标，下一次重绘才恢复 | 记录上一个光标单元格，移动前只删其 `cur`，保留错误样式。实验后均为 1 个 |
| 91→92、89→90、246→247 | [栈动画](../js/ui-jvm.js#L252-L282) 给整栈统一加类。91→92 只新压入 String，两格都在动。89→90 弹空后无元素可播。每次重建 DOM 又让 [所有栈帧](../css/panel-jvm.css#L53-L55) 重新展开 | 用线程和调用深度定位栈帧，只动画真实变化项。出栈短暂保留离场副本。回退、跳步不播放正向压栈。4× 时帧间隔 175 ms，缩短或取消 240 ms 的展开效果。保留减少动态效果选项 |
| 第 92 步按 E 或点顶栏取证 | [两个入口](../js/player.js#L108) 只切换 [抽屉状态](../js/ui-term.js#L95-L102)，用户仍留在 JVM 面板，看不到任何变化 | 共用说明区的打开逻辑，先显示控制台，再展开抽屉。查看取证时暂停自动切换。速度、跟随和标签改用可聚焦控件 |
| 自动播放到 109、197、279 | [自动播放](../js/player.js#L43-L74) 在场景边界停止，“自动执行”仍可点，重按后原地停止。第 109 步正文已写退出，控制台仍称进程在跑 | 保留场景边界暂停，按钮明确变为重播或进入下一场景。按每个场景的实际结束语义显示“已退出”或“演示结束” |

自动跟随在顺序浏览中切换面板 52 次。建议保留跟随功能，给出一键固定视图和未读提示。事件强调优先用于锁所有者变化、动态分派目标和 JNI 边界。首次阅读可以在这些位置自动停顿，让读者有时间核对前后状态。


## 验证范围与复跑

- **应用数据**。在项目目录运行 `node --test test/merge.test.mjs`，22 项通过。运行 `node tools/check-cites.mjs`，402 处引用未发现不存在的章节号。在独立目录按 `jvm-animation` 原名复制后运行 `node tools/check.mjs`，352 帧、12 组、0 失败。原脚本 [第 11–13 行](../tools/check.mjs#L11-L13) 向上两级再拼目录名，建议直接从脚本相对位置找到项目根，避免改名后读错目录。V12 只测状态重建，不含浏览器布局或绘制耗时。
- **JDK**。在 macOS arm64 使用临时的 Zulu OpenJDK 17.0.21.1.1，以项目的四个 VM 参数运行四个程序，JNI 本地库由 clang 编译。重新编译所得 8 个应用类的大小、168 条指令的 BCI、操作码及操作数均与项目数据一致，四组标准输出相符。HotSpot 实现另核对了 OpenJDK 17.0.19+10 源码。未在原始 Linux x86_64 17.0.20+8 环境重采地址、NMT、系统调用或寄存器实值。
- **专项实测**。用 `-Xlog:class+load=info` 观察 Hello，用 `-Xlog:gc*,safepoint` 观察 Multi。分派探针通过 `MethodHandles.lookup().findVirtual` 及 JDK 17 内部 `getMemberVMInfo` 读取 Shape 的方法索引。临时重载样例经 `javac -h` 生成长名，原始未重载 Java 程序配只导出 nativeUpper 长名的临时库仍成功输出。给 C 示例的加载、卸载和两个业务入口加打印，三次均观察到加载和两个业务入口，未观察到卸载回调。
- **浏览器**。Chromium 160，macOS，通过本地 HTTP 逐一重新加载 352 个步号。在 1024、1200、1280、1366、1440、1920 六种 CSS 宽度各顺序渲染 352 帧。测量几何时开启减少动态效果，测试播放、逐字打印和 CSS 动画时恢复正常动效。未做 Windows 双击打开、Safari 和 Firefox 实测。
- **临时实验结果**。重复上述逐链接检查，右栏空白由 280 降至 0。六种宽度均能看到完整“下一步”。实验未解决所有源码缺失、长行、手动切回面板时的重绘和教学逻辑问题。实验仅验证改动方向。

### 建议增加的最小回归集

1. 对每个步号分别从新页面进入、从首页跳转、退一步再前进。核对选中标签与可见面板一致，并比较同一帧的 PC、锁、输出、解释和取证。
2. 对所有帧按 `floor((对象地址 - 堆基址) / regionSize)` 分组，检查同帧同一区域的代别一致。对新增 GC 事件核对前后计数。对接收者变化校验实际目标，不把示意槽号当作规范。
3. 以 1280 × 720 和 1920 × 1080 为两端，另测 125% 缩放。覆盖 22→23、25→26、89→90、91→92、101→104、246→247、349→350，分别验连线、滚动范围、压栈和出栈、持锁、线程对照和唯一光标。

[launch]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/share/native/libjli/java.c/#L295
[lookup]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/unix/native/libjli/java_md.c/#L548
[create]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/share/native/libjli/java.c/#L1463
[init]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/runtime/init.cpp/#L119
[thread]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/runtime/thread.cpp/#L2837
[mirrors]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/classfile/vmClasses.cpp/#L141
[sysout]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/share/classes/java/lang/System.java/#L2133
[main]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/share/native/libjli/java.c/#L542
[vtable]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/oops/klassVtable.cpp/#L647
[frame]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/runtime/frame.cpp/#L895
[oopmap]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/interpreter/oopMapCache.cpp/#L518
[loadlib]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/share/native/libjava/NativeLibraries.c/#L131
[native]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/share/prims/nativeLookup.cpp/#L359
[x86]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/hotspot/cpu/x86/templateInterpreterGenerator_x86.cpp/#L1043
[loader]: https://sources.debian.org/src/openjdk-17/17.0.19%2B10-1~deb12u2/src/java.base/share/classes/jdk/internal/loader/NativeLibraries.java/#L235
[enter]: https://docs.oracle.com/javase/specs/jvms/se17/html/jvms-6.html#jvms-6.5.monitorenter
[exit]: https://docs.oracle.com/javase/specs/jvms/se17/html/jvms-6.html#jvms-6.5.monitorexit
[resolve]: https://docs.oracle.com/javase/specs/jvms/se17/html/jvms-5.html#jvms-5.4.3.3
[bind]: https://docs.oracle.com/javase/specs/jvms/se17/html/jvms-5.html#jvms-5.6
[name]: https://docs.oracle.com/en/java/javase/17/docs/specs/jni/design.html#resolving-native-method-names
[unload]: https://docs.oracle.com/en/java/javase/17/docs/specs/jni/invocation.html#jni_onunload
[register]: https://docs.oracle.com/en/java/javase/17/docs/specs/jni/functions.html#registernatives
[g1]: https://docs.oracle.com/en/java/javase/17/gctuning/garbage-first-g1-garbage-collector1.html
