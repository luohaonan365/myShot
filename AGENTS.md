# AGENTS.md

给在本仓库工作的 AI agent 的约定。

## 本仓库速览

- 形态：macOS 菜单栏截图/录屏工具（Electron 33）。主进程 `src/main.js`，各窗口页面在 `src/windows/`，原生抓屏工具 `tools/grab.swift` 编译为 `bin/grab`。
- 常用命令：`npm start`（开发运行）、`npm test`（静态自检：语法 / IPC 通道对齐 / 重复顶层函数 / bin 完整性）、`npm run install-app`（构建并安装到 `/Applications/myShot.app`）。
- 自检探针：`--probe-live`、`--probe-window`、`--probe-match`、`--probe-cross`、`--probe-mosaic`、`--probe-prefs`、`--probe-annotate`、`--probe-warm`、`--probe-drag` 等，清单见 `README.md` 的「自检」一节。
- 改完以实测为准：先 `npm test` 全绿、相关探针通过，再 `npm run install-app`。

## Agent skills

### Issue tracker

GitHub Issues（`luohaonan365/myShot`），用 `gh` CLI 读写。See `docs/agents/issue-tracker.md`.

### Triage labels

五角色默认标签：`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`。See `docs/agents/triage-labels.md`.

### Domain docs

single-context。See `docs/agents/domain.md`.
