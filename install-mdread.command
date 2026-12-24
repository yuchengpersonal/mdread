#!/bin/bash
set -euo pipefail

folder="$(cd -- "$(dirname -- "$0")" && pwd -P)"
app="$folder/mdread.app"
if [[ $# -gt 1 ]]; then
  printf '%s\n' '用法：install-mdread.command [目标 mdread.app 路径]' >&2
  exit 2
fi
target="${1:-/Applications/mdread.app}"
if [[ ! -x "$app/Contents/MacOS/mdread" ||
      "$(/usr/libexec/PlistBuddy -c 'Print :MDReadUpdateInstaller' "$app/Contents/Info.plist" 2>/dev/null)" != true ]]; then
  printf '%s\n' '请把此命令和新版 mdread.app 放在同一目录。' >&2
  exit 1
fi
/usr/bin/codesign --verify --deep --strict "$app"
exec "$app/Contents/MacOS/mdread" --install-update "$target"
