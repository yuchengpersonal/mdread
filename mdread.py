#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""mdread —— 一个本地 Markdown 阅读器。

零第三方依赖（仅 Python 3 标准库）。启动后在浏览器中打开一个本地站点，
左侧浏览文件树，右侧以舒适排版阅读 Markdown，支持：

  * 代码高亮 / 复制、表格、任务列表、目录大纲
  * 数学公式（KaTeX）与流程图（mermaid）
  * 明暗/护眼主题、字号、行宽、字体切换（记忆在浏览器）
  * 文件被外部修改时自动热重载
  * 文档查找、自动保存编辑、PDF 预览与导出
  * 无文档时直接进入新建页：标题即文件名，可套用模板并保存到当前文件夹

用法：
    python3 mdread.py [路径] [--port 7321] [--host 127.0.0.1] [--no-open]
"""

from __future__ import annotations

import argparse
import errno
import hashlib
import json
import mimetypes
import os
import re
import socket
import stat
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.7.6"

# 可阅读的 Markdown 扩展名
MD_EXTS = {".md", ".markdown", ".mkd", ".mkdn", ".mdown", ".mdx"}
TXT_EXTS = {".txt", ".text", ".rst", ".org"}
SKIP_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv",
    ".idea", ".vscode", ".cache", ".mypy_cache", ".pytest_cache", ".tox",
    "site-packages", ".DS_Store", "$RECYCLE.BIN", ".Trash",
    # macOS 上几乎不会放用户文档的目录，跳过可让家目录作为根时更清爽
    "Library", "Applications", "Applications (Parallels)", "Music", "Movies",
}
MAX_DEPTH = 14
MAX_TREE_ENTRIES = 20000
MAX_BODY_BYTES = 32 * 1024 * 1024
MAX_DOC_BYTES = 16 * 1024 * 1024
INDEX_MAX_AGE = 8.0
INDEX_LOCK = threading.Lock()
DOCUMENT_LOCK = threading.RLock()

# /api/asset 只回传这些扩展名。刻意排除 .html/.js/.mjs/.xhtml 等"能执行同源脚本"的类型：
# 否则文档里写一个相对链接，点开就变成在阅读器源上执行任意 JS，进而可读写本地文件。
SAFE_ASSET_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon",
    ".tif": "image/tiff", ".tiff": "image/tiff", ".svg": "image/svg+xml",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4",
    ".flac": "audio/flac", ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".log": "text/plain; charset=utf-8",
    ".yml": "text/plain; charset=utf-8", ".yaml": "text/plain; charset=utf-8",
    ".diff": "text/plain; charset=utf-8", ".patch": "text/plain; charset=utf-8",
}

# 每个响应都带上的安全头
BASE_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
}

# 页面级 CSP：只允许加载本站脚本，杜绝 Markdown 里注入的脚本/内联事件执行
CSP_PAGE = (
    "default-src 'none'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: http: https:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "media-src 'self' blob:; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)

STATE = {
    "root": Path(".").resolve(),
    "single_file": None,
    "host": "127.0.0.1",
    "exts": set(MD_EXTS),
    "started": time.time(),
    # 全量文件索引在后台线程里建立，用于最近文件和导航；
    # 目录树本身按需逐层读取，因此把根目录设成 $HOME 也不会卡启动。
    "auto_index": False,
    "index": {"ready": False, "files": [], "error": None},
}


# --------------------------------------------------------------------------- #
# 工具函数
# --------------------------------------------------------------------------- #
def log(*args: object) -> None:
    print("[mdread]", *args, flush=True)


def is_readable(p: Path) -> bool:
    return p.suffix.lower() in STATE["exts"]


def resolve_inside(root: Path, rel: str) -> Path | None:
    """把相对路径解析为 root 内的绝对路径；越界或非法返回 None。

    注意：调用方传进来的已经是解码后的路径（查询串由 parse_qs 解码），
    这里**不能**再 unquote 一次——否则文件名里带 % 的文件会被二次解码而找不到，
    也会让 %252e%252e 这类输入多绕一层。
    """
    if root is None:
        return None
    raw = rel or ""
    if "\x00" in raw:
        return None
    # 绝对路径直接拒绝：静默 strip("/") 会让 "/tmp/x.md" 变成 "<root>/tmp/x.md"，
    # 行为难以预期；本服务只接受相对于根目录的路径。
    if raw.startswith(("/", "\\")) or (len(raw) > 1 and raw[1] == ":"):
        return None
    rel = raw
    if not rel:
        return None
    try:
        candidate = (root / rel).resolve()
    except (OSError, RuntimeError):   # 符号链接成环等
        return None
    if candidate == root:
        return candidate
    try:
        parts = candidate.relative_to(root).parts
    except ValueError:
        return None      # 越界（.. 逃逸、绝对路径、符号链接指向外部）
    if any(p.startswith(".") for p in parts) or any(p.startswith(".") for p in Path(rel).parts):
        return None
    return candidate


def _inside(root: Path, path: str | Path) -> bool:
    """路径的真实位置是否仍在 root 之内（用于过滤外指符号链接）。"""
    try:
        real = os.path.realpath(path)
        root_real = os.path.realpath(root)
        return real == root_real or real.startswith(root_real.rstrip(os.sep) + os.sep)
    except OSError:
        return False


def doc_parts(rel: str) -> list[str]:
    return [p for p in (rel or "").strip().strip("/").split("/") if p not in ("", ".")]


def doc_path_allowed(rel: str) -> bool:
    """读写文档时只允许可阅读的扩展名，且不进入隐藏目录/隐藏文件。

    root 常常被设成 $HOME，若不加这道限制，/api/doc 就成了"读取任意文件"的接口
    （.ssh/id_rsa、.env 之类都在 root 之内）。
    """
    parts = doc_parts(rel)
    if not parts:
        return False
    if any(p.startswith(".") for p in parts):
        return False
    single_file = STATE.get("single_file")
    if single_file is not None and rel != single_file.name:
        return False
    return Path(parts[-1]).suffix.lower() in STATE["exts"]


def select_workspace(target: Path, build_index: bool = True) -> None:
    """Only a path returned by a user-facing picker or supplied at launch reaches here."""
    target = target.expanduser().resolve(strict=True)
    if target.is_file():
        if target.suffix.lower() not in STATE["exts"]:
            raise ValueError("只支持 Markdown / 纯文本文件")
        STATE["root"] = target.parent
        STATE["single_file"] = target
    elif target.is_dir():
        STATE["root"] = target
        STATE["single_file"] = None
    else:
        raise ValueError("请选择文件或文件夹")
    STATE["auto_index"] = build_index and STATE["single_file"] is None
    STATE["index"] = {"ready": not build_index, "files": [], "error": None}
    if build_index:
        start_index_thread()


def decode_text(data: bytes) -> tuple[str, str]:
    """按常见中文/英文编码尝试解码文本文件。"""
    for bom, enc in ((b"\xef\xbb\xbf", "utf-8-sig"), (b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be")):
        if data.startswith(bom):
            try:
                return data.decode(enc).lstrip("\ufeff"), enc
            except UnicodeDecodeError:
                return data.decode(enc, "replace"), enc
    for enc in ("utf-8", "gb18030", "big5", "shift_jis", "latin-1"):
        try:
            text = data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
        if text.startswith("\ufeff"):
            text = text[1:]
        return text, enc
    return data.decode("utf-8", "replace"), "utf-8"


def read_text(path: Path) -> tuple[str, str]:
    return decode_text(path.read_bytes())


def revision(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def skip_entry(name: str) -> bool:
    """是否忽略该条目（点文件、备份文件等）。"""
    return name.startswith(".") or name.endswith("~") or name.endswith(".pyc")


def dir_worth_showing(d: Path) -> bool:
    """浅层探测：目录里是否可能有可阅读文件（只看一层，保证列目录足够快）。"""
    try:
        with os.scandir(d) as it:
            for e in it:
                if skip_entry(e.name):
                    continue
                try:
                    if e.is_dir(follow_symlinks=False):
                        if e.name not in SKIP_DIRS:
                            return True
                    elif is_readable(Path(e.name)):
                        return True
                except OSError:
                    continue
    except OSError:
        return False
    return False


def list_dir(rel: str) -> dict:
    """列出某个目录的直接子项（懒加载：只读这一层）。"""
    root = STATE["root"]
    if root is None:
        if rel:
            raise FileNotFoundError(rel)
        return {"path": "", "name": "mdread", "entries": []}
    single_file = STATE.get("single_file")
    if single_file is not None:
        if rel:
            raise FileNotFoundError(rel)
        st = single_file.stat()
        return {"path": "", "name": single_file.name, "entries": [
            {"type": "file", "name": single_file.name, "path": single_file.name,
             "size": st.st_size, "mtime": st.st_mtime}
        ]}
    target = root if not rel else resolve_inside(root, rel)
    if target is None or not target.is_dir():
        raise FileNotFoundError(rel or "/")

    dirs: list[dict] = []
    files: list[dict] = []
    try:
        entries = list(os.scandir(target))
    except (PermissionError, OSError):
        entries = []

    for e in entries:
        name = e.name
        if skip_entry(name):
            continue
        try:
            is_dir = e.is_dir(follow_symlinks=False)
        except OSError:
            continue
        if e.is_symlink() and not _inside(root, e.path):
            continue      # 指向根目录之外的符号链接
        child = Path(e.path)
        child_rel = os.path.relpath(e.path, root).replace(os.sep, "/")
        if resolve_inside(root, child_rel) is None:
            continue
        if is_dir:
            if name in SKIP_DIRS or not dir_worth_showing(child):
                continue
            dirs.append({"type": "dir", "name": name, "path": child_rel})
        elif is_readable(Path(name)):
            try:
                st = e.stat()
            except OSError:
                continue
            files.append(
                {"type": "file", "name": name, "path": child_rel, "size": st.st_size, "mtime": st.st_mtime}
            )

    dirs.sort(key=lambda n: n["name"].lower())
    files.sort(key=lambda n: n["name"].lower())
    return {"path": rel, "name": os.path.basename(rel) or STATE["root"].name, "entries": dirs + files}


def start_index_thread() -> None:
    """后台异步建立全量文件索引（供文件导航使用）。"""

    root = STATE["root"]
    index = STATE["index"]
    single_file = STATE.get("single_file")
    index["refreshing"] = True

    def work() -> None:
        files: list[str] = []
        limit_hit = False

        def walk(d: Path, depth: int) -> None:
            nonlocal limit_hit
            if STATE["index"] is not index:
                return
            if depth > MAX_DEPTH or len(files) >= MAX_TREE_ENTRIES:
                limit_hit = True
                return
            try:
                entries = list(os.scandir(d))
            except (PermissionError, OSError):
                return
            for e in entries:
                if len(files) >= MAX_TREE_ENTRIES:
                    limit_hit = True
                    return
                name = e.name
                if skip_entry(name):
                    continue
                try:
                    is_dir = e.is_dir(follow_symlinks=False)
                except OSError:
                    continue
                if is_dir:
                    if name not in SKIP_DIRS and (not e.is_symlink() or _inside(root, e.path)):
                        walk(Path(e.path), depth + 1)
                elif is_readable(Path(name)):
                    if e.is_symlink() and not _inside(root, e.path):
                        continue
                    files.append(os.path.relpath(e.path, root).replace(os.sep, "/"))

        try:
            if single_file is not None:
                if single_file.is_file():
                    files.append(single_file.name)
            elif root is not None:
                walk(root, 1)
            index.update(files=sorted(files), ready=True, error=None, limit_hit=limit_hit)
            log(f"索引完成：{len(files)} 个文件" + ("（已达上限，结果被截断）" if limit_hit else ""))
        except Exception as exc:  # noqa: BLE001
            index.update(ready=True, error=str(exc))
            log("索引失败：", exc)
        finally:
            index.update(refreshing=False, completed=time.monotonic())

    threading.Thread(target=work, name="mdread-index", daemon=True).start()


def current_index() -> dict:
    """Serve the previous index while rebuilding it in the background."""
    with INDEX_LOCK:
        index = STATE["index"]
        if (STATE["auto_index"] and not index.get("refreshing")
                and time.monotonic() - index.get("completed", 0) >= INDEX_MAX_AGE):
            start_index_thread()
        return index.copy()


# --------------------------------------------------------------------------- #
# HTTP 处理
# --------------------------------------------------------------------------- #
class Handler(BaseHTTPRequestHandler):
    server_version = "mdread/" + VERSION
    protocol_version = "HTTP/1.1"
    timeout = 60          # 单个连接的最长空闲时间，防止慢请求长期占用线程

    # ---------------- 基础响应 ---------------- #
    def send_bytes(
        self,
        code: int,
        body: bytes,
        ctype: str,
        cache: str = "no-store",
        headers: dict | None = None,
    ) -> None:
        try:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            for key, val in BASE_HEADERS.items():
                self.send_header(key, val)
            for key, val in (headers or {}).items():
                self.send_header(key, val)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_json(self, obj: object, code: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_bytes(code, body, "application/json; charset=utf-8")

    def send_err(self, code: int, msg: str) -> None:
        self.send_json({"error": msg, "code": code}, code)

    def host_allowed(self) -> bool:
        """仅回环访问时校验 Host，防止 DNS rebinding。"""
        bound = STATE["host"].lower()
        if bound not in ("127.0.0.1", "localhost", "::1"):
            return True  # 显式绑定到其它地址（如 0.0.0.0）时不再按回环规则校验
        host = (self.headers.get("Host") or "").strip()
        if not host:
            return True
        name = host.rsplit(":", 1)[0].strip("[]").lower()
        return name in ("127.0.0.1", "localhost", "::1")

    def same_origin_ok(self) -> bool:
        """写操作必须来自本站，挡住跨站表单 / JSON CSRF。

        浏览器对跨站 POST 一定会带 Origin；带了的必须和 Host 一致。
        不带 Origin/Referer 的（curl、脚本）放行——此时不是浏览器发起的跨站请求。
        """
        host = (self.headers.get("Host") or "").strip().lower()
        for header in ("Origin", "Referer"):
            raw = (self.headers.get(header) or "").strip()
            if not raw:
                continue
            if raw.lower() == "null":       # 沙箱 iframe / file:// 等不透明来源
                return False
            netloc = urllib.parse.urlsplit(raw).netloc.lower()
            if not netloc or (host and netloc != host):
                return False
        return True

    def log_message(self, fmt: str, *args: object) -> None:  # 静默常规访问日志
        return

    def log_error(self, fmt: str, *args: object) -> None:
        log("HTTP", fmt % args)

    # ---------------- 路由 ---------------- #
    def do_GET(self) -> None:  # noqa: N802
        if not self.host_allowed():
            return self.send_err(403, "host not allowed")
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        one = lambda k, d="": (query.get(k) or [d])[0]  # noqa: E731

        if route in ("/", "/index.html"):
            return self.serve_static("index.html")
        if route.startswith("/view/"):
            return self.serve_static(route[len("/view/"):])
        if route == "/api/config":
            root = STATE["root"]
            idx = STATE["index"]
            return self.send_json(
                {
                    "app": "mdread",
                    "version": VERSION,
                    "root": str(root) if root is not None else "",
                    "name": (STATE["single_file"].name if STATE.get("single_file") else root.name) if root is not None else "mdread",
                    "empty": root is None,
                    "singleFile": STATE["single_file"].name if STATE.get("single_file") else "",
                    "canCreate": root is not None and STATE.get("single_file") is None and os.access(root, os.W_OK),
                    "exts": sorted(STATE["exts"]),
                    "indexReady": idx["ready"],
                    "indexCount": len(idx["files"]),
                }
            )
        if route == "/api/dir":
            return self.api_dir(one("path"))
        if route == "/api/index":
            idx = current_index()
            return self.send_json(
                {
                    "ready": idx["ready"],
                    "files": idx["files"],
                    "count": len(idx["files"]),
                    "truncated": bool(idx.get("limit_hit")),
                    "error": idx["error"],
                }
            )
        if route == "/api/doc":
            return self.api_doc(one("path"))
        if route == "/api/link-targets":
            paths = query.get("path", [])
            if len(paths) > 32:
                return self.send_err(400, "too many link targets")
            targets = {rel: kind for rel in paths if (kind := self.link_target(rel))}
            return self.send_json(targets)
        if route == "/api/watch":
            return self.api_watch(one("path"))
        if route == "/api/asset":
            return self.serve_asset(one("path"))
        if route == "/favicon.ico":
            return self.serve_static("icon.svg")
        return self.send_err(404, "not found")

    do_HEAD = do_GET      # HTTP/1.1 要求支持 HEAD；send_bytes 已跳过响应体

    def do_POST(self) -> None:  # noqa: N802
        if not self.host_allowed():
            return self.send_err(403, "host not allowed")
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path not in ("/api/save", "/api/create", "/api/rescan"):
            return self.send_err(404, "not found")

        # 长度解析失败时无法定位请求体边界，必须断开连接，否则 keep-alive 会串包
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except (TypeError, ValueError):
            self.close_connection = True
            return self.send_err(400, "bad content-length")
        if length < 0 or length > MAX_BODY_BYTES:
            self.close_connection = True
            return self.send_err(413, "body too large")

        # 无论后续校验是否通过都要把 body 读完，保持连接状态一致
        body = self.rfile.read(length) if length else b""

        # 三道防线挡住跨站写入（CSRF）：
        #   1) 必须同源（Origin/Referer 与 Host 一致）
        #   2) Content-Type 必须是 application/json（<form> 发不出这个类型）
        #   3) 必须带自定义头，跨域时会被浏览器强制预检，而我们从不回应预检
        if not self.same_origin_ok():
            return self.send_err(403, "cross-origin request rejected")
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            return self.send_err(415, "content-type must be application/json")
        if (self.headers.get("X-Mdread") or "") != "1":
            return self.send_err(403, "missing X-Mdread header")

        try:
            payload = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return self.send_err(400, "invalid json")
        if not isinstance(payload, dict):
            return self.send_err(400, "payload must be a json object")

        if parsed.path == "/api/rescan":
            with INDEX_LOCK:
                STATE["index"] = {"ready": False, "files": [], "error": None}
                start_index_thread()
            return self.send_json({"ok": True})

        rel = payload.get("path")
        text = payload.get("text")
        if not isinstance(rel, str) or not isinstance(text, str):
            return self.send_err(400, "missing path/text")
        try:
            if len(text.encode("utf-8")) > MAX_DOC_BYTES:
                return self.send_err(413, "文档超过 16 MB，无法保存")
        except UnicodeEncodeError:
            return self.send_err(400, "文本包含无效的 Unicode 字符")

        if parsed.path == "/api/create":
            with DOCUMENT_LOCK:
                return self.create_document(rel, text)

        target = resolve_inside(STATE["root"], rel)
        if target is None or target.is_dir():
            return self.send_err(400, "bad path")
        # 只允许写回可阅读的文档：即使真的出现别的前端漏洞，
        # 也无法借这个接口改写 ~/.zshrc 之类的文件（root 常被设成 $HOME）
        if not doc_path_allowed(rel):
            return self.send_err(415, "only readable document types can be saved")
        base_revision = payload.get("baseRevision")
        if not isinstance(base_revision, str):
            return self.send_err(428, "保存需要文档版本，请重新打开文档后重试")

        # Serialize version checking and replacement across clients. External
        # editors do not share this lock; recheck immediately before replacement.
        with DOCUMENT_LOCK:
            return self.save_document(target, rel, text, base_revision)

    def create_document(self, rel: str, text: str) -> None:
        """Create a brand-new document inside the selected workspace.

        Never replaces an existing file, so a stale "new document" page can
        not silently clobber a file that appeared while the user was typing.
        """
        root = STATE["root"]
        if root is None:
            return self.send_err(409, "尚未选择保存位置，请先打开一个文件夹")
        if STATE.get("single_file") is not None:
            return self.send_err(409, "当前只打开了一个文件，请先打开文件夹再新建文档")
        if not doc_path_allowed(rel) or not is_readable(Path(rel)):
            return self.send_err(415, "只能新建 Markdown / 纯文本文档")
        target = resolve_inside(root, rel)
        if target is None or target == root or target.is_dir():
            return self.send_err(400, "bad path")

        normalized = text.replace("\r\n", "\n").replace("\r", "\n")
        try:
            encoded = normalized.encode("utf-8")
        except UnicodeError:
            return self.send_err(422, "文本包含无法保存的字符")
        if len(encoded) > MAX_DOC_BYTES:
            return self.send_err(413, "文档超过 16 MB，无法保存")

        fd = -1
        created = False
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
            created = True
            with os.fdopen(fd, "wb") as fh:
                fd = -1
                fh.write(encoded)
                fh.flush()
                os.fsync(fh.fileno())
            st = target.stat()
        except FileExistsError:
            return self.send_err(409, "同名文件已存在")
        except OSError as exc:
            # Do not leave a half-written file behind if the write itself failed.
            try:
                if created and target.exists():
                    target.unlink()
            except OSError:
                pass
            return self.send_err(500, f"create failed: {exc}")
        finally:
            if fd >= 0:
                try:
                    os.close(fd)
                except OSError:
                    pass

        log("created", rel)
        return self.send_json(
            {
                "path": os.path.relpath(target, root).replace(os.sep, "/"),
                "name": target.name,
                "dir": os.path.dirname(os.path.relpath(target, root).replace(os.sep, "/")),
                "text": text,
                "encoding": "utf-8",
                "mtime": st.st_mtime,
                "size": st.st_size,
                "revision": revision(encoded),
                "root": str(root),
            }
        )

    def save_document(self, target: Path, rel: str, text: str, base_revision: str) -> None:
        tmp = None
        try:
            original = target.read_bytes() if target.exists() else None
            current_revision = revision(original) if original is not None else "missing"
            if current_revision != base_revision:
                return self.send_err(409, "文件已被其它程序修改或删除，未覆盖磁盘内容。请下载草稿或重新载入。")
            mode = stat.S_IMODE(target.stat().st_mode) if original is not None else 0o644
            if original is not None and (not mode & 0o222 or not os.access(target, os.W_OK)):
                return self.send_err(403, "文件是只读的，请下载草稿或修改文件权限")
            old_text, encoding = decode_text(original) if original is not None else ("", "utf-8")
            # Textareas normalize CRLF. Preserve the existing file's line endings,
            # encoding, BOM, and permissions when writing it back.
            normalized = text.replace("\r\n", "\n").replace("\r", "\n")
            newline = "\r\n" if "\r\n" in old_text else ("\r" if "\r" in old_text else "\n")
            encoded = normalized.replace("\n", newline).encode(encoding)
            if original is not None and original.startswith((b"\xff\xfe", b"\xfe\xff")):
                encoded = original[:2] + encoded
            if len(encoded) > MAX_DOC_BYTES:
                return self.send_err(413, "文档超过 16 MB，无法保存")
            target.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".mdread-tmp", dir=str(target.parent))
            tmp = Path(tmp_name)
            with os.fdopen(fd, "wb") as fh:
                fh.write(encoded)
                fh.flush()
                os.fsync(fh.fileno())
                os.fchmod(fh.fileno(), mode)
            latest = target.read_bytes() if target.exists() else None
            if latest != original:
                return self.send_err(409, "保存期间文件已变更，未覆盖磁盘内容。请下载草稿或重新载入。")
            os.replace(tmp, target)     # 原子替换，避免写一半的文档
            tmp = None
            st = target.stat()
        except UnicodeError:
            return self.send_err(422, "原文件编码无法保存这些字符，请下载 UTF-8 草稿副本")
        except OSError as exc:
            return self.send_err(500, f"save failed: {exc}")
        finally:
            if tmp is not None:
                try:
                    tmp.unlink()
                except OSError:
                    pass
        log("saved", rel)
        return self.send_json({"ok": True, "mtime": st.st_mtime, "size": st.st_size,
                               "revision": revision(encoded)})

    # ---------------- API 实现 ---------------- #
    def api_dir(self, rel: str) -> None:
        try:
            return self.send_json(list_dir(rel))
        except FileNotFoundError:
            return self.send_err(404, "directory not found")
        except OSError as exc:
            return self.send_err(500, f"list failed: {exc}")

    def api_doc(self, rel: str) -> None:
        target = resolve_inside(STATE["root"], rel)
        if target is None or not doc_path_allowed(rel) or not target.is_file():
            return self.send_err(404, "file not found")
        try:
            st = target.stat()
            if st.st_size > MAX_DOC_BYTES:
                return self.send_err(413, "file too large")
            with target.open("rb") as fh:
                data = fh.read(MAX_DOC_BYTES + 1)
                st = os.fstat(fh.fileno())
            if len(data) > MAX_DOC_BYTES:
                return self.send_err(413, "file too large")
            text, enc = decode_text(data)
        except OSError as exc:
            return self.send_err(500, f"read failed: {exc}")
        self.send_json(
            {
                "path": os.path.relpath(target, STATE["root"]).replace(os.sep, "/"),
                "name": target.name,
                "dir": os.path.dirname(os.path.relpath(target, STATE["root"]).replace(os.sep, "/")),
                "text": text,
                "encoding": enc,
                "mtime": st.st_mtime,
                "size": st.st_size,
                "revision": revision(data),
                "root": str(STATE["root"]),
            }
        )

    def api_watch(self, rel: str) -> None:
        target = resolve_inside(STATE["root"], rel)
        if target is None or not doc_path_allowed(rel) or not target.is_file():
            return self.send_json({"exists": False})
        try:
            st = target.stat()
        except OSError:
            return self.send_json({"exists": False})
        return self.send_json({"exists": True, "mtime": st.st_mtime, "size": st.st_size,
                               "mtimeNs": st.st_mtime_ns})

    def link_target(self, rel: str) -> str | None:
        target = resolve_inside(STATE["root"], rel)
        if target is None:
            return None
        try:
            info = target.stat()
        except OSError:
            return None
        if not stat.S_ISREG(info.st_mode) or not os.access(target, os.R_OK):
            return None
        if is_readable(Path(rel)):
            if doc_path_allowed(rel) and info.st_size <= MAX_DOC_BYTES:
                return "document"
        elif target.suffix.lower() in SAFE_ASSET_TYPES:
            return "asset"
        return None

    def serve_asset(self, rel: str) -> None:
        target = resolve_inside(STATE["root"], rel)
        if target is None or not target.is_file():
            return self.send_err(404, "asset not found")
        suffix = target.suffix.lower()
        ctype = SAFE_ASSET_TYPES.get(suffix)
        if ctype is None:
            return self.send_err(
                415,
                f"出于安全考虑，阅读器不内联预览 {suffix or '该类型'} 文件"
                "（仅支持图片、音视频、PDF 与纯文本）",
            )
        extra = {}
        if suffix == ".svg":
            # SVG 被当作文档直接打开时可以执行脚本；sandbox 会掐掉脚本能力。
            # 作为 <img> 引用时 CSP 不生效，因此不影响正常插图。
            extra["Content-Security-Policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline'"
        try:
            data = target.read_bytes()
        except OSError as exc:
            return self.send_err(500, f"read failed: {exc}")
        self.send_bytes(200, data, ctype, "private, max-age=300", extra)

    def serve_static(self, rel: str) -> None:
        rel = rel or "index.html"
        page = (Path(__file__).parent / "view").resolve()
        target = (page / rel).resolve()
        try:
            target.relative_to(page)
        except ValueError:
            return self.send_err(403, "forbidden")
        if not target.is_file():
            return self.send_err(404, "static not found")
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix in (".html", ".css", ".js", ".json", ".svg"):
            ctype = {"html": "text/html", "css": "text/css", "js": "text/javascript",
                     "json": "application/json", "svg": "image/svg+xml"}[target.suffix[1:]]
            ctype += "; charset=utf-8"
        cache = "private, max-age=604800" if rel.startswith("vendor/") else "no-store"
        try:
            data = target.read_bytes()
        except OSError:
            return self.send_err(500, "read failed")
        extra = {"Content-Security-Policy": CSP_PAGE} if target.suffix == ".html" else None
        self.send_bytes(200, data, ctype, cache, extra)


# --------------------------------------------------------------------------- #
# 启动
# --------------------------------------------------------------------------- #
def create_server(host: str, port: int, tries: int = 20) -> tuple[ThreadingHTTPServer, int]:
    """直接构造监听套接字并顺延端口。

    不再用"先 bind 试探、关掉、再 bind"的写法——那之间有竞态，
    真正 bind 时可能刚好被别人抢占。
    """
    last_error: OSError | None = None
    server_class = ThreadingHTTPServer
    if ":" in host:
        class IPv6Server(ThreadingHTTPServer):
            address_family = socket.AF_INET6
        server_class = IPv6Server
    for i in range(tries):
        candidate = port + i
        if candidate > 65535:
            break
        try:
            httpd = server_class((host, candidate), Handler)
        except OSError as exc:
            if exc.errno in (errno.EADDRINUSE, errno.EACCES):
                last_error = exc
                continue
            raise
        httpd.daemon_threads = True
        # Port 0 asks the OS for a free port; report the actual bound port.
        return httpd, httpd.server_address[1]
    raise SystemExit(
        f"端口 {port}~{port + tries - 1} 都被占用了，请用 --port 指定其它端口。（{last_error}）"
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="mdread",
        description="本地 Markdown 阅读器：在浏览器中舒适地阅读 Markdown 文件。",
    )
    ap.add_argument("path", nargs="?", default=None, help="要阅读的目录或 .md 文件（省略则打开空工作区）")
    ap.add_argument("--port", type=int, default=7321, help="监听端口（默认 7321，被占用时自动 +1）")
    ap.add_argument("--host", default="127.0.0.1", help="监听地址（默认仅本机 127.0.0.1）")
    ap.add_argument("--no-open", action="store_true", help="启动后不自动打开浏览器")
    ap.add_argument("--text", action="store_true", help="同时把 .txt/.rst/.org 当作可阅读文件")
    ap.add_argument("--no-index", action="store_true", help="不在后台建立全量文件索引")
    args = ap.parse_args(argv)
    if not 0 <= args.port <= 65535:
        ap.error("端口必须在 0 到 65535 之间")

    initial_doc = ""
    STATE["host"] = args.host
    STATE["exts"] = set(MD_EXTS) | (set(TXT_EXTS) if args.text else set())
    if args.path is None:
        STATE["root"] = None
        STATE["single_file"] = None
        STATE["auto_index"] = False
        STATE["index"] = {"ready": True, "files": [], "error": None}
        root = None
    else:
        target = Path(args.path).expanduser()
        if not target.exists():
            print(f"路径不存在：{target}", file=sys.stderr)
            return 2
        try:
            select_workspace(target, not args.no_index)
        except ValueError as exc:
            print(exc, file=sys.stderr)
            return 2
        root = STATE["root"]
        if target.is_file():
            initial_doc = STATE["single_file"].name

    try:
        httpd, port = create_server(args.host, args.port)
    except OSError as exc:
        print(f"无法启动本地服务：{exc}", file=sys.stderr)
        return 2

    # 0.0.0.0 不能直接当浏览器地址用，展示成回环地址
    browse_host = "127.0.0.1" if args.host in ("0.0.0.0", "::", "") else args.host
    if ":" in browse_host:
        browse_host = f"[{browse_host}]"
    url = f"http://{browse_host}:{port}/"
    if initial_doc:
        url += "#/" + urllib.parse.quote(initial_doc)

    # The native macOS window reads this stable, machine-readable line instead
    # of scraping the human-facing, colorized CLI banner below.
    if os.environ.get("MDREAD_EMBEDDED") == "1":
        print(f"MDREAD_READY_URL={url}", flush=True)

    exposed = args.host not in ("127.0.0.1", "localhost", "::1")

    print()
    print("  📖  mdread  —  Markdown 阅读器")
    print(f"  目录  {root or '未选择'}")
    print(f"  地址  \033[1;36m{url}\033[0m")
    if exposed:
        print(f"  \033[1;33m注意  正在监听 {args.host}，局域网内任何人都能读取该目录，且没有身份验证；\033[0m")
        print(f"  \033[1;33m      只在可信网络里这样做，用完请 Ctrl+C 停止。\033[0m")
    print("  停止  Ctrl+C")
    print(flush=True)

    if not args.no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n再见 👋")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
