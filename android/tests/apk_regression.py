"""Exercise the exact packaged Android assets with the SAF bridge mocked.

The browser verifies shared UI/state and request boundaries, not Android Java,
ContentResolver, WebView rendering or the real system picker. Run native QA too.
"""
import argparse
import json
import mimetypes
import re
from pathlib import Path
import unittest
from urllib.parse import parse_qs, urlparse
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
APK = ROOT / 'android/dist/mdread-android-1.0.10.apk'
TEXT = '# 项目计划\n\n保留正文。\n\n- [ ] 准备\n'
ORIGINAL = '# 原始文档\n\n## 小节\n\n查找测试\n\n- [ ] 不可写回\n'
BRIDGE = '''window.calls = [];
window.MdreadAndroid = {
  pick() { calls.push(['pick']); },
  createDocument(name, text) { calls.push(['create', name, text]); },
  bars(dark, color) { calls.push(['bars', dark, color]); },
  print(title) { calls.push(['print', title]); },
  printStillLoading() { calls.push(['print-loading']); },
  openLink(url) { calls.push(['link', url]); }
};'''

class AndroidAPKTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch()
        with ZipFile(APK) as apk:
            cls.assets = {n[len('assets/reader'):]: apk.read(n) for n in apk.namelist()
                          if n.startswith('assets/reader/view/') and not n.endswith('/')}

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def page(self, docs=None, width=390, height=844, draft=None):
        self.docs = docs or {}
        self.writes = []
        self.page_errors = []
        page = self.browser.new_page(viewport={'width': width,'height': height},
                                     is_mobile=True, has_touch=True)
        self.addCleanup(page.close)
        page.on('pageerror', lambda error: self.page_errors.append(str(error)))
        page.add_init_script(BRIDGE + (
            f'localStorage.setItem("mdread:new-document", {json.dumps(json.dumps(draft))});'
            if draft else ''))
        def route(r):
            uri = urlparse(r.request.url)
            path = uri.path
            q = parse_qs(uri.query)
            if r.request.method != 'GET':
                self.writes.append((path,r.request.method))
                return r.fulfill(status=405,json={'error':'只读'})
            if path == '/':
                return r.fulfill(body=self.assets['/view/index.html'],content_type='text/html')
            if path.startswith('/view/'):
                body = self.assets.get(path)
                if body is None: return r.fulfill(status=404)
                return r.fulfill(body=body,content_type=mimetypes.guess_type(path)[0] or 'application/octet-stream')
            name = q.get('path',[''])[0]
            entries = [{'name': n,'path':n,'type':'file','size':len(v.encode()),'mtime':1}
                       for n,v in self.docs.items()]
            if path == '/api/config':
                return r.fulfill(json={'app':'mdread','version':'Android 1.0.10',
                    'root':'/fixture' if self.docs else '', 'empty':not self.docs,
                    'singleFile':next(iter(self.docs)) if len(self.docs)==1 else '',
                    'canCreate':False})
            if path == '/api/dir': return r.fulfill(json={'path':name,'entries':entries})
            if path == '/api/index': return r.fulfill(json={'ready':True,'files':list(self.docs),'count':len(entries)})
            if path == '/api/doc':
                if name not in self.docs: return r.fulfill(status=404,json={'error':'not found'})
                v = self.docs[name]
                return r.fulfill(json={'name':name,'path':name,'dir':'','text':v,'size':len(v.encode()),'mtime':1})
            if path == '/api/watch': return r.fulfill(json={'exists': name in self.docs,'mtime':1,'size':len(self.docs.get(name,'').encode())})
            if path == '/api/link-targets': return r.fulfill(json={n:'document' for n in self.docs})
            return r.fulfill(status=404,json={})
        page.route('https://mdread.invalid/**', route)
        page.goto('https://mdread.invalid/')
        return page

    def check_geometry(self,page,width):
        buttons = page.locator('.topbar .icon-btn:visible').all()
        left = 0
        bar = page.locator('.topbar').bounding_box()
        for btn in buttons:
            r=btn.bounding_box()
            self.assertGreaterEqual(r['width'],48)
            self.assertGreaterEqual(r['height'],48)
            self.assertGreaterEqual(r['x'],left+1)
            self.assertLessEqual(r['x']+r['width'],width)
            self.assertLessEqual(abs(r['y']+r['height']/2-(bar['y']+(bar['height']-1)/2)),.6)
            left=r['x']+r['width']
            if btn.is_enabled():
                self.assertTrue(btn.evaluate('b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+1,r.y+r.height/2)) && b.contains(document.elementFromPoint(r.right-1,r.y+r.height/2));}'))
        title=page.locator('#crumb-name').bounding_box()
        self.assertGreaterEqual(title['width'],24)
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_native_save_cancel_error_success(self):
        page=self.page()
        expect(page.locator('#editor')).to_be_visible()
        expect(page.locator('#editor')).not_to_be_focused()
        expect(page.locator('#btn-save')).to_be_disabled()
        page.locator('#editor').fill(TEXT)
        expect(page.locator('#crumb-name')).to_have_text('项目计划')
        page.locator('#crumb-name').tap()
        page.locator('#crumb-rename').fill('工作笔记')
        page.locator('#crumb-rename').press('Enter')
        expect(page.locator('#editor')).to_have_value(TEXT)
        page.locator('#btn-edit').tap()
        expect(page.locator('#content h1')).to_contain_text('项目计划')
        page.wait_for_timeout(250)
        page.keyboard.press('Control+r')
        expect(page.locator('#editor')).to_have_value(TEXT)
        page.keyboard.press('Control+s')
        expect(page.locator('#btn-save')).to_be_disabled()
        expect(page.locator('#editor')).to_have_js_property('readOnly',True)
        self.assertEqual(page.evaluate('calls.filter(c=>c[0]==="create")'),[['create','工作笔记.md',TEXT]])
        page.evaluate('window.mdreadNewFileResult({canceled:true})')
        expect(page.locator('#editor')).to_have_value(TEXT)
        expect(page.locator('#btn-save')).to_be_enabled()
        page.locator('#btn-save').tap()
        page.evaluate('window.mdreadNewFileResult({error:"模拟写入失败"})')
        expect(page.locator('#toast')).to_contain_text('模拟写入失败')
        self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("mdread:new-document")).text'),TEXT)
        page.locator('#btn-save').tap()
        page.evaluate('window.mdreadNewFileResult({saved:true})')
        self.assertIsNone(page.evaluate('localStorage.getItem("mdread:new-document")'))
        self.docs['工作笔记.md']=TEXT
        page.reload()
        expect(page.locator('#content h1')).to_contain_text('项目计划')
        expect(page.locator('#crumb-name')).to_have_text('工作笔记.md')
        self.assertEqual(self.writes,[])
        self.assertEqual(self.page_errors,[])

    def test_existing_read_only_from_keyboard_and_task_list(self):
        page=self.page({'原始.md':ORIGINAL})
        expect(page.locator('#content h1')).to_contain_text('原始文档')
        expect(page.locator('#content input[type=checkbox]')).to_be_disabled()
        for key in ['Control+r','e','Control+s','Meta+r','Meta+s']:
            page.keyboard.press(key)
            expect(page.locator('#editor')).to_be_hidden()
        page.evaluate('window.mdreadToggleEdit(); window.mdreadMenu("save")')
        expect(page.locator('#editor')).to_be_hidden()
        expect(page.locator('#btn-save')).to_be_disabled()
        page.locator('#btn-find').tap()
        page.locator('#find-input').fill('查找测试')
        expect(page.locator('#find-count')).to_have_text('1/1')
        self.assertTrue(page.evaluate('window.mdreadAndroidBack()'))
        page.keyboard.press('Control+o')
        self.assertIn(['pick'],page.evaluate('calls'))
        page.locator('#btn-menu').tap()
        page.locator('#btn-new-side').tap()
        expect(page.locator('#editor')).to_be_visible()
        expect(page.locator('#editor')).to_have_value('')
        self.assertEqual(self.writes,[])
        self.assertEqual(self.page_errors,[])

    def test_restored_draft_reaches_same_editor(self):
        page=self.page(draft={'title':'恢复','text':TEXT,'version':2})
        expect(page.locator('#editor')).to_have_value(TEXT)
        expect(page.locator('#crumb-name')).to_have_text('恢复')
        page.locator('#btn-open').tap()
        self.assertIn(['pick'],page.evaluate('calls'))
        self.assertEqual(page.evaluate('JSON.parse(localStorage.getItem("mdread:new-document")).text'),TEXT)
        page.locator('#btn-menu').tap()
        page.locator('#btn-new-side').tap()
        expect(page.locator('#btn-menu')).to_have_attribute('aria-expanded','false')
        expect(page.locator('#editor')).to_have_value(TEXT)

    def test_folder_browse_and_native_print(self):
        page=self.page({'原始.md':ORIGINAL,'二.md':'# 第二份\n'})
        expect(page.locator('#btn-menu')).to_have_attribute('aria-expanded','true')
        page.locator('#tree .node').filter(has_text='原始.md').tap()
        expect(page.locator('#content h1')).to_contain_text('原始文档')
        expect(page.locator('#btn-menu')).to_have_attribute('aria-expanded','false')
        page.locator('#btn-export').tap()
        page.wait_for_function('calls.some(c=>c[0]==="print")')
        self.assertIn(['print','原始'],page.evaluate('calls'))
        self.assertEqual(self.writes,[])

    def test_fit_width_tablet_and_phone(self):
        prose = '长文本随着实际阅读区域宽度自然换行。' * 16
        doc = f'# 适宽回归\n\n{prose}\n\n| 阶段 | 内容 |\n| --- | --- |\n| 提交 | {prose} |\n'
        page = self.page({'适宽.md': doc}, 1440, 900)
        expect(page.locator('#content .table-cell').last).to_be_visible()
        page.locator('#btn-display').tap()
        page.locator('#display-popover [data-reading-width="fit"]').tap()
        expect(page.locator('body')).to_have_class(re.compile(r'\bfit-width\b'))
        def assert_geometry():
            result = page.evaluate("""() => {
              const article = document.querySelector('.markdown-body');
              const p = article.querySelector('p').getBoundingClientRect();
              const wrap = article.querySelector('.table-wrap').getBoundingClientRect();
              const inner = article.querySelector('tbody td:last-child .table-cell');
              const td = inner.parentElement;
              const cs = getComputedStyle(td);
              const area = document.querySelector('#read-area');
              return {paragraph:p.width, table:wrap.width, inner:inner.getBoundingClientRect().width,
                available:td.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),
                max:getComputedStyle(inner).maxInlineSize, overflow:area.scrollWidth-area.clientWidth};
            }""")
            self.assertLessEqual(abs(result['paragraph']-result['table']),1)
            self.assertLessEqual(abs(result['inner']-result['available']),2)
            self.assertEqual(result['max'],'none')
            self.assertLessEqual(result['overflow'],1)
        assert_geometry()
        page.keyboard.press('Escape')
        page.set_viewport_size({'width':390,'height':844})
        assert_geometry()
        self.assertEqual(self.writes,[])
        self.assertEqual(self.page_errors,[])

    def test_toolbar_narrow_and_wide(self):
        for width,height in [(280,645),(320,720),(390,844),(780,390),(1024,768)]:
            with self.subTest(width=width):
                p=self.page({'原始文档.md':ORIGINAL},width,height)
                expect(p.locator('#content h1')).to_contain_text('原始文档')
                self.check_geometry(p,width)
                if width == 280:
                    p.locator('#btn-menu').tap()
                    expect(p.locator('#btn-export-side')).to_be_visible()
                    p.locator('#btn-export-side').tap()
                    p.wait_for_function('calls.some(c=>c[0]==="print")')
                p.keyboard.press('Control+n')
                expect(p.locator('#editor')).to_be_visible()
                p.locator('#editor').fill(TEXT)
                self.check_geometry(p,width)
                p.locator('#crumb-name').tap()
                expect(p.locator('#crumb-rename')).to_be_visible()
                if width<=820: self.assertGreaterEqual(p.locator('#crumb-rename').bounding_box()['width'],120)
                p.locator('#crumb-rename').press('Escape')
                self.assertEqual(self.page_errors,[])

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--apk',type=Path,default=APK)
    args=parser.parse_args()
    APK=args.apk.resolve()
    unittest.main(argv=[__file__],verbosity=2)
