#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 卸载「登录后自动常驻」的 mdread 服务。
#
# 只清理 launchd 里我们自己注册的那一项，不会去杀你手动用 ./start.sh
# 启动的实例（除非加 --force）。
#
# 用法：
#   ./uninstall-autostart.sh            # 卸载自启项
#   ./uninstall-autostart.sh --force    # 顺便停掉本目录下的所有 mdread 进程
# ---------------------------------------------------------------------------
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LABEL="local.mdread"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
UID_NUM="$(id -u)"
FORCE=""

for arg in "$@"; do
    case "${arg}" in
        --force|-f) FORCE="1" ;;
    esac
done

echo "mdread 卸载自启项"

# 1) 让 launchd 停止并移除托管进程（bootout 会一并终止它拉起的进程）
booted_out=""
if launchctl bootout "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1; then
    booted_out="1"
elif [ -f "${PLIST}" ] && launchctl unload "${PLIST}" >/dev/null 2>&1; then
    booted_out="1"
fi

# 2) 确认 launchd 里确实没有了（KeepAlive 会在 10 秒内把它拉起来，必须确认）
still=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
    if launchctl print "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1; then
        still="1"
        sleep 0.4
    else
        still=""
        break
    fi
done

if [ -n "${still}" ]; then
    echo "！launchd 里仍能看到 ${LABEL}，请手动执行：" >&2
    echo "    launchctl bootout gui/${UID_NUM}/${LABEL}" >&2
else
    echo "✓ 已从 launchd 移除（${LABEL}）"
fi
if [ -n "${booted_out}" ]; then
    echo "✓ 已停止它托管的服务进程"
fi

# 3) 删除 plist 文件
if [ -f "${PLIST}" ]; then
    rm -f "${PLIST}" && echo "✓ 已删除 ${PLIST}"
else
    echo "（没有找到 ${PLIST}：看起来没有安装过自启项）"
fi

# 4) 可选：清掉残留实例。默认不动，避免误杀你自己手动启动的服务。
# 只匹配「用 python 解释器跑 mdread.py」的进程：
# 既覆盖相对路径与绝对路径两种启动方式，又不会误伤命令行里恰好含这个字符串的无关进程。
MDREAD_PATTERN='python[0-9.]* .*mdread\.py'

if [ -n "${FORCE}" ]; then
    if pkill -f -i "${MDREAD_PATTERN}" 2>/dev/null; then
        echo "✓ 已停止仍在运行的 mdread 实例（--force）"
    else
        echo "（没有正在运行的 mdread 实例）"
    fi
elif pgrep -f -i "${MDREAD_PATTERN}" >/dev/null 2>&1; then
    echo
    echo "注意：还有 mdread 进程在运行（可能是你手动启动的）。要一起停掉请执行："
    echo "    pkill -f -i '${MDREAD_PATTERN}'"
    echo "  或  ${0} --force"
fi

echo
echo "已卸载。手动启动方式：${DIR}/start.sh [目录]"
