#!/usr/bin/env bash
# Finder/Dock launcher. An unqualified launch opens an empty workspace.
set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="${MDREAD_PYTHON:-$(command -v python3 2>/dev/null || true)}"
[ -x "$PYTHON" ] || PYTHON=/usr/bin/python3
[ -x "$PYTHON" ] || { echo 'mdread: 找不到 Python 3' >&2; exit 1; }
[ -f "$DIR/mdread.py" ] || { echo 'mdread: 运行时不完整' >&2; exit 1; }
APP_VERSION="$(sed -n 's/^VERSION = "\([^"]*\)"/\1/p' "$DIR/mdread.py" | head -1)"
[ -n "$APP_VERSION" ] || { echo 'mdread: 无法读取运行时版本' >&2; exit 1; }

target=""
for arg in "$@"; do
    if [ -e "$arg" ]; then target="$arg"; break; fi
done

if [ -n "$target" ]; then
    if [ -d "$target" ]; then
        root="$(cd "$target" && pwd -P)"
        doc=""
        target="$root"
    else
        root="$(cd "$(dirname "$target")" && pwd -P)"
        doc="$(basename "$target")"
        target="$root/$doc"
    fi
else
    root=""
    doc=""
fi

open_url() {
    [ -n "${MDREAD_NO_OPEN:-}" ] && return 0
    if command -v open >/dev/null 2>&1; then open "$1"
    elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 &
    else printf '请打开 %s\n' "$1"; fi
}

config() { curl -fsS --connect-timeout 0.1 --max-time 0.2 "http://127.0.0.1:$1/api/config" 2>/dev/null; }

RUN_DIR="${TMPDIR:-/tmp}/mdread-run"
mkdir -p "$RUN_DIR"
if [ -n "$target" ]; then
    key="$(printf '%s\0%s' "$root" "$doc" | shasum -a 256 | cut -d' ' -f1)"
else
    key="empty"
fi
PORT_FILE="$RUN_DIR/instance-$key"

# Probe only the usual port and the port recorded for this exact target.
# Unused ports can take 0.2s each to time out on macOS, so scanning 20 of
# them was the main cause of the several-second Dock launch.
ports=(7321)
if [ -f "$PORT_FILE" ]; then
    saved_port="$(cat "$PORT_FILE")"
    [[ "$saved_port" =~ ^[0-9]+$ ]] && [ "$saved_port" != 7321 ] && ports+=("$saved_port")
fi
for port in "${ports[@]}"; do
    data="$(config "$port")" || continue
    [[ "$data" == *'"app": "mdread"'* ]] || continue
    [[ "$data" == *"\"version\": \"$APP_VERSION\""* ]] || continue
    if [ -z "$target" ]; then
        [[ "$data" == *'"empty": true'* ]] || continue
    else
        [[ "$data" == *"\"root\": \"$root\""* ]] || continue
        if [ -n "$doc" ]; then
            [[ "$data" == *"\"singleFile\": \"$doc\""* ]] || continue
        else
            [[ "$data" == *'"singleFile": ""'* ]] || continue
        fi
    fi
    url="http://127.0.0.1:$port/"
    if [ -n "$doc" ]; then
        encoded="$("$PYTHON" -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$doc")"
        url="${url}#/$encoded"
    fi
    open_url "$url"
    exit 0
done

LOG_FILE="$(mktemp "$RUN_DIR/server.XXXXXX")"
if [ -n "$target" ]; then
    nohup "$PYTHON" "$DIR/mdread.py" "$target" --no-open >"$LOG_FILE" 2>&1 </dev/null &
else
    nohup "$PYTHON" "$DIR/mdread.py" --no-open >"$LOG_FILE" 2>&1 </dev/null &
fi

started_port=""
for ((i=0; i<40; i++)); do
    started_port="$(sed -n 's/.*http:\/\/127\.0\.0\.1:\([0-9][0-9]*\)\/.*/\1/p' "$LOG_FILE" | head -1)"
    [ -n "$started_port" ] && break
    sleep 0.05
done
[ -n "$started_port" ] || { tail -12 "$LOG_FILE" >&2; exit 1; }
printf '%s\n' "$started_port" > "$PORT_FILE"

url="http://127.0.0.1:$started_port/"
if [ -n "$doc" ]; then
    encoded="$("$PYTHON" -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$doc")"
    url="${url}#/$encoded"
fi
open_url "$url"
