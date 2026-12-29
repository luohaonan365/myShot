# myShot

[![CI](https://github.com/luohaonan365/myShot/actions/workflows/ci.yml/badge.svg)](https://github.com/luohaonan365/myShot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: macOS](https://img.shields.io/badge/platform-macOS%2013%2B-lightgrey.svg)
![Electron](https://img.shields.io/badge/electron-33-47848F.svg)

macOS 菜单栏截图与录屏工具：区域/窗口/全屏/上次区域/预设尺寸/延时截图、11 种内联标注、贴图浮窗、贴图库、OCR（含二维码优先）、取色（四色域+自定义模板）、滚动长截图、带壳截图、录屏/录音（含录制标注、点击涟漪、按键浮层、摄像头浮层）、16 项全局快捷键与完整偏好设置。

常驻菜单栏、无 Dock 图标；构建产物是标准的 `.app`，双击即用。

| 文档 | 内容 |
| --- | --- |
| [`QUICKSTART.md`](QUICKSTART.md) | 上手手册：授权、快捷键冲突、五个常用流程 |
| [`docs/02-实现方案.md`](docs/02-实现方案.md) | 技术选型、架构、关键算法与行为核对 |
| [`docs/03-界面与交互设计.md`](docs/03-界面与交互设计.md) | 设计 token、各界面结构与尺寸、状态流转 |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | 开发环境、验证方式、提交约定 |

## 主要功能

- **截图**：区域 / 窗口（悬停高亮）/ 全屏 / 上次区域 / 预设尺寸 / 延时；1px 蓝色选框 + 全屏十字准星 + 放大镜取色。
- **标注**：矩形、椭圆、直线、箭头、曲线箭头、画笔、马赛克（像素/毛玻璃，大小与不透明度可调）、高亮、文字、序号、放大镜；撤销/重做、元素级不透明度、选区宽高比锁定。
- **长截图**：选区旁实时预览整图；手动滚动或「自动滚轮」；重叠匹配 + Vision 旁证 + 待定帧确认（拒绝动画中间帧造成的重影）。反向滚动时会按全局滚轮方向暂停拼接、跳过反滚帧；继续向下滚动时从上次拼接的底部继续采集，避免倒序/重复。
- **贴图**：浮窗拖拽/缩放/调透明度、右键菜单、贴图库、全部隐藏/显示。
- **OCR 与翻译**：本机 Vision OCR（二维码优先）；翻译走浏览器必应。
- **录屏与录音**：区域/全屏录制、暂停、烧录式标注、光标高亮、鼠标点击涟漪、按键浮层、摄像头浮层；内置 ffmpeg 转 MP4。
- **带壳截图**：18 种机型的矢量外壳（Mac / iPhone / iPad），可切换对比。
- **系统集成**：16 项全局快捷键、托盘菜单、登录时启动、ad-hoc 签名、`LSUIElement` 菜单栏常驻。

<img src="docs/screenshots/overlay-live.png" width="820" alt="截图遮罩：暗化背景、1px 蓝框、十字准星、底部深色工具条">

界面实际渲染见 `docs/screenshots/`（本机真实运行截图，非设计稿）。

## 安装与运行

### 从 Release 安装（普通用户）

当前 Release 提供 Apple Silicon（arm64）构建，适用于 macOS 13 及以上。

1. 到 [Releases](https://github.com/luohaonan365/myShot/releases) 下载 `myShot-<版本>-macOS-arm64.dmg` 和 `myShot-<版本>-macOS-arm64.dmg.sha256`。
2. 把两个文件放在同一目录，先校验文件（以下以 1.0.0 为例）：

```bash
cd ~/Downloads
shasum -a 256 -c myShot-1.0.0-macOS-arm64.dmg.sha256
```

3. 双击打开 `myShot-1.0.0-macOS-arm64.dmg`，把 **myShot** 拖进里面的「应用程序」快捷方式，然后推出磁盘镜像。
4. 首次打开如果 macOS 提示「无法验证开发者」：在「系统设置 › 隐私与安全性」里按提示允许；如果找不到「仍要打开」入口，可以在终端移除下载隔离属性后再打开：

```bash
xattr -dr com.apple.quarantine /Applications/myShot.app
open -na /Applications/myShot.app
```

5. 首次启动会弹出「“myShot.app”想要录制此电脑的屏幕和音频」。点「打开系统设置」，在「隐私与安全性 › 录屏与系统录音」（旧版系统叫「屏幕录制」）里打开 **myShot.app** 的开关，然后退出并重新打开应用。完成后按 `⌥A` 应能看到截图遮罩。

装好后常驻菜单栏（右上角取景框图标），无 Dock 图标、不占 ⌘Tab，退出用菜单栏里的「退出 myShot」。
偏好设置和贴图库存在 `~/Library/Application Support/myshot/`，与源码运行共用同一份数据。

### 从源码构建（开发）

需要 Node.js 20+ 与 macOS（Apple Silicon）。构建并安装（只需做一次，或改动代码后重做）：

```bash
./scripts/build-app.sh --install     # 或 npm run install-app
```

构建并安装完成后，在「访达 › 应用程序」里双击 **myShot**，或按 ⌘空格 搜「myShot」回车。
制作发布用 DMG：`npm run build:dmg`（产物在 `dist/`）。

开发调试才用命令行：

```bash
npm install          # 若 Electron 二进制下载失败，见下方"国内网络"
npm start            # 源码运行，改动即时生效
```

第一次用先看 `QUICKSTART.md`（安装、授权屏幕录制、处理快捷键冲突、五个常用流程）。

国内网络下载 Electron 二进制走镜像：

```bash
ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" npm install
```

## 重新构建

改完代码后重新打包，覆盖已安装的版本：

```bash
./scripts/build-app.sh --install
```

只产出到 `dist/` 不覆盖安装：`./scripts/build-app.sh`。
生成发布用 DMG：`npm run build:dmg`。

构建做的事：复制 Electron 运行时 → 改可执行名 → 放入 `src/ bin/ package.json` → 生成 `.icns` → 改写 `Info.plist`（Bundle ID `cn.myshot.app`、`LSUIElement=true` 即菜单栏应用）→ ad-hoc 签名。

## 快捷键

| 快捷键 | 功能 | 快捷键 | 功能 |
| --- | --- | --- | --- |
| ⌥A | 区域截图 | ⌥L | 长截图 |
| ⌥Z | 窗口截图 | ⌥R | 带壳截图 |
| ⌥Q | 快速截图 | ⌥W | 开始/停止录屏 |
| ⌥X | 上次区域 | ⌥P | 暂停/继续录屏 |
| ⌥G | 预设尺寸 | ⌥B | 录制标注 |
| ⌥D | 延时截图 | ⌥E | 开始录音 |
| ⌥O | OCR 文字识别 | ⌥H | 隐藏/显示全部贴图 |
| ⌥T | 截图翻译 | ⌥F | 贴图库 |
| ⌘, | 偏好设置 | ⌥S | 剪切板图片贴图 |

全部快捷键可在「偏好设置 › 快捷键」里重设。

注意：如果这些组合键已被其他应用占用，本应用的注册会失败（偏好设置里标红）。请退出占用应用，或改键。

## 操作速查

截图遮罩内：

| 操作 | 效果 |
| --- | --- |
| 拖拽 | 框选区域 |
| 拖控制点 / 拖选区内部 | 调整尺寸 / 移动选区 |
| 方向键 / ⇧+方向键 | 选区位移 1px / 10px |
| F | 选中整屏 |
| 1–9、0 | 矩形、椭圆、直线、箭头、画笔、马赛克、高亮、文字、序号、放大镜 |
| ⇧ + 拖拽 | 正方形 / 正圆 / 45° 直线 |
| 滚轮 | 调线条粗细（选中元素时直接改该元素）；文字工具下调字号；⇧ 加速；选中元素后 ⌥+滚轮调不透明度（⇧⌥ 每次 10%） |
| Enter / ⌘C / 双击选区 | 复制到剪贴板并退出 |
| ⌘S / ⇧⌘S | 保存 / 另存为 |
| 点击已有标注 | 选中 → 拖动移动、Delete 删除、方向键微调 |
| ⌘Z / ⇧⌘Z | 撤销 / 重做（覆盖新增、删除、清空、移动、改文字） |
| Q | 清空标注 |
| ESC / 右键 | 退出 |

贴图库：缩略图完整不裁切，卡片显示时间与体积；删除需点两次确认，文件进废纸篓可恢复。

贴图浮窗：拖动移动、滚轮缩放（显示当前百分比）、⌥+滚轮调不透明度、悬停右上角出现复制/保存/关闭、双击关闭、右键调不透明度（当前档位打勾）与「仅当前桌面」「关闭全部贴图」。

录屏：⌥W 全屏开始/停止，托盘「区域录屏…」先选区再录；⌥P 暂停、⌥B 标注；控制条会显示「准备中 / 已暂停 / 保存中」，保存中按钮自动禁用；录制时光标带圆环高亮（可关）。

长截图：HUD 实时显示「帧数 · 总高度」「本帧 +N px」「已跳过 N 帧」，只有一帧时「完成」是禁用的（拼接至少要有两帧）。
HUD 上还有「自动滚轮」按钮——由程序按固定步长发滚轮事件，每步之间留时间抓帧，比手动滚更稳；需要先给「辅助功能」授权，没授权会明确提示而不是静默失败。

## 目录

```
src/
  main.js              主进程：托盘、快捷键、采集、窗口调度、保存、OCR
  preload.js           contextBridge 白名单 API
  core/settings.js     偏好默认值与读写
  windows/overlay.*    选区 + 内联标注（核心）
  windows/pin.html     贴图浮窗
  windows/prefs.html   偏好设置（通用/截图/标注/保存/快捷键/关于）
  windows/library.html 贴图库
  windows/ocr.html     OCR 结果
  windows/countdown.html 延时倒计时
  windows/grabber.html 隐藏窗口采集器
  windows/scroll.html/scroll.js   长截图取景框与拼接引擎
  windows/scroll-hud.html         长截图 HUD（帧数/高度/完成）
  windows/scroll-preview.html     长截图实时预览面板（整图缩略）
  windows/recorder.html           隐藏录制器（桌面流 → canvas → MediaRecorder）
  windows/record-bar.html         录屏控制条
  windows/record-annotate.html    录制标注层（会烧录进画面）
  windows/streamgrabber.html      常驻屏幕流采集器
  assets/                         应用图标与菜单栏 template 图标
bin/grab               原生抓屏（由 tools/grab.swift 编译，常驻模式，直写帧文件）
bin/ocr                macOS Vision OCR 命令行（由 tools/ocr.swift 编译）
bin/wininfo            窗口 bounds 枚举（由 tools/wininfo.swift 编译，供光标下窗口高亮）
bin/scrollpost         自动滚轮事件投递（由 tools/scrollpost.swift 编译，长截图自动滚动）
bin/scrollmon          长截图期间监听全局滚轮方向（由 tools/scrollmon.m 编译）
bin/stitchoffset       长截图位移的 Vision 旁证（由 tools/stitchoffset.swift 编译）
bin/keytap             按键浮层的事件采集（由 tools/keytap.swift 编译）
bin/ffmpeg             arm64 静态构建，录屏转 MP4
tools/                 Swift 源码：swiftc -O tools/<x>.swift -o bin/<x>
scripts/build-app.sh   组装 .app 应用包（Electron 运行时 + 源码 + 图标 + 签名）
scripts/check.js       静态自检（npm test）：语法 / IPC 通道 / 重复函数 / bin 完整性
scripts/gen_appicon.py 生成 1024px 应用图标（纯标准库）
scripts/gen_trayicon.py 生成 22/44px 菜单栏 template 图标（与应用图标同一枚光圈）
scripts/dev-start.command  开发态双击启动（开终端跑源码，正式使用请用 .app）
docs/                  实现方案、界面设计、设计系统
.github/workflows/     CI：每次 push/PR 跑 npm test
QUICKSTART.md          上手手册（怎么启动、怎么用、存哪、常见问题）
dist/myShot.app        构建产物（git 忽略）
```

## 自检

`npm test` 是静态自检，几秒跑完、不需要启动 Electron：检查所有 JS 与 HTML 内联脚本的语法、preload 与主进程的 IPC 通道是否对齐、有没有复制粘贴留下的重复函数、`bin/` 下的工具是否齐全可执行。提交前先跑这个；CI 也跑它。

```bash
npm test
```

`--probe-*` 是运行时自检，会真实抓屏/录屏。结果落在 `$TMPDIR/myshot_probe`（不改动你的截图目录；`--probe-match` 退出时还会清理自己的临时目录）。跑之前先退出占用全局快捷键的应用。

**日常回归（改完优先跑这四条）**

| 探针 | 验证什么 |
| --- | --- |
| `--probe-live` | 真实抓屏 → 模拟拖拽 → 标注 → 导出 2x PNG → OCR 回读 |
| `--probe-window` | 窗口 bounds → 悬停高亮命中 → 点击采集，导出尺寸 = CSS × dpr |
| `--probe-match` | 长截图拼接：真实可滚动页面连滚 5 次，校验帧数与总高度 |
| `--probe-prefs` | 偏好设置：快捷键录制（`e.code` 映射）、数字项空值/越界夹取、新增开关写回主进程 |

**截图与遮罩**

| 探针 | 验证什么 |
| --- | --- |
| `--probe-shot` | 遮罩初始化负载：底图尺寸、`scale`、实时/冻结态切换 |
| `--probe-region` | 指定屏幕与矩形直接采集，核对返回尺寸 |
| `--probe-cross` | 十字准星：线宽 2 物理 px、颜色不偏、选区前不压暗底图 |
| `--probe-border` | 选框描边：画在选区外沿、1pt |
| `--probe-warm` | 遮罩窗口预热复用：连续两次截图，第二次状态是否干净 |
| `--probe-drag` | 拖拽/标注渲染耗时分布（中位/p90/max） |

**标注**

| 探针 | 验证什么 |
| --- | --- |
| `--probe-annotate` | 打开「标注最近一张」窗口，校验比例与工具条组成 |
| `--probe-pin-buttons` | 区域选区下三处「贴图」按钮：顶部栏 / 左侧竖条 / 底部工具条均能生成贴图窗 |
| `--probe-edit` | 文字/元素编辑与撤销重做的结果一致性 |
| `--probe-feel` | 手感回归：删除/移动/清空能否撤销重做、小选区控制点降级 |
| `--probe-opacity` | 元素级不透明度：⌥/⇧⌥+滚轮、普通滚轮、撤销与导出像素一致 |
| `--probe-mosaic` | 马赛克参数模型：默认值、大小 1–10、不透明度、像素/毛玻璃两种形态 |

**长截图**

| 探针 | 验证什么 |
| --- | --- |
| `--probe-scroll` | 框选 → 程序化滚动 → 拼接 → 落盘校验 |
| `--probe-scroll2` | 受控长页面（`SCROLL_STEP` / `SCROLL_GAP` 可调步长与间隔） |
| `--probe-scroll3` | 隔离抓帧，逐帧哈希对比，判断是否真的在滚动 |
| `--probe-scroll-fast` | 高速滚动回归：每帧都是新画面时不能只保留第一帧 |
| `--probe-scroll-reverse` | 反向滚动回归：合成帧下滚后回滚，校验拼接帧数与高度不变 |
| `--probe-scroll-real-reverse` | 真实页面下滚后反滚越过起点，校验拼接结果不增长 |
| `--probe-scroll-lifecycle` | 长截图退出：取景框清零，scroll.html 不进入预热池，下一次截图使用 overlay.html |
| `--probe-pair` | 用两张已保存的帧标定匹配器（期望 overlap 与真实位移一致） |
| `--probe-ghost` | 页面动画中间帧：验证「待定帧确认」拦得住重影与重复拼接 |
| `--probe-frameq` | 抓帧画质对比（screencapture vs 常驻屏幕流），输出 PSNR |

**录屏 / 录音 / 带壳**

| 探针 | 验证什么 |
| --- | --- |
| `--probe-record` | 录 3 秒 → 停止 → 校验 webm 头、转码后 mp4 可解码性与时长 |
| `--probe-record-start` | 从发起到真正开始录制的耗时（含控制条「准备中」反馈） |
| `--probe-recarea` | 区域录屏：先选区再开录的整条链路 |
| `--probe-keys` / `--probe-keys-record` | 按键浮层渲染；真实开录 + 注入按键 + 停录清理 |
| `--probe-camera` | 摄像头浮层：假摄像头 → 真实录制 → 抽帧与绿幕占比（`CAMERA_CORNER=rounded`、`CAMERA_TOGGLE=1`、`CAMERA_DENY=1`） |
| `--probe-gif` | GIF 导出链路（`GIF_SRC` 指源 mp4，`GIF_UI=1` 走真实进度窗，`GIF_CANCEL_MS` 测取消） |
| `--probe-shell` | 带壳截图：全部机型合成并落盘（`SHELL_W/H` 可切手机比例） |

**界面与性能**

| 探针 | 验证什么 |
| --- | --- |
| `--probe` | 渲染各窗口并截图到 `$TMPDIR/myshot_probe`（不触发真实采集） |
| `--probe-panels` | 面板渲染：贴图浮窗 / 录屏控制条 / 长截图 HUD |
| `--probe-menu` | 托盘菜单结构、快捷键标注与顺序 |
| `--probe-perf` | 分阶段延迟：抓屏 / 解码 / 绘制 / 触发→可交互 |
| `--probe-trigger` | 2.5 秒后触发一次采集，供外部录屏量响应延迟 |
| `--probe-dc` / `--probe-stream-perf` / `--probe-stream-fresh` / `--probe-liveframe` / `--probe-streamframe` / `--probe-bitmap` | 抓屏通道诊断：desktopCapturer、常驻屏幕流的新鲜度与吞吐、位图直传 |

最近一次 `--probe-live` 结果：屏幕 1680×1050@2x，抓取 3360×2100，框选 700×440，导出 1400×880，OCR 正确读回截图与标注文字。

## 性能

开发机实测（Apple Silicon，单屏 1680×1050 @2x，打包态 `/Applications/myShot.app`，多次取样取中位）：

| 路径 | 实测 | 测量方法 |
| --- | --- | --- |
| 按 ⌥A → 遮罩可交互 | 94–105 ms | 主进程埋点 `[perf] 阶段 显示(触发→可交互)` |
| 回车出图 → 剪贴板 | 29–40 ms | 埋点 `[perf] 阶段 出图` |
| 遮罩唤起时的抓屏段 | 52–66 ms（含写帧文件） | 埋点 `[perf] 阶段 抓屏` |

抓屏走常驻的原生进程（`tools/grab.swift` → `bin/grab`）：`CGDisplayCreateImage` 取原始位图 → 按显示色域（P3）写帧文件 → 渲染进程用自定义协议读取，避免 28MB 位图走 IPC。遮罩窗口在启动时预热，按键后只做「抓一帧 + 画一层」。

数值随机器与屏幕分辨率变化，不要当成硬指标；改动这两条路径后请用上面的埋点复测。

## 参与贡献

- 问题反馈与功能建议走 [Issues](https://github.com/luohaonan365/myShot/issues)（有模板）。
- 想动手改代码，先看 [`CONTRIBUTING.md`](CONTRIBUTING.md)：`npm test` 是提交前的门槛，功能改动还要跑对应的 `--probe-*` 探针，以实际运行结果为准。

## 已知限制

- 窗口截图（⌥Z）已做成「光标移到哪个窗口就高亮哪个，点击即截」，靠 `bin/wininfo`（CGWindowListCopyWindowInfo）拿窗口 bounds 与 `desktopCapturer` 的 source id 对齐。拿不到窗口信息时（权限未给）自动退回缩略图选择器。
- 长截图为手动滚动 + 重叠匹配：遇到等距重复布局（表格、纯色块）时可能提示「请放慢滚动速度」并跳过该帧，这是有意的保守策略，宁可少拼也不输出撕裂图。反向滚动产生的帧会被跳过，不会把上方内容追加到图尾；继续向下滚动即可从上次拼接的底部继续采集。
- 录屏默认输出 MP4（内置 ffmpeg 自动转码，`bin/ffmpeg` 为 arm64 静态构建，35MB）。想要原始文件可在偏好设置里勾「保留原始 webm」。
- 系统声音录制需要先装虚拟声卡（BlackHole 等），没装时只录麦克风并弹一次提示；录音输出 WAV。
- 翻译是把识别出的文字交给浏览器（必应翻译，国内可直连），不是应用内离线翻译。
- 带壳截图为 18 种机型的矢量外壳；6 个桌面机型与 4 个手机机型的归一化参数与对比见 `docs/screenshots/shell-compare-6.png`、`docs/screenshots/shell-compare-4.png`。
- 录制时支持光标位置高亮、鼠标点击涟漪、按键浮层和摄像头浮层。按键浮层需要「输入监控」授权：首次开启会弹出引导，按步骤在 系统设置 › 隐私与安全性 › 输入监控 中允许 myShot；未授权时录制继续，只是不显示按键。摄像头浮层首次开启会请求摄像头权限，拒绝或没有可用摄像头时录制继续，只是不显示浮层。
- 应用包为 ad-hoc 签名（无开发者证书）。签名会变，但 designated requirement 固定为 `identifier "cn.myshot.app"`；本机实测重建后「屏幕录制」授权不丢。若系统仍要求重新授权，用菜单「检查屏幕录制权限…」复查/重置。
- 本项目为独立开发，未使用第三方代码或美术资源。
