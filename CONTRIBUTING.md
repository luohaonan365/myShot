# 参与贡献

这是一个 macOS 菜单栏截图与录屏应用（Electron 33 + 少量 Swift 原生工具）。
先读 `README.md` 与 `QUICKSTART.md`。

## 环境

- macOS（Apple Silicon）；Xcode Command Line Tools（编译 `tools/*.swift` 用）
- Node.js 20+；`npm install` 若卡在 Electron 二进制下载，用镜像：

```bash
ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" npm install
```

## 改之前

1. 先看 README、相关代码和已有 issue，确认这件事在不在范围内。
2. 行为类改动先开 issue（用仓库的 issue 模板），写清「现状、期望和怎么验证」。
3. 涉及行为的判断，标清依据：**实测**（自己跑出来的截图/录屏/像素值）> **代码定位** > **官方文档/偏好文件** > **推断**。不要把推测写成结论。

## 验证

提交前至少跑一遍：

```bash
npm test                  # 静态自检：语法 / IPC 通道对齐 / 重复函数 / bin 工具
```

改了具体功能，再跑对应的运行时探针（清单见 README「自检」一节），例如：

```bash
npx electron . --probe-live     # 抓屏 → 拖拽 → 标注 → 导出 → OCR 回读
npx electron . --probe-match    # 长截图拼接：帧数与总高度
npx electron . --probe-cross    # 准星：线宽/颜色/是否压暗底图
```

**以实际运行结果为准**：只说「代码看起来对」不算验证。涉及界面像素的改动，请给出数值（颜色、尺寸、位置）和测量方法。

## 提交

- 一次提交只做一件事；信息用 `type: 摘要`（`feat` / `fix` / `perf` / `docs` / `test` / `chore`），中文摘要即可。
- 关联 issue 时在正文写 `Closes #12` 或 `Part of #1`。
- 不要提交 `node_modules/`、`dist/`、日志与个人截图；构建产物用 `./scripts/build-app.sh` 生成。

## 许可

提交即表示同意以仓库的 MIT 许可证发布你的贡献。请注意：本项目是独立开发，**不接受**从其他产品反编译、提取或转储的代码与美术资源。
