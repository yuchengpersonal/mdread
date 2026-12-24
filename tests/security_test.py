#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""mdread 安全与协议回归测试（仅用标准库）。

跑法：
    python3 tests/security_test.py

它会临时起一个 mdread 服务（根目录是临时的沙箱目录），然后逐条验证：

  * 路径逃逸（.. / 绝对路径 / 符号链接）被拒
  * 通过 /api/doc 读隐藏文件、私钥、非文档扩展名被拒（root 常被设成 $HOME）
  * /api/save 的跨站写入（CSRF）被拒，合法写入可用且是原子替换
  * /api/asset 的类型白名单（不内联 HTML/JS，SVG 带 sandbox）
  * 关键安全响应头与页面 CSP 存在
  * HEAD、畸形 Content-Length、非法 Host、未知方法等协议边界
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MDREAD = ROOT / "mdread.py"
PORT = 7399
BASE = f"http://127.0.0.1:{PORT}"

PASS, FAIL = [], []


def check(name: str, ok: bool, detail: str = "") -> None:
    (PASS if ok else FAIL).append(name)
    mark = "PASS" if ok else "FAIL"
    print(f"  {mark}  {name}" + (f"  → {detail}" if detail else ""))


def request(path: str, method: str = "GET", headers: dict | None = None, body: bytes | None = None):
    """返回 (状态码, 响应头dict, body bytes)。HTTP 错误也正常返回，不抛异常。"""
    url = BASE + path
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers), exc.read()


def raw(data: bytes, timeout: float = 5.0) -> str:
    """裸 socket 请求，用于构造畸形报文；只返回状态行。"""
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=timeout) as sock:
            sock.sendall(data)
            chunks = []
            try:
                while sum(len(c) for c in chunks) < 4096:
                    piece = sock.recv(4096)
                    if not piece:
                        break
                    chunks.append(piece)
            except socket.timeout:
                pass
        head = b"".join(chunks).split(b"\r\n\r\n")[0]
        return head.decode("utf-8", "replace").split("\r\n")[0]
    except OSError as exc:
        return f"(连接失败: {exc})"


def make_sandbox() -> Path:
    sandbox = Path(tempfile.mkdtemp(prefix="mdread-sec-"))
    (sandbox / "ok.md").write_text("# hello\n", encoding="utf-8")
    (sandbox / "sub").mkdir()
    (sandbox / "sub" / "a.md").write_text("# sub\n", encoding="utf-8")
    (sandbox / "img").mkdir()
    (sandbox / "img" / "pic.png").write_bytes(
        b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    )
    (sandbox / "img" / "vec.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', encoding="utf-8"
    )
    # 不该被读到的文件
    private = sandbox / ".ssh"
    private.mkdir()
    (private / "id_rsa").write_text("PRIVATE-KEY\n", encoding="utf-8")
    (sandbox / ".env").write_text("SECRET=1\n", encoding="utf-8")
    (sandbox / "notes.txt").write_text("token\n", encoding="utf-8")
    (sandbox / "page.html").write_text("<script>alert(1)</script>", encoding="utf-8")
    (sandbox / "app.js").write_text("alert(1)", encoding="utf-8")
    # 逃逸用目标
    outside = sandbox.parent / "mdread-outside-secret.txt"
    outside.write_text("OUTSIDE-SECRET\n", encoding="utf-8")
    (sandbox / "link-to-outside.md").symlink_to(outside)
    return sandbox


