#!/usr/bin/env bash
# Build a self-contained Apple Silicon mdread.app with a native WKWebView window.
set -euo pipefail

BUILD_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${BUILD_DIR}/.." && pwd)"
APP="${MDREAD_APP_OUTPUT:-${ROOT_DIR}/mdread.app}"
CACHE_DIR="${BUILD_DIR}/cache"
PYTHON_ARCHIVE="${MDREAD_PYTHON_ARCHIVE:-${CACHE_DIR}/cpython-3.11.16+20260901-aarch64-apple-darwin-install_only_stripped.tar.gz}"
PYTHON_URL='https://github.com/astral-sh/python-build-standalone/releases/download/20260901/cpython-3.11.16%2B20260901-aarch64-apple-darwin-install_only_stripped.tar.gz'
PYTHON_SHA256='768f05cf200273bbdda9a5955a5a6892a4b22f2a0b1e4b0a9160f5c7fce86816'

if [[ "$(uname -s)" != 'Darwin' || "$(uname -m)" != 'arm64' ]]; then
  echo '此脚本必须在 Apple Silicon Mac 上运行。' >&2
  exit 1
fi
for required in clang codesign curl python3 shasum tar; do
  command -v "${required}" >/dev/null || { echo "缺少构建工具：${required}" >&2; exit 1; }
done

mkdir -p "${CACHE_DIR}"
if [[ ! -f "${PYTHON_ARCHIVE}" ]]; then
  echo '下载官方 arm64 独立 Python 运行时…'
  curl -fL --retry 3 --max-time 300 "${PYTHON_URL}" -o "${PYTHON_ARCHIVE}.download"
  mv "${PYTHON_ARCHIVE}.download" "${PYTHON_ARCHIVE}"
fi
actual_sha="$(shasum -a 256 "${PYTHON_ARCHIVE}" | awk '{print $1}')"
if [[ "${actual_sha}" != "${PYTHON_SHA256}" ]]; then
  echo "Python 运行时 SHA-256 不匹配：${actual_sha}" >&2
  exit 1
fi

STAGE="$(mktemp -d "${ROOT_DIR}/.mdread-build.XXXXXX")"
OLD_APP=''
cleanup() {
  rm -rf "${STAGE}"
  if [[ -n "${OLD_APP}" && -d "${OLD_APP}" && ! -d "${APP}" ]]; then mv "${OLD_APP}" "${APP}"; fi
}
trap cleanup EXIT

mkdir -p "${STAGE}/extract"
tar -xzf "${PYTHON_ARCHIVE}" -C "${STAGE}/extract"
BUILD_APP="${STAGE}/mdread.app"
MACOS="${BUILD_APP}/Contents/MacOS"
RESOURCES="${BUILD_APP}/Contents/Resources"
mkdir -p "${MACOS}" "${RESOURCES}/Python/lib" "${RESOURCES}/mdread-root"

# The standalone interpreter is statically linked. PYTHONHOME points at the
# standard library in Resources, so no system or Homebrew Python is needed.
cp "${STAGE}/extract/python/bin/python3.11" "${MACOS}/python3.11"
cp -R "${STAGE}/extract/python/lib/python3.11" "${RESOURCES}/Python/lib/"
rm -rf "${RESOURCES}/Python/lib/python3.11/site-packages"

clang -arch arm64 -mmacosx-version-min=11.0 -fobjc-arc -O2 \
  -framework AppKit -framework CoreServices -framework Security -framework WebKit -framework PDFKit \
  "${BUILD_DIR}/mdread-native.m" "${BUILD_DIR}/mdread-install.m" -o "${MACOS}/mdread"
cp "${ROOT_DIR}/mdread.py" "${RESOURCES}/mdread-root/mdread.py"
cp "${ROOT_DIR}/LICENSE" "${ROOT_DIR}/THIRD_PARTY_NOTICES.md" "${RESOURCES}/mdread-root/"
cp -R "${ROOT_DIR}/view" "${RESOURCES}/mdread-root/view"
cp "${BUILD_DIR}/mdread.icns" "${RESOURCES}/mdread.icns"

python3 - "${BUILD_APP}/Contents/Info.plist" "${ROOT_DIR}/mdread.py" <<'PY'
import plistlib
import ast
import sys
from pathlib import Path

module = ast.parse(Path(sys.argv[2]).read_text(encoding="utf-8"))
version = next(ast.literal_eval(node.value) for node in module.body
               if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "VERSION" for t in node.targets))
markdown_type = 'net.daringfireball.markdown'

info = {
    'CFBundleDevelopmentRegion': 'zh_CN',
    'CFBundleDisplayName': 'mdread',
    'CFBundleExecutable': 'mdread',
    'CFBundleIconFile': 'mdread.icns',
    'CFBundleIdentifier': 'local.mdread.app',
    'CFBundleInfoDictionaryVersion': '6.0',
    'CFBundleName': 'mdread',
    'CFBundlePackageType': 'APPL',
    'CFBundleShortVersionString': version,
    'CFBundleVersion': version,
    'LSApplicationCategoryType': 'public.app-category.productivity',
    'LSMinimumSystemVersion': '11.0',
    'MDReadUpdateInstaller': True,
    'NSHighResolutionCapable': True,
    'UTImportedTypeDeclarations': [
        {
            'UTTypeIdentifier': markdown_type,
            'UTTypeDescription': 'Markdown document',
            'UTTypeConformsTo': ['public.utf8-plain-text'],
            'UTTypeTagSpecification': {
                'public.filename-extension': ['md', 'markdown', 'mkd', 'mkdn', 'mdown'],
                'public.mime-type': 'text/markdown',
            },
        },
    ],
    'CFBundleDocumentTypes': [
        {
            'CFBundleTypeName': 'Markdown 文档',
            'CFBundleTypeRole': 'Viewer',
            'LSHandlerRank': 'Default',
            'LSItemContentTypes': [markdown_type],
        },
        {
            'CFBundleTypeName': '纯文本文档',
            'CFBundleTypeRole': 'Viewer',
            'LSHandlerRank': 'Alternate',
            'LSItemContentTypes': ['public.plain-text'],
        },
        {
            'CFBundleTypeName': '文件夹',
            'CFBundleTypeRole': 'Viewer',
            'LSHandlerRank': 'Alternate',
            'LSItemContentTypes': ['public.folder'],
        },
    ],
}
with Path(sys.argv[1]).open('wb') as output:
    plistlib.dump(info, output)
PY

find "${RESOURCES}/Python/lib/python3.11" -name '*.so' -type f -print0 |
  while IFS= read -r -d '' extension; do codesign --force --sign - "${extension}"; done
codesign --force --sign - "${MACOS}/python3.11"
codesign --force --sign - "${MACOS}/mdread"
codesign --force --sign - "${BUILD_APP}"
codesign --verify --deep --strict --verbose=2 "${BUILD_APP}"
plutil -lint "${BUILD_APP}/Contents/Info.plist" >/dev/null

# Swap only after a fully verified build, keeping the previous app recoverable.
if [[ -d "${APP}" ]]; then
  OLD_APP="$(dirname "${APP}")/.mdread-previous.$(date +%s).app"
  mv "${APP}" "${OLD_APP}"
fi
mv "${BUILD_APP}" "${APP}"
if [[ -n "${OLD_APP}" ]]; then rm -rf "${OLD_APP}"; OLD_APP=''; fi
echo "✓ 已构建 ${APP}"
du -sh "${APP}"
