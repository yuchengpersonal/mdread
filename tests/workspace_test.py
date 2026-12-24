"""Regression checks for the empty and single-document workspace boundaries."""

import tempfile
import unittest
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import mdread  # noqa: E402


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        self.previous = dict(mdread.STATE)
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "one.md").write_text("# One", encoding="utf-8")
        (self.root / "two.md").write_text("# Two", encoding="utf-8")

    def tearDown(self):
        mdread.STATE.clear()
        mdread.STATE.update(self.previous)
        self.temp.cleanup()

    def test_empty_workspace_cannot_enumerate_or_read(self):
        mdread.STATE["root"] = None
        mdread.STATE["single_file"] = None
        self.assertEqual(mdread.list_dir("")["entries"], [])
        self.assertIsNone(mdread.resolve_inside(mdread.STATE["root"], "one.md"))
        with self.assertRaises(FileNotFoundError):
            mdread.list_dir("other")

    def test_single_file_does_not_expose_siblings(self):
        mdread.select_workspace(self.root / "one.md", build_index=False)
        self.assertEqual([item["path"] for item in mdread.list_dir("")["entries"]], ["one.md"])
        self.assertTrue(mdread.doc_path_allowed("one.md"))
        self.assertFalse(mdread.doc_path_allowed("two.md"))

    def test_folder_lists_selected_documents(self):
        mdread.select_workspace(self.root, build_index=False)
        self.assertEqual({item["path"] for item in mdread.list_dir("")["entries"]},
                         {"one.md", "two.md"})


if __name__ == "__main__":
    unittest.main()
