#!/bin/zsh
# 构建标准的 macOS 拖拽安装镜像：打开 DMG 后把 myShot 拖到「应用程序」。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(python3 -c 'import json;print(json.load(open("package.json"))["version"])')"
ARCH="$(uname -m)"
APP="$ROOT/dist/myShot-build.app"
OUT="$ROOT/dist/myShot-${VERSION}-macOS-${ARCH}.dmg"

msg() { printf '\033[1;34m▸\033[0m %s\n' "$1"; }

echo "▸ 构建应用包"
./scripts/build-app.sh

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/myShot"
ditto "$APP" "$STAGE/myShot/myShot.app"
ln -s /Applications "$STAGE/myShot/Applications"

msg "生成 DMG：$OUT"
rm -f "$OUT"
hdiutil create -volname "myShot ${VERSION}" -srcfolder "$STAGE/myShot" -ov -format UDZO "$OUT" >/dev/null
codesign --force --sign - "$OUT" 2>&1 | grep -v 'replacing existing signature' || true

# 保留安装后的常规体验：只留下 DMG，不在项目里再留一个可被 Spotlight 搜出的 .app。
rm -rf "$APP"
echo "  $OUT"
echo "  SHA-256: $(shasum -a 256 "$OUT" | awk '{print $1}')"
