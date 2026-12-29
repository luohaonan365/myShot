# myShot 设计系统（macOS 桌面端）

## 1. 交付边界

- 平台：macOS 桌面端，Electron 33。
- 主题：跟随系统 `prefers-color-scheme`，浅色 / 深色双主题。
- 覆盖：截图选区 HUD、标注工具条、贴图窗口、OCR/翻译、录屏控制、历史记录、偏好设置、权限引导、快捷键设置、空/错/加载状态。
- 不包含：App 图标、菜单栏状态图标。两个图标保持独立设计。
- 统一语言：半透明材质、1px 细边框、12px 大圆角、低阴影、`#2F7CF6` 蓝色强调、紧凑工具条、低干扰浮层。

## 2. 页面清单

| 页面/窗口 | 文件 | 覆盖内容 | 主题 |
|---|---|---|---|
| 截图选区 HUD | `src/windows/overlay.html` + `overlay.css` | 十字准星、尺寸标签、选区操作栏、吸附/放大镜/窗口选择 | 深色浮层 + 强调色 |
| 标注工具条 | `src/windows/overlay.html` + `overlay.css` | 矩形/椭圆/箭头/画笔/文字/马赛克/高亮/序号/裁剪/撤销重做/保存/复制/贴图 | 深色浮层 + 强调色 |
| 贴图窗口 | `src/windows/pin.html` | 无边框、缩放、双击关闭、右键菜单、阴影、透明度 | 深色浮层 |
| OCR / 翻译 | `src/windows/ocr.html` | 识别状态、文本结果、复制/翻译/导出、空结果 | 跟随系统 |
| 录屏控制条 | `src/windows/record-bar.html` | 录制、暂停、麦克风、系统声、摄像头、按键、标注、停止/取消 | 深色浮层 |
| 录制标注 | `src/windows/record-annotate.html` | 箭头、画笔、矩形、颜色、清除、ESC 退出 | 深色浮层 |
| 历史记录/贴图库 | `src/windows/library.html` | 缩略图网格、时间/大小、复制/贴图/定位/删除、空状态 | 跟随系统 |
| 偏好设置 | `src/windows/prefs.html` | 通用、截图、标注、保存与动作、快捷键、关于 | 跟随系统 |
| 权限引导 | `src/windows/key-permission.html` | 输入监控权限、步骤说明、打开系统设置、重新检查 | 跟随系统 |
| 倒计时 | `src/windows/countdown.html` | 延时截图倒计时 | 深色浮层 |
| 按键浮层 | `src/windows/keyoverlay.html` | 键帽、按键数量/大小/停留时间 | 深色浮层 |
| 长截图 HUD | `src/windows/scroll-hud.html` | 帧数/高度、本帧增量、跳过计数、自动滚轮/取消/完成 | 深色浮层 |
| 长截图预览 | `src/windows/scroll-preview.html` | 拼接缩略图、尺寸、帧数、空状态 | 深色浮层 |
| 长截图选区 | `src/windows/scroll.html` | 选区、暗化蒙版、尺寸标签、提示 | 深色浮层 |
| 原始采集页 | `grabber.html` / `recorder.html` / `streamgrabber.html` | 隐藏渲染器，无可见 UI | 不适用 |

## 3. 设计 token

唯一代码来源：`src/windows/theme.css`；机器可读版本：`docs/design-system/tokens.json`。

| Token | 浅色 | 深色 |
|---|---|---|
| `--ms-bg` | `#F7F7F8` | `#1C1C1E` |
| `--ms-panel` | `rgba(255,255,255,.82)` | `rgba(44,44,46,.82)` |
| `--ms-field` | `rgba(255,255,255,.92)` | `rgba(58,58,60,.86)` |
| `--ms-text` | `#1D1D1F` | `#F5F5F7` |
| `--ms-sub` | `#6E6E73` | `#A1A1A6` |
| `--ms-line` | `rgba(0,0,0,.10)` | `rgba(255,255,255,.12)` |
| `--ms-accent` | `#2F7CF6` | `#2F7CF6` |
| `--ms-danger` | `#FF453A` | `#FF453A` |
| `--ms-success` | `#30D158` | `#30D158` |
| radius overlay/control/pin | `12 / 8 / 6px` | 同左 |
| shadow base | `0 8px 24px rgba(0,0,0,.18)` | `0 8px 24px rgba(0,0,0,.34)` |
| title / body / aux | `13/600 · 12/400 · 11/400` | 同左 |
| motion | `120–160ms cubic-bezier(.2,.8,.2,1)` | 同左 |

兼容别名 `--bg / --panel / --text / --sub / --line / --field / --accent / --hover / --sel` 会把旧窗口的内联变量接到新 token 上，避免一次性重写所有页面。

## 4. 组件规范

### 材质浮层

- 背景：`var(--ms-panel)` + `backdrop-filter: blur(18px) saturate(1.1)`。
- 边框：`1px solid var(--ms-line)`。
- 圆角：`var(--ms-radius-overlay)`（12px）。
- 阴影：`var(--ms-shadow)`；弹层用 `var(--ms-shadow-popover)`。
- 深色浮动工具条固定使用 `--ms-material-dark` / `--ms-material-dark-text`，保证在任意截图背景上可读。

