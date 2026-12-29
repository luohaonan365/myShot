#!/bin/zsh
# 把 Electron 运行时 + 本项目源码组装成一个独立的 macOS 应用包
# 产物：dist/myShot.app  （双击即用，无需终端）
# 用法：
#   scripts/build-app.sh            只构建到 dist/（产物名带 -build，避免和已安装的同名副本混淆）
#   scripts/build-app.sh --install  构建后覆盖安装到 /Applications
#   scripts/build-app.sh --install --reset-tcc
#                                   安装后清掉本 bundle id 的屏幕录制授权记录，
#                                   让系统重新弹一次干净的授权（重建后必须重授时用）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

APP_NAME="myShot"
BUNDLE_ID="cn.myshot.app"
VERSION="$(python3 -c 'import json;print(json.load(open("package.json"))["version"])')"
SRC_APP="$ROOT/node_modules/electron/dist/Electron.app"
OUT_DIR="$ROOT/dist"
# 构建产物用 -build 后缀：早先 dist 里也叫「myShot.app」，
# 结果系统里同时存在两个同名应用，权限/Spotlight 都会认错对象
APP="$OUT_DIR/${APP_NAME}-build.app"

msg() { printf '\033[1;34m▸\033[0m %s\n' "$1"; }

if [ ! -d "$SRC_APP" ]; then
  echo "缺少 Electron 运行时（node_modules/electron/dist）。先执行："
  echo "  ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install"
  exit 1
fi

msg "清理旧产物"
rm -rf "$APP"
mkdir -p "$OUT_DIR"

msg "复制 Electron 运行时"
# default_app.asar 会被本项目替换，且该文件在 macOS 26+ 上复制会被文件代理拒绝，直接跳过
rsync -a --exclude 'Contents/Resources/default_app.asar' "$SRC_APP/" "$APP/"

msg "重命名可执行文件"
mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/myShot"

msg "放入应用代码"
APP_RES="$APP/Contents/Resources/app"
mkdir -p "$APP_RES"
rsync -a \
  --exclude 'node_modules' --exclude 'dist' --exclude '.git' \
  --exclude '.DS_Store' --exclude '.workbuddy' \
  "$ROOT/package.json" "$ROOT/src" "$ROOT/bin" "$APP_RES/"
rm -f "$APP/Contents/Resources/default_app.asar" 2>/dev/null || true

msg "生成应用图标"
ICONSET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET"
for spec in "16 icon_16x16" "32 icon_16x16@2x" "32 icon_32x32" "64 icon_32x32@2x" \
            "128 icon_128x128" "256 icon_128x128@2x" "256 icon_256x256" "512 icon_256x256@2x" \
            "512 icon_512x512" "1024 icon_512x512@2x"; do
  size="${spec%% *}"; name="${spec##* }"
  sips -z "$size" "$size" "$ROOT/src/assets/appicon.png" --out "$ICONSET/$name.png" >/dev/null 2>&1
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$(dirname "$ICONSET")"

msg "改写 Info.plist"
python3 - "$APP/Contents/Info.plist" "$APP_NAME" "$BUNDLE_ID" "$VERSION" <<'PY'
import plistlib, sys
plist_path, app_name, bundle_id, version = sys.argv[1:5]
with open(plist_path, 'rb') as f:
    p = plistlib.load(f)

p.update({
    'CFBundleExecutable': 'myShot',
    'CFBundleIdentifier': bundle_id,
    'CFBundleName': app_name,
    'CFBundleDisplayName': app_name,
    'CFBundleShortVersionString': version,
    'CFBundleVersion': '1',
    'CFBundleIconFile': 'AppIcon',
    'CFBundleTypeIconFile': 'AppIcon',
    'LSApplicationCategoryType': 'public.app-category.productivity',
    'LSMinimumSystemVersion': '11.0',
    # 菜单栏应用：无 Dock 图标、不参与 ⌘Tab，与 通用视觉规范 一致
    'LSUIElement': True,
    'NSHighResolutionCapable': True,
    'NSMicrophoneUsageDescription': f'{app_name} 需要访问麦克风来录制声音。',
    'NSCameraUsageDescription': f'{app_name} 需要访问摄像头来拍摄画面。',
    'NSAppleEventsUsageDescription': f'{app_name} 需要控制其它应用来完成「保存并打开」。',
    # 允许直接打开 png/jpg 以便从访达拖图进来编辑
    'CFBundleDocumentTypes': [{
        'CFBundleTypeName': 'Image',
        'CFBundleTypeRole': 'Editor',
        'LSHandlerRank': 'Alternate',
        'LSItemContentTypes': ['public.png', 'public.jpeg', 'public.tiff'],
    }],
})
p.pop('ElectronAsarIntegrity', None)
p.pop('NSMainNibFile', None)

with open(plist_path, 'wb') as f:
    plistlib.dump(p, f)
PY

msg "签名（ad-hoc + 固定 designated requirement）"
xattr -cr "$APP"
# 分两步签，顺序不能反：
#   1) --deep 把内嵌的 Frameworks / Helper 全部签一遍（普通 ad-hoc）
#   2) 只对主 bundle 重签，附上只认 bundle id 的 designated requirement
# 直接 `--deep -r=...` 会把自定义 DR 也套到嵌套组件上，导致
# "nested code is modified or invalid" —— 签名无效，系统就永远不会真正记住授权。
codesign --force --deep --sign - "$APP" 2>&1 \
  | grep -v 'replacing existing signature' || true
codesign --force --sign - \
  -r='designated => identifier "cn.myshot.app"' "$APP" 2>&1 \
  | grep -v 'replacing existing signature' || true

if codesign --verify --deep --strict "$APP"; then
  echo "  签名校验通过"
else
  echo "  ⚠ 签名校验未通过（授权可能无法持久化）"
fi
echo "  designated requirement: $(codesign -d -r- "$APP" 2>&1 | tail -1)"

msg "构建完成：$APP"
du -sh "$APP" | awk '{print "  体积 "$1}'

if [ "${1:-}" = "--install" ]; then
  DEST="/Applications/$APP_NAME.app"
  msg "安装到 /Applications"
  rm -rf "$DEST"
  cp -R "$APP" "$DEST"
  xattr -cr "$DEST"
  # 不要再重签：cp -R 会保留签名，重签反而把上面设置的
  # designated requirement 覆盖回 cdhash，授权又会随重建失效
  echo "  已安装：$DEST"
  echo "  首次启动请从「访达 › 应用程序」双击，之后可用聚焦（⌘空格）搜「$APP_NAME」打开。"
  # 装完就把构建产物删掉：留一份同名 app 在项目里，
  # Spotlight 会搜出两个「myShot」，用户根本分不清该开哪个
  rm -rf "$APP"
  echo "  已清理构建产物（系统里只保留 /Applications 这一份）"
fi

if [ "${2:-}" = "--reset-tcc" ] || [ "${1:-}" = "--reset-tcc" ]; then
  msg "重置屏幕录制授权记录"
  tccutil reset ScreenCapture cn.myshot.app >/dev/null 2>&1 \
    && echo "  已重置，下次启动会重新弹授权" \
    || echo "  重置失败（可手动执行：tccutil reset ScreenCapture cn.myshot.app）"
fi

# 让 dist 不参与 Spotlight 索引，避免搜出两个同名应用
touch "$OUT_DIR/.metadata_never_index" 2>/dev/null || true