def main() -> int:
    sandbox = make_sandbox()
    proc = subprocess.Popen(
        [sys.executable, str(MDREAD), str(sandbox), "--port", str(PORT), "--no-open", "--no-index"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    try:
        for _ in range(80):
            try:
                urllib.request.urlopen(f"{BASE}/api/config", timeout=0.5).read()
                break
            except Exception:
                if proc.poll() is not None:
                    print("服务启动失败：")
                    print(proc.stdout.read() if proc.stdout else "")
                    return 1
                time.sleep(0.1)
        else:
            print("服务未在 8 秒内就绪")
            return 1

        print("\n== 1. 路径逃逸与任意文件读取 ==")
        for probe in (
            "../../../etc/passwd",
            "..%2f..%2f..%2fetc%2fpasswd",
            "/etc/passwd",
            "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
            "sub/../../mdread-outside-secret.txt",
            "link-to-outside.md",          # 指向 root 外的符号链接
        ):
            code, _, _ = request("/api/doc?path=" + urllib.parse.quote(probe, safe=""))
            check(f"读取被拒：{probe[:34]}", code in (400, 403, 404), f"HTTP {code}")

        print("\n== 2. 只允许读可阅读的文档 ==")
        for probe in (".ssh/id_rsa", ".env", "notes.txt", "page.html", "app.js"):
            code, _, _ = request("/api/doc?path=" + urllib.parse.quote(probe, safe=""))
            check(f"读取被拒：{probe}", code == 404, f"HTTP {code}")
        for probe in ("ok.md", "sub/a.md"):
            code, _, body = request("/api/doc?path=" + urllib.parse.quote(probe, safe=""))
            ok = code == 200 and "text" in json.loads(body)
            check(f"正常可读：{probe}", ok, f"HTTP {code}")
        # 文件名里带 % 的（回归：曾被二次解码打不开）
        weird = sandbox / "100% 折扣.md"
        weird.write_text("# 折扣\n", encoding="utf-8")
        code, _, body = request("/api/doc?path=" + urllib.parse.quote("100% 折扣.md", safe=""))
        check("含 % 的文件名可正常读取", code == 200, f"HTTP {code}")

        print("\n== 3. 写入接口（CSRF 防护）==")
        payload = json.dumps({"path": "pwned.md", "text": "pwned"}).encode()
        cases = [
            ("跨站 Origin + text/plain", {"Origin": "https://evil.example", "Content-Type": "text/plain"}, payload),
            ("跨站 Origin + json", {"Origin": "https://evil.example", "Content-Type": "application/json"}, payload),
            ("不透明来源 Origin: null", {"Origin": "null", "Content-Type": "application/json", "X-Mdread": "1"}, payload),
            ("缺 X-Mdread 头", {"Content-Type": "application/json"}, payload),
            ("缺 Content-Type", {"X-Mdread": "1"}, payload),
        ]
        for name, headers, body in cases:
            code, _, _ = request("/api/save", "POST", headers, body)
            check(f"写入被拒：{name}", code in (403, 415), f"HTTP {code}")
        check("以上尝试都没有落盘", not (sandbox / "pwned.md").exists())

        for name, target in (
            ("路径逃逸", "../escaped.md"),
            ("绝对路径", "/tmp/escaped.md"),
            ("隐藏文件", ".ssh/id_rsa"),
            ("非文档扩展名", "notes.txt"),
        ):
            body = json.dumps({"path": target, "text": "x"}).encode()
            code, _, _ = request("/api/save", "POST",
                                 {"Content-Type": "application/json", "X-Mdread": "1"}, body)
            check(f"写入被拒：{name}", code in (400, 415), f"HTTP {code}")

        print("\n== 4. 合法写入与原子性 ==")
        _, _, original = request("/api/doc?path=ok.md")
        body = json.dumps({"path": "ok.md", "text": "# 改过了\n",
                           "baseRevision": json.loads(original)["revision"]}).encode()
        code, _, resp = request("/api/save", "POST",
                                {"Content-Type": "application/json", "X-Mdread": "1"}, body)
        ok = code == 200 and json.loads(resp).get("ok") is True
        check("合法写入成功", ok, f"HTTP {code}")
        check("内容确实写入磁盘", (sandbox / "ok.md").read_text(encoding="utf-8") == "# 改过了\n")
        leftovers = [p.name for p in sandbox.iterdir() if ".mdread-tmp" in p.name]
        check("没有遗留临时文件", not leftovers, str(leftovers))
        code, _, _ = request("/api/save", "POST",
                             {"Content-Type": "application/json", "X-Mdread": "1"}, b"[]")
        check("JSON 非对象被拒", code == 400, f"HTTP {code}")

        print("\n== 5. 静态资源类型白名单 ==")
        for probe, expect in (("page.html", None), ("app.js", None)):
            code, _, _ = request("/api/asset?path=" + urllib.parse.quote(probe, safe=""))
            check(f"不内联 {probe}", code == 415, f"HTTP {code}")
        code, headers, _ = request("/api/asset?path=img/pic.png")
        check("图片正常返回", code == 200 and headers.get("Content-Type") == "image/png", f"HTTP {code}")
        code, headers, _ = request("/api/asset?path=img/vec.svg")
        csp = headers.get("Content-Security-Policy", "")
        check("SVG 带 sandbox CSP", code == 200 and "sandbox" in csp, csp[:60])

        print("\n== 6. 安全响应头与 CSP ==")
        code, headers, _ = request("/api/config")
        for head in ("X-Content-Type-Options", "Referrer-Policy", "X-Frame-Options"):
            check(f"响应头 {head}", bool(headers.get(head)), headers.get(head, "(缺失)"))
        _, headers, body = request("/")
        page_csp = headers.get("Content-Security-Policy", "")
        check("页面有 CSP", bool(page_csp))
        check("CSP 禁止内联脚本", "script-src 'self'" in page_csp and "'unsafe-inline'" not in page_csp.split("script-src")[1].split(";")[0])
        check("页面确实返回 HTML", b"mdread" in body[:4000])

        print("\n== 7. 协议边界 ==")
        check("HEAD 可用", raw(b"HEAD / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").endswith("200 OK"),
              raw(b"HEAD / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"))
        check("非法 Host 被拒", "403" in raw(b"GET /api/config HTTP/1.1\r\nHost: evil.example\r\n\r\n"))
        check("未知路径 404", "404" in raw(b"GET /nope HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"))
        check("未知方法 501", "501" in raw(b"DELETE /api/doc HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"))
        for name, req in (
            ("Content-Length 非法", b"POST /api/save HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: abc\r\n\r\n"),
            ("Content-Length 负数", b"POST /api/save HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: -5\r\n\r\n"),
            ("Content-Length 过大", b"POST /api/save HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 99999999999\r\n\r\n"),
        ):
            line = raw(req)
            check(f"畸形请求有明确响应：{name}", ("400" in line or "413" in line), line)
        check("畸形请求后服务仍健康", raw(b"GET /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").endswith("200 OK"))

        print("\n== 8. 目录接口 ==")
        code, _, body = request("/api/dir?path=")
        entries = {e["name"] for e in json.loads(body)["entries"]}
        check("列目录不暴露隐藏项", ".ssh" not in entries and ".env" not in entries, str(sorted(entries)))
        check("列目录不暴露非文档", "notes.txt" not in entries and "page.html" not in entries)
        check("列目录包含正常文档", "ok.md" in entries and "sub" in entries)
        code, _, _ = request("/api/dir?path=" + urllib.parse.quote("../..", safe=""))
        check("目录逃逸被拒", code == 404, f"HTTP {code}")

    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        # 清理沙箱
        for p in sorted(sandbox.rglob("*"), reverse=True):
            try:
                p.unlink() if not p.is_dir() else p.rmdir()
            except OSError:
                pass
        try:
            sandbox.rmdir()
        except OSError:
            pass
        outside = sandbox.parent / "mdread-outside-secret.txt"
        outside.unlink(missing_ok=True)

    total = len(PASS) + len(FAIL)
    print(f"\n{'=' * 46}")
    print(f"结果：{len(PASS)}/{total} 通过")
    if FAIL:
        print("失败项：")
        for name in FAIL:
            print(f"  - {name}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
