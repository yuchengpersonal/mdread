#!/usr/bin/env bash
# mdread 启动脚本：./start.sh [要阅读的目录或 .md 文件]
#
# 注意：不要先 cd 再解析参数，否则 "cd 到别处再运行 /path/start.sh x.md"
# 这种用法会把相对路径按本脚本所在目录来解释。
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# 选一个可用的解释器
PYTHON="${MDREAD_PYTHON:-}"
if [ -z "${PYTHON}" ]; then
    for cand in "$(command -v python3 2>/dev/null || true)" \
                /usr/local/bin/python3 /opt/homebrew/bin/python3 /usr/bin/python3; do
        [ -n "${cand}" ] && [ -x "${cand}" ] && { PYTHON="${cand}"; break; }
    done
fi
[ -n "${PYTHON}" ] || { echo "找不到可用的 python3（可用 MDREAD_PYTHON 指定）" >&2; exit 1; }

exec "${PYTHON}" "${DIR}/mdread.py" "$@"
