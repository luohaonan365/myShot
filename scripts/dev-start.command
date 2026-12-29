#!/bin/zsh
# 仅用于开发调试：源码模式启动，关掉这个终端窗口应用就退。
# 日常使用请双击 /Applications/myShot.app
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "未找到 node，请先安装 Node.js 18+（https://nodejs.org）"
  read -k1 "?按任意键关闭…"
  exit 1
fi

if [ ! -d node_modules/electron/dist ]; then
  echo "首次运行，正在安装依赖（约 100MB，请耐心等待）…"
  ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" npm install --no-audit --no-fund \
    || { echo "依赖安装失败，请检查网络"; read -k1 "?按任意键关闭…"; exit 1; }
fi

echo "启动中…菜单栏会出现一个取景框图标，本窗口保持打开即可"
npm start
