# JVM 运行动画交接记录

2026-12-29 · main · 基线 `96b205a` · **S0–S9 与桌面补测均已验收**。

## 1. 当前总目标与验收标准

保持 4 个场景、18 个阶段、352 个原步号和静态离线打开能力，确保每条链接显示正确面板，字节码、PC、栈、堆、锁与证据对应同一时刻，桌面可读且动效只标出真实变化。

## 2. 已完成改动清单

- S0　`loadFrames` 从当前项目加载脚本。纠正检查和生成工具本地路径，保留 WSL 独立采样路径。新增帧表反例与 Playwright 浏览器回归。
- S1–S2　`tabs.select/display/finish` 先显示再绘制，`maps.redraw/drawArc` 处理窗口、手动切回和缩放。`snapshot/apply` 按步替换证据，`resolve` 明确符号视图，`term.toggle` 统一取证并恢复原视图。
- S3–S6　修正启动、CDS、入口调用、持锁、具名槽与分区地址、join 和解释器根扫描、JNI 加载与两处惰性绑定、返回过渡及退出。`JVM.oldAddr/objectSlots/shapeSlots` 集中定义示意布局，V2、V4、V9、V11 加强校验。
- S7–S8　`noteOf/richText` 安全排版，`centerPhase` 保持当前阶段可见，线程对照占整行。`previousFrame` 按线程和调用深度匹配，`term.cursor` 保留一个光标，`player.animate/atEnd` 管理动效和重播。
- S9　更新 README、[分步验收记录](docs/jvm-desktop-fix-plan.md)和本文件。原始[审查](docs/jvm-desktop-review.md)及三张基线图保留。另存 `docs/assets/step-26-fixed.png`、`docs/assets/step-244-fixed.png`、`docs/assets/step-247-fixed.png`。
- 补测　`css/layout.css` 压缩窄窗和矮窗间距。`js/ui-code.js` 的 `positionRow` 与 ResizeObserver 按固定标题高度校正高亮行，保留手动滚动。`tools/check-desktop.mjs` 的 `layout` 与 `flows` 增加 900 × 500、BCI 行号、放大缩小、手动滚动与入栈后尺寸检查。`README.md` 修正三种引擎的 HTTP 命令，本文件与 `docs/jvm-desktop-fix-plan.md` 记录复测范围。

### 实现、样式、工具与文档

- `.gitignore`
- `README.md`
- `css/anim.css`
- `css/layout.css`
- `css/panel-code.css`
- `css/panel-jvm.css`
- `css/panel-maps.css`
- `css/panel-statusbar.css`
- `css/panel-term.css`
- `css/theme.css`
- `index.html`
- `js/data/scenes.js`
- `js/data/statusline.js`
- `js/merge.js`
- `js/player.js`
- `js/ui-code.js`
- `js/ui-jvm.js`
- `js/ui-maps.js`
- `js/ui-tabs.js`
- `js/ui-term.js`
- `js/verify.js`
- `test/merge.test.mjs`
- `tools/check-cites.mjs`
- `tools/check.mjs`
- `tools/extract-facts.mjs`
- `tools/extract-javap.mjs`
- `tools/extract-jni.mjs`
- `tools/facts-util.mjs`
- `HANDOFF.md`
- `docs/jvm-desktop-fix-plan.md`
- `test/frame-invariants.test.mjs`
- `tools/check-desktop.mjs`
- `tools/load-frames.mjs`

### 修改的阶段帧表

- `js/steps/000-launch.js`
- `js/steps/018-meminit.js`
- `js/steps/046-bootstrap.js`
- `js/steps/068-runhello.js`
- `js/steps/110-s2-load.js`
- `js/steps/132-s2-layout.js`
- `js/steps/152-s2-run.js`
- `js/steps/190-s2-end.js`
- `js/steps/198-s3-thread.js`
- `js/steps/212-s3-start.js`
- `js/steps/234-s3-inter.js`
- `js/steps/266-s3-join.js`
- `js/steps/276-s3-safep.js`
- `js/steps/280-s4-load.js`
- `js/steps/298-s4-bind.js`
- `js/steps/312-s4-call.js`
- `js/steps/328-s4-env.js`
- `js/steps/342-s4-return.js`

## 3. 已运行验证与真实结果

- `node --test test/merge.test.mjs test/frame-invariants.test.mjs` 36 项通过，0 失败、0 跳过。反例覆盖错误 BCI、错误持锁、区域边界和跨代混放。
- `node tools/check.mjs` 352 帧、12 组通过，V4 栈深反算 142 帧。改名副本也可运行。未修改 `facts.js` 与 `sources.js`。
- `node tools/check-cites.mjs` 381 处，0 个不存在的节号。`git diff --check` 通过。
- `node tools/check-desktop.mjs` 在 Chromium 本地文件和 HTTP、Firefox HTTP、WebKit HTTP 均通过。各自 352 步直接加载、跳转、回退重进，8 个视口逐步检查，另测 Chromium 实际 125% 缩放。原 280 个空面板、3 处源码错误、217 帧跨代混放均已清零。第 102、350 步各一个光标。
- Firefox 最初第 33 步 `page.goto: Timeout 5000ms exceeded`，分开设置导航与控件超时后全量通过。当前无已知失败。JDK 17 复跑结果与覆盖范围见[复测表](docs/jvm-desktop-fix-plan.md#正式复测环境)。
- 新增回归在修复前捕获 900 × 500 下 4 步说明不完整、7 步代码区过矮、14 步高亮行遮挡，以及 `resize-code` 的 `page.waitForFunction: Timeout 1500ms exceeded`。修复后 Chromium 本地与 HTTP、Firefox HTTP、WebKit HTTP 四组各 352 步、9 个视口、交互全部通过。
- Safari 27.3 应用在 HTTP 下通过 352 步直接加载、跳转、回退重进和 9 个视口检查。第 247 步的 9 次临时溢出均在入栈动效结束后消失。含中文、空格、`#`、`%` 的临时目录中，Safari 本地副本新载入 14 个链接并分批检查 352 步面板。三种 Playwright 引擎也在该路径通过 14 步链接与交互。详见[窗口边界与 Safari 补测](docs/jvm-desktop-fix-plan.md#窗口边界与-safari-补测)。

## 4. 未完成事项与下一步第一条指令

计划内修复和 Safari 补测已完成，无需重做。后续如需继续，先执行 `git status --short --branch -uall` 核对工作区与跟踪分支，再阅读 README 的自检方法。尚未覆盖 Windows 资源管理器双击。若有 Windows 桌面，双击 `index.html` 后定位到 `#step=247` 并刷新，核对三列线程，再检查第 92 步取证和返回。

## 5. 关键约束与已排雷结论

保留原始基线、分享链接与零构建运行。浏览器测试工具仅用于开发。必须用新文档测试冷启动，不能仅调用 goto。代码按 javac 默认编译的 class 对比体积，-g 会引入额外调试信息。WebKit 测试不等于 Safari 应用实测。本次未重采原始 Linux x86_64 的地址、寄存器、系统调用及 NMT 数据。不要手改生成物。
