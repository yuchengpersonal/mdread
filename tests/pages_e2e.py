#!/usr/bin/env python3
"""Actual static-only browser test, served at the GitHub Pages project prefix."""
from pathlib import Path
import argparse
import base64
import contextlib
import http.server
import os
import re
import tempfile
import threading
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a58kAAAAASUVORK5CYII=')

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw): super().__init__(*a, directory=str(ROOT/'docs'), **kw)
    def do_GET(self):
        if not self.path.startswith('/mdread/'):
            self.send_error(404); return
        self.path = self.path.removeprefix('/mdread')
        super().do_GET()
    def log_message(self, *args): pass

@contextlib.contextmanager
def static_server():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=srv.serve_forever, daemon=True); thread.start()
    try: yield f'http://127.0.0.1:{srv.server_port}/mdread/'
    finally: srv.shutdown(); srv.server_close(); thread.join()


def verify(browser, url, fixture, output_dir, engine):
    page = browser.new_page(viewport={'width':1440,'height':900}, accept_downloads=True, color_scheme='light')
    unexpected = []; errors = []
    def guard(route):
        # WebKit reports same-origin blob resource loads through the route API;
        # these are entirely local, not HTTP network traffic.
        if route.request.method != 'GET' or route.request.url.startswith(url+'api/') or not (route.request.url.startswith(url) or route.request.url.startswith('blob:'+url.split('/mdread/')[0]+'/') or route.request.url.startswith('data:')):
            unexpected.append(route.request.url); route.abort()
        else: route.continue_()
    page.route('**/*', guard)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url)
    expect(page.locator('#editor')).to_be_visible(); expect(page.locator('#editor')).to_have_value('')
    expect(page.locator('#btn-save')).to_be_disabled()
    # Demo is bundled, not fetched from an API. Actual Markdown, KaTeX and Mermaid.
    page.locator('#btn-open').click(); expect(page.locator('#web-open-overlay')).to_be_visible(); page.locator('#web-open-demo').click()
    expect(page.locator('#content h1')).to_contain_text('一页好文字'); expect(page.locator('#content table')).to_be_visible()
    expect(page.locator('#content .katex').first).to_be_visible(); expect(page.locator('#content .mermaid-block svg').first).to_be_visible(timeout=20000)
    page.locator('#btn-find').click(); page.locator('#find-input').fill('排版'); expect(page.locator('#find-count')).not_to_have_text('0/0'); page.locator('#find-close').click()
    page.keyboard.press('w'); expect(page.locator('body')).to_have_class(re.compile('fit-width'))
    page.keyboard.press('w'); expect(page.locator('body')).not_to_have_class(re.compile('fit-width'))
    if output_dir: page.screenshot(path=str(output_dir/f'{engine}-demo.png'))
    # Real folder upload with relative Markdown and image; remote image URLs and
    # hostile script/event attributes must not execute or initiate requests.
    folder = fixture/'Synthetic'; folder.mkdir(exist_ok=True)
    (folder/'01.md').write_text('# Local folder\n\n[Next](02.md)\n\n![local](dot.png)\n\n![remote](https://example.invalid/never-send)\n\n<img src="https://example.invalid/never-send2" onerror="window.bad=true"><script>window.bad=true</script>\n\n| A | B |\n|---|---|\n| 1 | 2 |\n')
    (folder/'02.md').write_text('# Second file\n\n[Back](01.md)\n')
    (folder/'dot.png').write_bytes(PNG)
    page.locator('#folder-picker').set_input_files(str(folder))
    expect(page.locator('#content h1')).to_contain_text('Local folder')
    local = page.locator('#content img[alt="local"]'); expect(local).to_have_attribute('src',re.compile('^blob:')); page.wait_for_function("document.querySelector('#content img[alt=local]')?.naturalWidth > 0")
    expect(page.locator('#content img[alt="remote"]')).not_to_have_attribute('src',re.compile('.+'))
    assert not page.evaluate('Boolean(window.bad)')
    page.locator('#content a').filter(has_text='Next').click(); expect(page.locator('#content h1')).to_contain_text('Second file')
    page.locator('#content a').filter(has_text='Back').click(); expect(page.locator('#content h1')).to_contain_text('Local folder')
    # Editing never rewrites the original. Memory save then intentional download.
    page.locator('#btn-edit').click(); edited='# Local folder edited\n\nPrivate synthetic data 2026: 測試\n'
    page.locator('#editor').fill(edited); page.wait_for_timeout(900)
    expect(page.locator('#web-status')).to_contain_text('1 份修改待下载')
    # Selecting new files cannot silently discard modified browser-only copies.
    page.once('dialog', lambda dialog: dialog.dismiss())
    page.locator('#file-picker').set_input_files(str(folder/'02.md'))
    expect(page.locator('#editor')).to_have_value(edited)
    page.locator('#btn-edit').click(); expect(page.locator('#content h1')).to_contain_text('Local folder edited')
    with page.expect_download() as d: page.locator('#btn-save').click()
    assert d.value.suggested_filename=='01.md'; assert d.value.path().read_text()==edited
    assert (folder/'01.md').read_text().startswith('# Local folder\n')
    expect(page.locator('#web-status')).to_contain_text('仅当前标签页')
    # Static export uses base-path-correct local styles in the print preview.
    page.locator('#btn-export').click(); expect(page.locator('#pdf-export-save')).to_be_enabled(timeout=15000)
    frame=page.frame_locator('#pdf-export-frame'); expect(frame.locator('h1')).to_contain_text('Local folder edited')
    links=frame.locator('link[rel=stylesheet]').evaluate_all('(nodes)=>nodes.map(n=>n.href)'); assert all(x.startswith(url+'view/') for x in links),links
    page.keyboard.press('Escape'); expect(page.locator('#pdf-export-overlay')).to_be_hidden()
    # New document, in-place filename rename without changing H1, save by download.
    page.locator('#btn-new').click(); expect(page.locator('#editor')).to_be_visible(); body='# Original heading\n\nText & 中文\n'
    page.locator('#editor').fill(body); page.locator('#crumb-name').click(); page.locator('#crumb-rename').fill('Renamed draft'); page.locator('#crumb-rename').press('Enter')
    with page.expect_download() as nd: page.locator('#btn-save').click()
    assert nd.value.suggested_filename=='Renamed draft.md'; assert nd.value.path().read_text()==body
    assert page.evaluate("!Object.keys(localStorage).some(k=>k.includes('draft')||k.includes('positions')||k.includes('recent'))")
    assert not page.evaluate("Object.keys(localStorage).some(k=>String(localStorage[k]).includes('Private synthetic data'))")
    if page.evaluate('typeof indexedDB.databases === "function"'):
        assert not page.evaluate("(async()=> (await indexedDB.databases()).some(x=>x.name==='mdread-temporary-files'))()")
    assert not page.evaluate("sessionStorage.getItem('mdread:virtual-workspace')")
    assert not unexpected,unexpected; assert not errors,errors
    page.close()
    # Responsive real mobile viewport with touch: new doc, preview, open dialog.
    mobile=browser.new_page(viewport={'width':390,'height':844},has_touch=True,color_scheme='dark',accept_downloads=True)
    mobile.route('**/*', guard); mobile.goto(url); expect(mobile.locator('#editor')).to_be_visible()
    mobile.locator('#editor').fill('# 手机也能读\n\n这是纯前端示例。')
    mobile.locator('#btn-edit').click(); expect(mobile.locator('#content h1')).to_contain_text('手机也能读'); assert mobile.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    if output_dir: mobile.screenshot(path=str(output_dir/f'{engine}-mobile.png'))
    mobile.close(); assert not unexpected,unexpected
    print(f'{engine}: static prefix /mdread/, new/read/edit/download, folder/link/image, formula/diagram, search/fit/PDF preview, mobile and privacy PASS',flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__); parser.add_argument('--engine',choices=['chromium','webkit'],default='chromium'); parser.add_argument('--screenshots',type=Path); args=parser.parse_args()
    (ROOT/'tmp').mkdir(exist_ok=True)
    if args.screenshots:
        args.screenshots=args.screenshots.resolve(); args.screenshots.relative_to(ROOT); args.screenshots.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='pages-test-',dir=ROOT/'tmp') as tmp, static_server() as url, sync_playwright() as p:
        env=dict(os.environ,TMPDIR=tmp); runner=getattr(p,args.engine)
        with runner.launch(env=env) as browser: verify(browser,url,Path(tmp),args.screenshots,args.engine)

if __name__=='__main__': main()
