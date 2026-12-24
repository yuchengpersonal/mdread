#!/usr/bin/env python3
"""Build the self-contained browser edition into docs/ for GitHub Pages.

The native window and Python server continue to use view/index.html. Only
this generated entry enables the isolated, in-memory browser-file workflow.
Run with --check to verify the checked-in static assets match source.
"""
import argparse
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'view'
DOCS = ROOT / 'docs'
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "img-src blob: data:; font-src 'self' data:; connect-src 'none'; "
       "media-src blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'")
DEMO = '''# 一页好文字

这是 **mdread Web** 的虚构演示文档。文件内容只在当前标签页处理，不会上传。点击编辑图标切换源码，点击下载图标保存副本。

## 排版与表格

> 好的 Markdown 排版，让写作和阅读都更舒服。

| 功能 | 说明 |
| --- | --- |
| 阅读 | 主题、字号、适宽与大纲 |
| 编辑 | 源码与预览来回切换 |
| 保存 | 下载本地副本，原文件不变 |

- [x] 本地渲染
- [ ] 写下自己的想法

## 公式

行内公式 $E=mc^2$ 与块级公式：

$$
\\sum_{k=1}^n k=\\frac{n(n+1)}{2}
$$

## 流程图

```mermaid
flowchart LR
  A[打开文档] --> B[阅读或编辑]
  B --> C[下载副本]
```

## 代码

```javascript
const message = 'Hello, Markdown';
console.log(message);
```
'''
DIALOG = '''<div class="overlay hidden" id="web-open-overlay" role="dialog" aria-modal="true" aria-labelledby="web-open-title">
  <div class="panel web-open-panel">
    <header class="dialog-head"><div><h2 id="web-open-title">打开 Markdown</h2><p id="web-open-privacy">仅本地读取，不会上传。</p></div>
    <button class="icon-btn" type="button" id="web-open-cancel" aria-label="取消"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
    <div class="web-open-options">
      <button type="button" id="web-open-file" class="web-open-option"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 13h6M9 17h6"/></svg><span><strong>打开文件</strong><small>选择一个或多个 Markdown 文档</small></span><span aria-hidden="true">›</span></button>
      <button type="button" id="web-open-folder" class="web-open-option"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h7l2 2h9v11H3z"/></svg><span><strong>打开文件夹</strong><small>浏览文件树、相对链接及本地图片</small></span><span aria-hidden="true">›</span></button>
      <button type="button" id="web-open-demo" class="web-open-option"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5"/></svg><span><strong>体验示例</strong><small>通过虚构文档体验公式、图表和排版</small></span><span aria-hidden="true">›</span></button>
    </div>
    <footer class="web-open-foot"><span>关闭或刷新页面会清空文件；请下载修改后的副本，不覆盖原文件。</span><button type="button" id="web-open-compat" class="web-open-compat hidden" aria-pressed="false">兼容选择器</button></footer>
  </div>
</div>
<input id="folder-picker" type="file" class="hidden" webkitdirectory multiple />
'''
CSS = '''/* Static browser edition only. */
.web-status {font-size:11px; white-space:nowrap; color:var(--muted); flex:none; padding:4px 8px; border-radius:999px; background:var(--surface-2);}
.web-open-panel {width:min(440px,calc(100vw - 32px)); max-height:calc(100dvh - 32px); overflow:auto;}
.web-open-options {display:grid; gap:9px; padding:16px;}
.web-open-option {width:100%; display:grid; grid-template-columns:36px 1fr 16px; align-items:center; gap:12px; text-align:left; border:1px solid var(--border); border-radius:12px; padding:14px; background:var(--surface); cursor:pointer; color:var(--text);}
.web-open-option:hover {background:var(--surface-2); border-color:var(--accent);}
.web-open-option svg {width:26px;height:26px; fill:none;stroke:var(--accent);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;}
.web-open-option strong,.web-open-option small {display:block;}.web-open-option strong {font-size:14px;color:var(--text-strong);}.web-open-option small {margin-top:3px; font-size:12px;color:var(--muted);}
.web-open-option span:last-child {font-size:21px;color:var(--muted);}
.web-open-foot {padding:0 16px 16px; font-size:12px;line-height:1.6;color:var(--muted); display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:5px;}
.web-open-compat {font:inherit; color:var(--muted); border:0; background:transparent; padding:4px 0; cursor:pointer; white-space:nowrap;}
.web-open-compat[aria-pressed="true"],.web-open-compat:hover {color:var(--accent);text-decoration:underline;}
html[data-mdread-static] #editor-hint { order:2; position:static; flex:none; width:auto; height:auto; clip-path:none; padding:6px 16px; color:var(--muted); background:var(--surface-2); border-top:1px solid var(--border); font-size:11px; line-height:1.4; }
@media(max-width:860px){.web-status{display:none;}.web-open-options{padding:12px;}.web-open-option{padding:12px;}}
'''

