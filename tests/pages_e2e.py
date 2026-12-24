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


def verify_picker(browser, url, engine, fixture):
    # Native handle fixtures run the actual application entry points; the
    # OS-owned dialog itself is not simulated as a network upload.
    context=browser.new_context(viewport={'width':1440,'height':900})
    context.add_init_script(r'''window.pickerCalls=[];window.readPaths=[];window.pickerResult="success";
      const handle=(name,text,mime="text/markdown")=>({kind:"file",name,getFile:async()=>{readPaths.push(name);return new File([text],name,{type:mime})}});
      const directory=(name,children)=>({kind:"directory",name,async *entries(){for(const e of children)yield [e.name,e]}});
      const check=()=>{if(pickerResult==="cancel")throw new DOMException("Canceled","AbortError");if(pickerResult==="denied")throw new DOMException("Denied","NotAllowedError")};
      Object.defineProperty(window,"showOpenFilePicker",{configurable:true,value:async options=>{pickerCalls.push(["file",options]);check();return [handle("native.md","# Native file"),handle("other.md","# Other document")]}});
      Object.defineProperty(window,"showDirectoryPicker",{configurable:true,value:async options=>{pickerCalls.push(["folder",options]);check();return directory("Native folder",[
        handle("01.md","# Native folder\n\n[Next](sub/02.md)\n\n![native image](dot.png)"),
        handle("dot.png",Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a58kAAAAASUVORK5CYII="),c=>c.charCodeAt(0)),"image/png"),
        directory("sub",[handle("02.md","# Native relative link\n\n[Back](../01.md)")]),
        directory(".secret",[handle("ignore.md","# Never read")]),
        directory("node_modules",[handle("ignore-dependency.md","# Never read")])
      ])}});
    ''')
    requests=[];errors=[];unexpected=[]
    pg=context.new_page()
    def guard(route):
        if route.request.method!='GET' or not (route.request.url.startswith(url) or route.request.url.startswith('blob:'+url.split('/mdread/')[0]+'/') or route.request.url.startswith('data:')):unexpected.append(route.request.url);route.abort()
        else:route.continue_()
    pg.route('**/*',guard);pg.on('request',lambda r:requests.append(r.url) if r.url.startswith(('http://','https://')) else None);pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.goto(url,wait_until='networkidle');initial=len(requests)
    def open_dialog():pg.locator('#btn-open').click();expect(pg.locator('#web-open-overlay')).to_be_visible()
    open_dialog();expect(pg.locator('#web-open-privacy')).to_have_text('仅本地读取，不会上传。')
    pg.locator('#web-open-file').click();expect(pg.locator('#content h1')).to_contain_text('Native file')
    assert pg.evaluate('pickerCalls[0][1].multiple') is True
    open_dialog();pg.locator('#web-open-folder').click();expect(pg.locator('#content h1')).to_contain_text('Native folder')
    assert pg.evaluate('pickerCalls[1][1]')=={'mode':'read'}
    expect(pg.locator('#content img[alt="native image"]')).to_have_attribute('src',re.compile('^blob:'));pg.wait_for_function("document.querySelector('#content img[alt=\"native image\"]')?.naturalWidth > 0")
    assert 'ignore.md' not in pg.evaluate('readPaths') and 'ignore-dependency.md' not in pg.evaluate('readPaths')
    pg.locator('#content a').filter(has_text='Next').click();expect(pg.locator('#content h1')).to_contain_text('Native relative link')
    pg.locator('#content a').filter(has_text='Back').click();expect(pg.locator('#content h1')).to_contain_text('Native folder')
    pg.evaluate("pickerResult='cancel'");open_dialog();pg.locator('#web-open-folder').click();expect(pg.locator('#content h1')).to_contain_text('Native folder')
    pg.evaluate("pickerResult='denied'");open_dialog();pg.locator('#web-open-file').click();expect(pg.locator('#toast')).to_contain_text('系统选择失败')
    expect(pg.locator('#content h1')).to_contain_text('Native folder')
    pg.evaluate("pickerResult='success'")
    pg.locator('#btn-edit').click();edited='# Keep dirty local copy\n';pg.locator('#editor').fill(edited);pg.wait_for_timeout(800)
    pg.once('dialog',lambda d:d.dismiss());open_dialog();pg.locator('#web-open-file').click()
    expect(pg.locator('#editor')).to_have_value(edited)
    pg.locator('#btn-edit').click();expect(pg.locator('#content h1')).to_contain_text('Keep dirty local copy')
    # Replacement is now explicitly allowed; no write to a source handle.
    pg.once('dialog',lambda d:d.accept())
    # User can explicitly switch to the old picker if the native one rejects a
    # location. No automatic second dialog and no original-file write.
    open_dialog();pg.locator('#web-open-compat').click()
    expect(pg.locator('#web-open-privacy')).to_contain_text('文件仍在本地')
    with pg.expect_file_chooser() as chooser:pg.locator('#web-open-file').click()
    chooser.value.set_files({'name':'compat.md','mimeType':'text/markdown','buffer':b'# Compatibility file'})
    expect(pg.locator('#content h1')).to_contain_text('Compatibility file')
    folder=fixture/'PickerFallback';folder.mkdir(exist_ok=True);(folder/'read.md').write_text('# Compatibility folder')
    open_dialog()
    with pg.expect_file_chooser() as chooser:pg.locator('#web-open-folder').click()
    chooser.value.set_files(str(folder));expect(pg.locator('#content h1')).to_contain_text('Compatibility folder')
    open_dialog();pg.locator('#web-open-compat').click();expect(pg.locator('#web-open-privacy')).to_have_text('仅本地读取，不会上传。')
    pg.locator('#web-open-file').click();expect(pg.locator('#content h1')).to_contain_text('Native file')
    assert len(requests)==initial and not unexpected and not errors,(requests[initial:],unexpected,errors)
    context.close()
    # A browser without the modern API retains the same one-click input.
    context=browser.new_context()
    context.add_init_script('Object.defineProperty(window,"showOpenFilePicker",{configurable:true,value:undefined});Object.defineProperty(window,"showDirectoryPicker",{configurable:true,value:undefined})')
    pg=context.new_page();pg.goto(url);pg.locator('#btn-open').click()
    expect(pg.locator('#web-open-privacy')).to_contain_text('文件仍在本地')
    expect(pg.locator('#web-open-compat')).to_be_hidden()
    with pg.expect_file_chooser() as chooser:pg.locator('#web-open-file').click()
    chooser.value.set_files({'name':'fallback.md','mimeType':'text/markdown','buffer':b'# Fallback file'})
    expect(pg.locator('#content h1')).to_contain_text('Fallback file')
    context.close()
    print(f'{engine}: native read-only handle integration, relative folder navigation, cancel/denial, and actual compatibility picker PASS',flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__); parser.add_argument('--engine',choices=['chromium','webkit'],default='chromium'); parser.add_argument('--screenshots',type=Path); args=parser.parse_args()
    (ROOT/'tmp').mkdir(exist_ok=True)
    if args.screenshots:
        args.screenshots=args.screenshots.resolve(); args.screenshots.relative_to(ROOT); args.screenshots.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='pages-test-',dir=ROOT/'tmp') as tmp, static_server() as url, sync_playwright() as p:
        env=dict(os.environ,TMPDIR=tmp); runner=getattr(p,args.engine)
        with runner.launch(env=env) as browser:
            verify(browser,url,Path(tmp),args.screenshots,args.engine)
            verify_picker(browser,url,args.engine,Path(tmp))

if __name__=='__main__': main()
