"""End-to-end checks for the new-document home page."""

from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def reader(work, target=None):
    env = dict(os.environ, TMPDIR=str(work), MDREAD_EMBEDDED='1', PYTHONDONTWRITEBYTECODE='1')
    command = [sys.executable, str(ROOT / 'mdread.py')]
    if target:
        command.append(str(target))
    command.extend(['--port', '0', '--no-open'])
    with subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True) as server:
        try:
            url = next(line.partition('=')[2].strip() for line in server.stdout
                       if line.startswith('MDREAD_READY_URL='))
            yield url
        finally:
            server.terminate()
            server.wait(timeout=10)


def rename(page, name):
    page.click('#crumb-name')
    page.fill('#crumb-rename', name)
    page.press('#crumb-rename', 'Enter')


class ComposerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def page_for(self, url):
        page = self.browser.new_page(viewport={'width': 1200, 'height': 820})
        self.addCleanup(page.close)
        page.add_init_script('window.showSaveFilePicker = undefined;')
        page.goto(url)
        expect(page.locator('#editor')).to_be_visible()
        return page

    def test_startup_lands_on_the_new_document_page(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'one.md').write_text('# One\n', encoding='utf-8')
            (root / 'two.md').write_text('# Two\n', encoding='utf-8')
            with reader(root, root) as url:
                page = self.page_for(url)
                expect(page.locator('#crumb-name')).to_have_text('未命名文档')
                expect(page.locator('#editor')).to_be_focused()
                expect(page.locator('#editor')).to_be_visible()
                expect(page.locator('#btn-save')).to_be_disabled()
                expect(page.locator('#btn-edit')).to_be_enabled()
                self.assertEqual(page.locator('.composer-bar').count(), 0)
                self.assertEqual(page.locator('#recent-list').count(), 0)
                rename(page, '新文档')
                expect(page.locator('#btn-save')).to_be_enabled()
                page.fill('#editor', '正文')
                expect(page.locator('#btn-edit')).to_be_enabled()

    def test_new_document_is_written_and_opened_in_the_workspace(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'one.md').write_text('# One\n', encoding='utf-8')
            (root / 'two.md').write_text('# Two\n', encoding='utf-8')
            with reader(root, root) as url:
                page = self.page_for(url)
                rename(page, '产品想法')
                page.fill('#editor', '## 背景\n\n这是正文。\n')
                page.click('#btn-save')
                expect(page.locator('body')).not_to_have_class(__import__('re').compile(r'\bcomposing\b'))
                expect(page.locator('#crumb-name')).to_have_text('产品想法.md')
                expect(page.locator('#editor')).to_have_value('## 背景\n\n这是正文。\n')
                page.keyboard.press('Meta+r')
                expect(page.locator('#content h2')).to_contain_text('背景')
                self.assertEqual((root / '产品想法.md').read_text(encoding='utf-8'),
                                 '## 背景\n\n这是正文。\n')
                # The new file is part of the workspace and can be edited through the normal save flow.
                page.wait_for_timeout(250)
                page.keyboard.press('Meta+r')
                expect(page.locator('#editor')).to_be_visible()
                page.fill('#editor', '# 产品想法\n\n修改后的正文。\n')
                page.keyboard.press('Meta+s')
                page.wait_for_timeout(400)
                self.assertEqual((root / '产品想法.md').read_text(encoding='utf-8'),
                                 '# 产品想法\n\n修改后的正文。\n')

    def test_existing_name_is_numbered_instead_of_overwritten(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'one.md').write_text('# One\n', encoding='utf-8')
            (root / 'two.md').write_text('# Two\n', encoding='utf-8')
            (root / '同名.md').write_text('# 原来的内容\n', encoding='utf-8')
            with reader(root, root) as url:
                page = self.page_for(url)
                rename(page, '同名')
                page.fill('#editor', '新的内容\n')
                page.click('#btn-save')
                expect(page.locator('#crumb-name')).to_have_text('同名 2.md')
                self.assertEqual((root / '同名.md').read_text(encoding='utf-8'), '# 原来的内容\n')
                self.assertEqual((root / '同名 2.md').read_text(encoding='utf-8'),
                                 '新的内容\n')

    def test_cmd_n_returns_to_the_new_document_page_from_a_document(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'only.md').write_text('# Only\n', encoding='utf-8')
            with reader(root, root / 'only.md') as url:
                page = self.browser.new_page(viewport={'width': 1200, 'height': 820})
                self.addCleanup(page.close)
                page.goto(url)
                expect(page.locator('#content h1')).to_contain_text('Only')
                page.keyboard.press('Meta+n')
                expect(page.locator('#editor')).to_be_visible()
                expect(page.locator('#editor')).to_be_focused()
                expect(page.locator('#content')).to_be_hidden()

    def test_unfinished_new_document_is_restored_after_reload(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with reader(root) as url:
                page = self.page_for(url)
                rename(page, '半途')
                page.fill('#editor', '写了一半')
                page.wait_for_timeout(500)
                page.reload()
                expect(page.locator('#editor')).to_be_visible()
                expect(page.locator('#crumb-name')).to_have_text('半途')
                expect(page.locator('#editor')).to_have_value('写了一半')

    def test_empty_workspace_downloads_a_markdown_copy(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with reader(root) as url:
                page = self.page_for(url)
                rename(page, '离线草稿')
                page.fill('#editor', '没有工作区时也能保存')
                with page.expect_download() as download:
                    page.click('#btn-save')
                self.assertEqual(download.value.suggested_filename, '离线草稿.md')
                expect(page.locator('#toast')).to_contain_text('已下载')

    def test_cmd_r_toggles_source_and_preview(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with reader(root) as url:
                page = self.page_for(url)
                rename(page, '预览测试')
                page.fill('#editor', '## 小节\n\n正文内容。\n')
                page.keyboard.press('Meta+r')
                expect(page.locator('#content')).to_be_visible()
                expect(page.locator('#editor')).to_be_hidden()
                expect(page.locator('#crumb-name')).to_be_visible()
                expect(page.locator('#content h2')).to_contain_text('小节')
                page.wait_for_timeout(320)
                page.keyboard.press('Meta+r')
                expect(page.locator('#editor')).to_be_visible()
                expect(page.locator('#content')).to_be_hidden()

    def test_an_h1_pasted_into_the_body_becomes_the_title(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with reader(root) as url:
                page = self.page_for(url)
                page.fill('#editor', '# 来自正文\n\n内容')
                page.locator('#editor').blur()
                expect(page.locator('#crumb-name')).to_have_text('来自正文')
                expect(page.locator('#editor')).to_have_value('# 来自正文\n\n内容')
                rename(page, '不同的文件名')
                expect(page.locator('#editor')).to_have_value('# 来自正文\n\n内容')

    def test_saving_from_the_preview_writes_the_title_and_body(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'one.md').write_text('# One\n', encoding='utf-8')
            (root / 'two.md').write_text('# Two\n', encoding='utf-8')
            with reader(root, root) as url:
                page = self.page_for(url)
                rename(page, '预览保存')
                page.fill('#editor', '## 小节\n\n正文。\n')
                page.keyboard.press('Meta+r')
                expect(page.locator('#content')).to_be_visible()
                page.click('#btn-save')
                expect(page.locator('#crumb-name')).to_have_text('预览保存.md')
                self.assertEqual((root / '预览保存.md').read_text(encoding='utf-8'),
                                 '## 小节\n\n正文。\n')

    def test_cmd_r_toggles_reading_and_source_modes_for_an_open_document(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'only.md').write_text('# Only\n\n正文\n', encoding='utf-8')
            with reader(root, root / 'only.md') as url:
                page = self.browser.new_page(viewport={'width': 1200, 'height': 820})
                self.addCleanup(page.close)
                page.goto(url)
                expect(page.locator('#content h1')).to_contain_text('Only')
                page.keyboard.press('Meta+r')
                expect(page.locator('#editor')).to_be_visible()
                page.wait_for_timeout(320)
                page.keyboard.press('Meta+r')
                expect(page.locator('#content h1')).to_contain_text('Only')

    def test_names_follow_real_headings_until_manually_renamed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with reader(root) as url:
                page = self.page_for(url)
                raw = "---\ntitle: metadata\n---\n\n```md\n# 假标题\n```\n\n# 真实标题\n\n正文\n"
                page.fill('#editor', raw)
                expect(page.locator('#crumb-name')).to_have_text('真实标题')
                expect(page.locator('#editor')).to_have_value(raw)
                rename(page, '自定义名称')
                newer = raw.replace('真实标题', '修改的标题')
                page.fill('#editor', newer)
                expect(page.locator('#crumb-name')).to_have_text('自定义名称')
                page.click('#crumb-name')
                page.fill('#crumb-rename', '取消的名称')
                page.press('#crumb-rename', 'Escape')
                expect(page.locator('#crumb-name')).to_have_text('自定义名称')
                expect(page.locator('#editor')).to_have_value(newer)
                page.keyboard.press('Meta+r')
                expect(page.locator('#content h1')).to_contain_text('修改的标题')
                expect(page.locator('#content h1')).to_have_count(1)
                expect(page.locator('#content pre')).to_contain_text('# 假标题')
                with page.expect_download() as download:
                    page.keyboard.press('Meta+s')
                self.assertEqual(download.value.suggested_filename, '自定义名称.md')
                self.assertEqual(Path(download.value.path()).read_text(encoding='utf-8'), newer)

    def test_blank_can_toggle_and_cursor_survives_mode_switch(self):
        with tempfile.TemporaryDirectory() as temp:
            with reader(Path(temp)) as url:
                page = self.page_for(url)
                page.keyboard.press('Meta+r')
                expect(page.locator('#content')).to_be_visible()
                page.wait_for_timeout(250)
                page.keyboard.press('Meta+r')
                expect(page.locator('#editor')).to_be_visible()
                raw = '# A\n\n' + ('多行内容\n' * 160)
                page.fill('#editor', raw)
                page.locator('#editor').evaluate("(e) => {e.setSelectionRange(75, 90); e.scrollTop=230}")
                initial = page.locator('#editor').evaluate("(e) => [e.selectionStart,e.selectionEnd,e.scrollTop]")
                page.wait_for_timeout(250)
                page.keyboard.press('Meta+r')
                expect(page.locator('#content h1')).to_contain_text('A')
                page.wait_for_timeout(250)
                page.keyboard.press('Meta+r')
                self.assertEqual(page.locator('#editor').evaluate("(e)=>[e.selectionStart,e.selectionEnd,e.scrollTop]"), initial)
                expect(page.locator('#editor')).to_have_value(raw)

    def test_draft_survives_opening_an_existing_document(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'one.md').write_text('# One\n', encoding='utf-8')
            (root / 'two.md').write_text('# Two\n', encoding='utf-8')
            with reader(root, root) as url:
                page = self.page_for(url)
                page.fill('#editor', '# 草稿\n\n我的内容')
                rename(page, '独立文件名')
                page.evaluate("location.hash='#/one.md'")
                expect(page.locator('#content h1')).to_contain_text('One')
                page.keyboard.press('Meta+n')
                expect(page.locator('#editor')).to_have_value('# 草稿\n\n我的内容')
                expect(page.locator('#crumb-name')).to_have_text('独立文件名')
                self.assertFalse((root / '独立文件名.md').exists())

    def test_reading_renderer_is_shared_for_new_documents(self):
        with tempfile.TemporaryDirectory() as temp:
            with reader(Path(temp)) as url:
                page = self.page_for(url)
                raw = '# 标题\n\n## 小节\n\n- [ ] 待办\n\n公式 $x^2$\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```python\nprint(1)\n```\n'
                page.fill('#editor', raw)
                page.keyboard.press('Meta+r')
                expect(page.locator('#content h1')).to_contain_text('标题')
                expect(page.locator('#content .katex')).to_be_visible()
                expect(page.locator('#content .table-wrap')).to_be_visible()
                expect(page.locator('#content pre code')).to_contain_text('print(1)')
                page.locator('#content input[type=checkbox]').check()
                page.wait_for_timeout(250)
                page.keyboard.press('Meta+r')
                expect(page.locator('#editor')).to_have_value(raw.replace('[ ]', '[x]'))
                expect(page.locator('#crumb-name')).to_have_text('标题')


if __name__ == '__main__':
    unittest.main()
