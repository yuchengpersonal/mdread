"""HTTP regression tests for data loss, file fidelity, and live indexing."""
import concurrent.futures
import hashlib
import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from urllib.parse import urlencode
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import mdread


class ReliabilityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.previous = dict(mdread.STATE)
        cls.server, cls.port = mdread.create_server('127.0.0.1', 0)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        mdread.STATE.clear()
        mdread.STATE.update(cls.previous)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.file = self.root / 'one.md'
        self.file.write_text('# Original\n', encoding='utf-8')
        mdread.STATE['host'] = '127.0.0.1'
        mdread.select_workspace(self.root, build_index=False)

    def tearDown(self):
        self.temp.cleanup()

    def request(self, route, payload=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            body = None if payload is None else json.dumps(payload).encode()
            conn.request('GET' if payload is None else 'POST', route, body, headers or {
                'Content-Type': 'application/json', 'X-Mdread': '1'})
            response = conn.getresponse()
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def doc(self):
        status, doc = self.request('/api/doc?path=one.md')
        self.assertEqual(status, 200)
        return doc

    def save(self, base, text='# Changed\n', path='one.md'):
        return self.request('/api/save', {'path': path, 'text': text, 'baseRevision': base})

    def test_save_returns_revision_of_actual_bytes(self):
        original = self.doc()
        status, saved = self.save(original['revision'])
        self.assertEqual(status, 200)
        self.assertEqual(saved['revision'], hashlib.sha256(self.file.read_bytes()).hexdigest())
        self.assertEqual(self.doc()['revision'], saved['revision'])

    def test_stale_save_cannot_overwrite_external_edit_even_with_same_stat(self):
        doc = self.doc()
        before = self.file.stat()
        self.file.write_text('# External\n', encoding='utf-8')
        os.utime(self.file, ns=(before.st_atime_ns, before.st_mtime_ns))
        self.assertEqual(self.save(doc['revision'])[0], 409)
        self.assertEqual(self.file.read_text(), '# External\n')

    def test_deleted_file_is_not_resurrected_by_autosave(self):
        doc = self.doc()
        self.file.unlink()
        self.assertEqual(self.save(doc['revision'])[0], 409)
        self.assertFalse(self.file.exists())

    def test_revision_is_required(self):
        self.assertEqual(self.request('/api/save', {'path': 'one.md', 'text': 'oops'})[0], 428)
        self.assertEqual(self.file.read_text(), '# Original\n')

    def test_two_clients_cannot_both_save_the_same_version(self):
        base = self.doc()['revision']
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            statuses = list(pool.map(lambda text: self.save(base, text)[0], ['# A\n', '# B\n']))
        self.assertEqual(sorted(statuses), [200, 409])

    def test_encoding_bom_newlines_and_permissions_survive_save(self):
        for data, expected in [
            (b'\xef\xbb\xbf# Original\r\n', b'\xef\xbb\xbf# Changed\r\n'),
            ('# 中文\r\n'.encode('gb18030'), '# 修改\r\n'.encode('gb18030')),
            (b'\xfe\xff' + '# 中文\r\n'.encode('utf-16-be'), b'\xfe\xff' + '# 修改\r\n'.encode('utf-16-be')),
        ]:
            with self.subTest(data=data):
                self.file.write_bytes(data)
                self.file.chmod(0o640)
                text = '# Changed\n' if data.startswith(b'\xef') else '# 修改\n'
                self.assertEqual(self.save(self.doc()['revision'], text)[0], 200)
                self.assertEqual(self.file.read_bytes(), expected)
                self.assertEqual(self.file.stat().st_mode & 0o777, 0o640)

    def test_readonly_file_is_not_replaced(self):
        self.file.chmod(0o444)
        self.assertEqual(self.save(self.doc()['revision'])[0], 403)
        self.assertEqual(self.file.read_text(), '# Original\n')

    def test_write_failure_cleans_temp_file_and_keeps_original(self):
        base = self.doc()['revision']
        with mock.patch('mdread.os.fsync', side_effect=OSError('disk full')):
            self.assertEqual(self.save(base)[0], 500)
        self.assertEqual(self.file.read_text(), '# Original\n')
        self.assertFalse(list(self.root.glob('*.mdread-tmp')))

    def test_external_edit_during_save_is_detected(self):
        base = self.doc()['revision']
        mkstemp = tempfile.mkstemp
        def change_during_save(*args, **kwargs):
            self.file.write_text('# External during save\n')
            return mkstemp(*args, **kwargs)
        with mock.patch('mdread.tempfile.mkstemp', side_effect=change_during_save):
            self.assertEqual(self.save(base)[0], 409)
        self.assertEqual(self.file.read_text(), '# External during save\n')
        self.assertFalse(list(self.root.glob('*.mdread-tmp')))

    def test_rescan_includes_new_files_and_removes_deleted_files(self):
        self.file.unlink()
        (self.root / 'new.md').write_text('# New')
        self.assertEqual(self.request('/api/rescan', {})[0], 200)
        for _ in range(100):
            _, index = self.request('/api/index')
            if index['ready']:
                break
            time.sleep(.01)
        self.assertTrue(index['ready'])
        self.assertEqual(index['files'], ['new.md'])

    def test_rescan_has_same_csrf_protection_as_save(self):
        self.assertEqual(self.request('/api/rescan', {}, {
            'Content-Type': 'application/json', 'X-Mdread': '1', 'Origin': 'https://evil.example'})[0], 403)

    def test_create_has_same_csrf_protection_as_save(self):
        self.assertEqual(self.request('/api/create', {'path': 'evil.md', 'text': '# Evil\n'}, {
            'Content-Type': 'application/json', 'X-Mdread': '1', 'Origin': 'https://evil.example'})[0], 403)
        self.assertFalse((self.root / 'evil.md').exists())

    def test_reading_a_stale_index_refreshes_additions_and_removals(self):
        mdread.select_workspace(self.root)
        index = mdread.STATE["index"]
        for _ in range(100):
            if not index["refreshing"]:
                break
            time.sleep(.01)
        self.assertTrue(index["ready"])
        self.assertEqual(index["files"], ["one.md"])
        self.file.unlink()
        (self.root / "two.md").write_text("# New")
        index["completed"] -= mdread.INDEX_MAX_AGE

        for _ in range(100):
            status, result = self.request("/api/index")
            self.assertEqual(status, 200)
            self.assertTrue(result["ready"])
            if result["files"] == ["two.md"]:
                break
            time.sleep(.01)
        self.assertEqual(result["files"], ["two.md"])

    def test_link_targets_classify_available_workspace_items(self):
        (self.root / "two.md").write_text("# Second\n")
        (self.root / "table.csv").write_text("label,value\n")
        (self.root / "Reference.java").write_text("class Reference {}\n")
        (self.root / "folder").mkdir()
        query = urlencode({"path": ["one.md", "two.md", "table.csv", "Reference.java", "missing.pdf", "folder"]}, doseq=True)
        status, links = self.request("/api/link-targets?" + query)
        self.assertEqual(status, 200)
        self.assertEqual(links, {"one.md": "document", "two.md": "document", "table.csv": "asset"})
        mdread.select_workspace(self.file, build_index=False)
        self.assertEqual(self.request("/api/link-targets?" + query), (200, {"one.md": "document", "table.csv": "asset"}))

    def test_hidden_assets_directories_and_symlink_targets_are_rejected(self):
        secret = self.root / '.private'
        secret.mkdir()
        (secret / 'private.md').write_text('secret')
        (secret / 'image.png').write_bytes(b'secret')
        (self.root / 'public.md').symlink_to(secret / 'private.md')
        for path in ['/api/doc?path=public.md', '/api/asset?path=.private/image.png', '/api/dir?path=.private']:
            self.assertEqual(self.request(path)[0], 404)
        _, tree = self.request('/api/dir')
        self.assertNotIn('public.md', [entry['name'] for entry in tree['entries']])

    def test_filename_with_leading_space_and_percent_is_readable(self):
        (self.root / ' 100%.md').write_text('# Exact name')
        self.assertEqual(self.request('/api/doc?path=%20100%25.md')[0], 200)

    def test_invalid_unicode_is_rejected_without_killing_connection(self):
        self.assertEqual(self.save(self.doc()['revision'], '\ud800')[0], 400)
        self.assertEqual(self.doc()['text'], '# Original\n')

    def test_create_writes_a_new_document_without_touching_existing_files(self):
        status, created = self.request('/api/create', {'path': '新建文档.md', 'text': '# 新文档\n\n正文\n'})
        self.assertEqual(status, 200)
        self.assertEqual(created['name'], '新建文档.md')
        self.assertEqual(created['encoding'], 'utf-8')
        self.assertEqual((self.root / '新建文档.md').read_text(encoding='utf-8'), '# 新文档\n\n正文\n')
        self.assertEqual(created['revision'], hashlib.sha256((self.root / '新建文档.md').read_bytes()).hexdigest())
        self.assertEqual(self.file.read_text(encoding='utf-8'), '# Original\n')

    def test_create_refuses_to_overwrite_an_existing_file(self):
        status, result = self.request('/api/create', {'path': 'one.md', 'text': '# Clobber\n'})
        self.assertEqual(status, 409)
        self.assertEqual(result['error'], '同名文件已存在')
        self.assertEqual(self.file.read_text(encoding='utf-8'), '# Original\n')

    def test_create_can_make_nested_folders_but_stays_inside_the_workspace(self):
        status, created = self.request('/api/create', {'path': 'notes/2026/today.md', 'text': '# Today\n'})
        self.assertEqual(status, 200)
        self.assertEqual(created['path'], 'notes/2026/today.md')
        self.assertTrue((self.root / 'notes/2026/today.md').is_file())
        for path in ('../outside.md', '.hidden/new.md', 'notes/.hidden.md', 'image.png'):
            with self.subTest(path=path):
                self.assertIn(self.request('/api/create', {'path': path, 'text': 'x'})[0], (400, 415))

    def test_create_requires_a_writable_folder_workspace(self):
        previous = dict(mdread.STATE)
        try:
            mdread.STATE['root'] = None
            mdread.STATE['single_file'] = None
            self.assertEqual(self.request('/api/create', {'path': 'new.md', 'text': '# New\n'})[0], 409)
            mdread.select_workspace(self.file, build_index=False)
            self.assertEqual(self.request('/api/create', {'path': 'new.md', 'text': '# New\n'})[0], 409)
        finally:
            mdread.STATE.clear()
            mdread.STATE.update(previous)

    def test_create_write_failure_does_not_leave_a_partial_file(self):
        with mock.patch('mdread.os.fsync', side_effect=OSError('disk full')):
            self.assertEqual(self.request('/api/create', {'path': 'half.md', 'text': '# Half\n'})[0], 500)
        self.assertFalse((self.root / 'half.md').exists())

    def test_config_reports_whether_new_documents_can_be_created(self):
        status, config = self.request('/api/config')
        self.assertEqual(status, 200)
        self.assertTrue(config['canCreate'])
        mdread.select_workspace(self.file, build_index=False)
        self.assertFalse(self.request('/api/config')[1]['canCreate'])

    def test_ipv6_loopback_can_bind_when_available(self):
        try:
            server, port = mdread.create_server('::1', 0)
        except OSError:
            self.skipTest('IPv6 loopback unavailable')
        try:
            self.assertGreater(port, 0)
            self.assertEqual(server.server_address[0], '::1')
        finally:
            server.server_close()


if __name__ == '__main__':
    unittest.main()
