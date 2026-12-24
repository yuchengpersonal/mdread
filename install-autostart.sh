#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 安装「登录后自动常驻」：装一次，之后开机/登录就有一个 mdread 服务在跑，
# 你只需要打开书签就能阅读，不用再手动启动。
#
# 用法：
#   ./install-autostart.sh              # 以 $HOME 为根目录
#   ./install-autostart.sh ~/notes      # 以指定目录为根目录
#   ./uninstall-autostart.sh            # 卸载
# ---------------------------------------------------------------------------
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LABEL="local.mdread"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
PORT=7321

ROOT_INPUT="${1:-$HOME}"
if [ ! -d "$ROOT_INPUT" ]; then
    echo "目录不存在：${ROOT_INPUT}" >&2
    exit 2
fi
ROOT="$(cd "$ROOT_INPUT" && pwd)"

[ -f "${DIR}/mdread.py" ] || { echo "找不到 ${DIR}/mdread.py" >&2; exit 1; }

# 取真实解释器路径：pyenv/conda 的 shim 在 launchd 的最小环境下可能失效
PYTHON="${MDREAD_PYTHON:-}"
if [ -z "${PYTHON}" ]; then
    for cand in "$(command -v python3 2>/dev/null || true)" \
                /usr/local/bin/python3 /opt/homebrew/bin/python3 /usr/bin/python3; do
        [ -n "${cand}" ] && [ -x "${cand}" ] || continue
        if real="$("${cand}" -c 'import sys; print(sys.executable)' 2>/dev/null)"; then
            if [ -n "${real}" ] && [ -x "${real}" ]; then
                PYTHON="${real}"
                break
            fi
        fi
    done
fi
[ -n "${PYTHON}" ] || { echo "找不到可用的 python3（可用 MDREAD_PYTHON 指定）" >&2; exit 1; }

# 注册前自检：确认这个绝对路径能独立跑起来（launchd 环境很干净）
"${PYTHON}" -c 'import http.server, json, threading, mimetypes' 2>/dev/null \
    || { echo "解释器 ${PYTHON} 无法加载所需标准库" >&2; exit 1; }

echo "使用解释器：${PYTHON}"

mkdir -p "${HOME}/Library/LaunchAgents" "${DIR}/run"

# 用 plistlib 生成：路径里出现 & < > 等字符也不会破坏 XML
"${PYTHON}" - "${PLIST}" "${LABEL}" "${PYTHON}" "${DIR}" "${ROOT}" "${PORT}" <<'GENERATE_PLIST'
import plistlib
import sys

plist_path, label, python, directory, root, port = sys.argv[1:7]
data = {
    "Label": label,
    "ProgramArguments": [python, f"{directory}/mdread.py", root, "--port", port, "--no-open"],
    "WorkingDirectory": directory,
    "RunAtLoad": True,
    "KeepAlive": True,
    "ThrottleInterval": 10,
    "ProcessType": "Background",
    "StandardOutPath": f"{directory}/run/autostart.log",
    "StandardErrorPath": f"{directory}/run/autostart.err.log",
}
with open(plist_path, "wb") as fh:
    plistlib.dump(data, fh)
print(f"已生成 {plist_path}")
GENERATE_PLIST

if ! plutil -lint "${PLIST}" >/dev/null 2>&1; then
    plutil -lint "${PLIST}" >&2 || true     # 让用户看到真正的报错
    echo "plist 校验失败：${PLIST}" >&2
    exit 1
fi

# 注册（先清掉旧的，保证可重复执行）
UID_NUM="$(id -u)"
launchctl bootout "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1 || true

registered=""
if launchctl bootstrap "gui/${UID_NUM}" "${PLIST}" >/dev/null 2>&1; then
    registered="bootstrap"
elif launchctl load -w "${PLIST}" >/dev/null 2>&1; then
    registered="load"
fi

if [ -z "${registered}" ]; then
    echo "！注册失败，可以手动执行：launchctl bootstrap gui/${UID_NUM} \"${PLIST}\"" >&2
    exit 1
fi
echo "✓ 已注册为登录自启（launchctl ${registered}）"

launchctl enable "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1 || true
launchctl kickstart -k "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1 || true

# 等服务就绪。端口可能因为被占用而后移，所以要扫一段范围并确认是我们自己的服务。
actual_port=""
for _ in $(seq 1 80); do
    cand="${PORT}"
    while [ "${cand}" -lt "$((PORT + 20))" ]; do
        if body="$(curl -fsS -m 1 "http://127.0.0.1:${cand}/api/config" 2>/dev/null)" \
           && printf '%s' "${body}" | grep -q '"app": *"mdread"'; then
            actual_port="${cand}"
            break
        fi
        cand=$((cand + 1))
    done
    [ -n "${actual_port}" ] && break
    sleep 0.25
done

echo
echo "  根目录   ${ROOT}"
if [ -n "${actual_port}" ]; then
    if [ "${actual_port}" != "${PORT}" ]; then
        echo "  提示     端口 ${PORT} 已被占用，实际使用 ${actual_port}"
    fi
    echo "  书签     http://127.0.0.1:${actual_port}/"
else
    echo "  书签     http://127.0.0.1:${PORT}/   ← 服务还没就绪，请检查日志"
    echo "  排查     tail -20 ${DIR}/run/autostart.err.log"
fi
echo "  日志     ${DIR}/run/autostart.log"
echo "  卸载     ${DIR}/uninstall-autostart.sh"
echo
echo "以后直接打开上面的书签即可阅读；也可以随时双击 mdread.app 或拖入文件。"