### 按钮

- 高度 26–32px，内边距 0 10–14px，圆角 8px。
- 默认：`--ms-field` 背景 + `--ms-line` 边框；hover 用 `--ms-hover`；active 下压 0.5px。
- 主按钮：`--ms-accent` 背景、白字；hover `--ms-accent-hover`；disabled 40%。
- 图标按钮：32×32px，命中区不小于 28×28px；选中态蓝底白线；禁用态 40% 透明。

### 输入 / 选择

- 高度 26px，圆角 8px，背景 `--ms-field`。
- focus 边框 `--ms-accent` + 3px `--ms-accent-soft` 外环。
- 数字输入保留原生步进，宽度 70–96px。

### 开关

- 38×22px 胶囊；关闭态使用 32% 灰色；开启态 `--ms-accent`。
- 动画 160ms ease-out，滑块 18px。

### 工具条

- 32px 按钮 + 2–6px 间距；不换行、不弹跳；跟随选区边缘，优先在上方，空间不足自动翻到下方。
- 工具栏与选区之间留 6px，避免遮挡内容。

### 状态

- 空状态：`.ms-empty`，11–12px 次级文字，上下 56px 留白。
- 加载：`.ms-skeleton`，1.35s  shimmer；加载超过 300ms 才显示，避免闪烁。
- Toast：深色材质、圆角 8px、顶部 42px，1.8s 自动消失。
- 错误：使用 `--ms-danger` + 明确动作按钮，不静默失败。

### 图标

- 24px 设计网格；可见线宽 1.5px；圆角端点与连接。
- 选中态：蓝底白线；禁用态：40% 透明度。
- App 图标/状态栏图标不套用此规则。

## 5. 关键交互

1. **截图选区**：十字准星随鼠标；拖拽实时显示 `W × H`；边缘/窗口吸附；Esc 取消、Enter 确认；放大镜在光标附近，不遮挡选区。
2. **标注工具条**：选中工具蓝底；颜色/线宽 popover 从工具按钮下方展开；撤销/重做有禁用态；保存/复制/贴图固定在右侧。
3. **贴图**：出现 140ms 轻微缩放入场；悬停显示工具条；双击关闭；右键菜单键盘可操作；滚轮缩放，⌥+滚轮透明度。
4. **OCR**：识别中显示加载态；结果为空显示明确空态；复制成功按钮短暂变“已拷贝”；失败给重试，不吞错。
5. **录屏**：倒计时 3-2-1；录制红点呼吸；暂停变黄并显示“已暂停”；停止/取消二次确认只在有内容时出现。
6. **历史记录**：空态引导去截图；卡片 hover 显示操作；删除二次确认；搜索/时间分组保留。
7. **偏好设置**：左侧 168px 导航；内容区 12px 圆角分组；开关/输入即时保存；快捷键冲突红框 + 原因；Esc 关闭窗口。
8. **权限引导**：步骤编号 + 系统设置深链；授权成功绿色状态；失败给重启/重新检查；不静默失败。
9. **长截图浮层**：帧数/高度变化时数字轻跳；显示本帧增量与跳过帧；反滚时暂停并明确提示；完成按钮始终可见。
10. **键盘与焦点**：所有按钮可 Tab 聚焦；`focus-visible` 2px 蓝色外环；Esc/Enter 行为一致；弹层打开后焦点进入弹层，关闭后回到触发按钮。

## 6. 实现说明

- `theme.css` 已通过 `<link>` 注入全部窗口，并位于各窗口内联样式之后，因此 token 与覆盖规则生效。
- 兼容旧变量：`--bg/--panel/--text/--sub/--line/--field/--accent/--hover/--sel` 已映射到新 token。
- 深色浮层（截图/贴图/录屏/长截图/倒计时/按键）使用固定的 `--ms-material-dark`，不跟随浅色主题变白，保证在任意屏幕内容上可读。
- 静态/隐藏采集页（`grabber.html`、`recorder.html`、`streamgrabber.html`）无可见 UI，只加载 token 不影响采集。
- 主题切换使用系统 `prefers-color-scheme`，无需额外设置项。

## 7. 验收清单

- [ ] 浅色/深色下，面板材质、1px 边框、文字对比一致；无深色文字落在深色面板上。
- [ ] 所有浮层圆角 12px（贴图 6px、按钮/输入 8px）。
- [ ] 多屏 / Retina 下不模糊、不跳变；窗口移动时工具条不弹跳。
- [ ] 截图选区、标注工具条、长截图 HUD 在深色/浅色页面背景上均可读。
- [ ] 快捷键可改、冲突有提示、Esc/Enter 行为一致。
- [ ] 权限失败有明确引导，不静默失败。
- [ ] 工具条跟随选区无延迟、无遮挡；空间不足自动翻转。
- [ ] 空/错/加载状态齐全，键盘可完整操作。
- [ ] `npm test` 全绿；`--probe-prefs`、`--probe-window`、`--probe-annotate`、`--probe-scroll2` 通过。
- [ ] App 图标、状态栏图标单独验收，未套用 通用视觉规范 风格。

## 8. 验证命令

```bash
npm test
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron . --probe-prefs
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron . --probe-window
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron . --probe-annotate
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron . --probe-scroll2
```