def render_index():
    page = (SOURCE / 'index.html').read_text()
    page = page.replace('<html lang="zh-CN"', '<html data-mdread-static="1" lang="zh-CN"', 1)
    page = page.replace('<meta charset="UTF-8" />', f'<meta charset="UTF-8" />\n<meta http-equiv="Content-Security-Policy" content="{CSP}">\n<meta name="referrer" content="no-referrer">', 1)
    page = page.replace('<title>mdread</title>', '<title>mdread Web · 本地 Markdown 阅读与编辑</title>')
    page = page.replace('placeholder="从这里开始写 Markdown…"', 'placeholder="从这里开始写 Markdown…\n或点击上方文件夹打开文件、体验示例"')
    page = page.replace('"/view/', '"view/')
    icon = base64.b64encode((SOURCE / 'icon.svg').read_bytes()).decode()
    page = page.replace('href="view/icon.svg"', f'href="data:image/svg+xml;base64,{icon}"')
    page = page.replace('<link rel="stylesheet" href="view/style.css" />', '<link rel="stylesheet" href="view/style.css" />\n<link rel="stylesheet" href="web.css" />')
    page = page.replace('<div class="topbar-tools"', '<span id="web-status" class="web-status" role="status">仅当前标签页 · 本地处理</span>\n    <div class="topbar-tools"', 1)
    page = page.replace('编辑已有文档时会自动保存；新建文档的草稿会自动保留，按 <kbd>⌘</kbd><kbd>S</kbd> 保存为文件。', '网页版的文件内容仅保留在当前标签页。按 <kbd>⌘</kbd><kbd>S</kbd> 下载文件；刷新或关闭前请确认已保存。')
    page = page.replace('<input id="file-picker"', DIALOG+'\n<input id="file-picker"', 1)
    page = page.replace('<script src="view/app.js"></script>', '<script src="web-demo.js"></script>\n<script src="view/app.js"></script>', 1)
    return '<!-- Generated by scripts/build-pages.py; edit view/ and the generator. -->\n'+page

def expected_files():
    # Only runtime assets. Do not package developer reports, files or examples
    # from an arbitrary directory; the demo is deliberately synthetic above.
    yield DOCS / 'index.html', render_index().encode()
    yield DOCS / '.nojekyll', b''
    yield DOCS / 'web.css', CSS.encode()
    yield DOCS / 'web-demo.js', ('window.mdreadWebDemo = '+json.dumps(DEMO, ensure_ascii=False)+';\n').encode()
    # Explicit tracked runtime manifest prevents inadvertent inclusion of local
    # data, screenshots or unrelated files if someone adds them under view/.
    for name in (ROOT / 'scripts/pages-assets.txt').read_text().splitlines():
        relative = Path(name)
        if not name or relative.is_absolute() or '..' in relative.parts:
            raise ValueError(f'Unsafe asset name: {name}')
        p = SOURCE / relative
        if not p.is_file() or p.is_symlink() or not p.resolve().is_relative_to(SOURCE.resolve()):
            raise ValueError(f'Unexpected static asset: {name}')
        yield DOCS / 'view' / relative, p.read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    want = dict(expected_files()); generated = DOCS / 'view'
    extra = {p for p in generated.rglob('*') if p.is_file()} - set(want)
    if args.check:
        bad = [str(p.relative_to(ROOT)) for p, data in want.items() if not p.is_file() or p.read_bytes() != data]
        bad += [str(p.relative_to(ROOT)) for p in extra]
        if bad: raise SystemExit('Static Pages files are stale: '+', '.join(bad))
        print(f'Pages build verified: {len(want)} files')
        return
    # Only remove obsolete generated runtime files, not documentation.
    for p in extra: p.unlink()
    for p, data in want.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        if not p.exists() or p.read_bytes() != data: p.write_bytes(data)
    print(f'Pages build: {len(want)} files → docs/')

if __name__ == '__main__': main()
