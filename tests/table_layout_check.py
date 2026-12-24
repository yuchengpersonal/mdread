"""Browser regression check for reading-column boundaries and table scrolling.

Run with Python Playwright and Chromium. Set MDREAD_TEST_CHROMIUM to an executable
path to use a system installation instead of Playwright's bundled browser.
Set MDREAD_TEST_SERVER to an app bundle's mdread.py to check packaged resources.
"""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
DOCUMENT = """# 表格宽度回归

这一段用于确认表格跟随当前阅读栏和正文的共同起点。

| 需求项 | 需求文档 | 工单 | 进展 | 当前数据效果 | 预期增长数据 | 优先级 | 截止日期 | 备注 |
| --- | --- | --- | --- | --- | --- | :---: | ---: | --- |
| 关注内容候选策略验证，观察有效阅读与互动指标 | [候选实验的方案说明](https://example.invalid/brief) | https://tracker.example.invalid/workspaces/reader/requests/2026-q4/1038016/ | 11.9 已上线 | 有效阅读量与互动数据 | 有效阅读量、互动量、时长 | P0 | 11.19 | 最右列标记 |
| 调整活跃条件，比较不同人群的阅读结果 | [活跃策略调整说明](https://example.invalid/other) | https://tracker.example.invalid/workspaces/reader/requests/2026-q4/1038279/ | 本周一已上线 |  | 有效阅读量 | P1 | 11.21 | 扫尾检查 |

## 普通表格

| 名称 | 状态 | 总数 |
| --- | :---: | ---: |
| 指标 | 正常 | 24 |
"""

GEOMETRY = """() => {
  const article = document.querySelector('.markdown-body');
  const area = document.querySelector('#read-area');
  const bounds = article.getBoundingClientRect();
  const style = getComputedStyle(article);
  const paragraph = article.querySelector('p').getBoundingClientRect();
  const tables = [...article.querySelectorAll(':scope > .table-wrap')];
  const [wide, short] = tables;
  const link = wide.querySelector('tbody tr td:nth-child(3) a');
  const range = document.createRange();
  range.selectNodeContents(link);
  wide.scrollLeft = wide.scrollWidth;
  const lastCell = wide.querySelector('tbody tr td:last-child');
  const atLastColumn = lastCell.getBoundingClientRect().right <= wide.getBoundingClientRect().right + 1;
  wide.scrollLeft = 0;
  return {
    left: bounds.left + parseFloat(style.paddingLeft),
    right: bounds.right - parseFloat(style.paddingRight),
    paragraphLeft: paragraph.left, paragraphRight: paragraph.right,
    tables: tables.map(table => {
      const rect = table.getBoundingClientRect();
      return {left: rect.left, right: rect.right, width: table.clientWidth, scroll: table.scrollWidth};
    }),
    areaWidth: area.clientWidth, areaScroll: area.scrollWidth,
    atLastColumn, lines: range.getClientRects().length, href: link.href,
    alignment: [...short.querySelector('tbody tr').cells].map(cell => getComputedStyle(cell).textAlign),
  };
}"""


def main():
    from playwright.sync_api import sync_playwright

    output = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
    if output is not None:
        output.relative_to(ROOT)
        output.mkdir(parents=True, exist_ok=True)
    server_file = Path(os.environ.get("MDREAD_TEST_SERVER", ROOT / "mdread.py")).resolve()
    server_file.relative_to(ROOT)
    (ROOT / "tmp").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="table-layout.", dir=ROOT / "tmp") as work:
        sample = Path(work) / "table.md"
        sample.write_text(DOCUMENT, encoding="utf-8")
        env = {**os.environ, "TMPDIR": work, "MDREAD_EMBEDDED": "1", "PYTHONDONTWRITEBYTECODE": "1"}
        with subprocess.Popen([sys.executable, str(server_file), str(sample), "--port", "0", "--no-open"],
                              cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True) as server:
            try:
                line = next((line for line in server.stdout if line.startswith("MDREAD_READY_URL=")), "")
                assert line, "The mdread fixture server did not start"
                url = line.split("=", 1)[1].strip()
                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch(executable_path=os.environ.get("MDREAD_TEST_CHROMIUM"),
                                                         env=env)
                    scenarios = (
                        ("standard", 1068, {"width": 720}),
                        ("narrow-preset", 1280, {"width": 560}),
                        ("wide-preset", 1280, {"width": 960}),
                        ("large-type", 760, {"width": 720, "fontSize": 24}),
                        ("narrow-window", 390, {"width": 720}),
                        ("fit", 1440, {"fitWidth": True}),
                    )
                    for name, width, settings in scenarios:
                        page = browser.new_page(viewport={"width": width, "height": 850})
                        settings = {"appearance": "system", **settings}
                        page.add_init_script(f"localStorage.setItem('mdread:settings', JSON.stringify({json.dumps(settings)}));")
                        page.goto(url)
                        page.locator(".table-wrap").last.wait_for()
                        page.evaluate("document.body.classList.add('sidebar-hidden')")
                        result = page.evaluate(GEOMETRY)
                        for table in result["tables"]:
                            assert abs(table["left"] - result["left"]) <= 1, (name, result)
                            assert abs(table["right"] - result["right"]) <= 1, (name, result)
                        if not settings.get("fitWidth"):
                            assert abs(result["paragraphLeft"] - result["left"]) <= 1, (name, result)
                            assert abs(result["paragraphRight"] - result["right"]) <= 1, (name, result)
                        assert result["areaScroll"] <= result["areaWidth"] + 1, (name, result)
                        assert result["atLastColumn"] and result["lines"] <= 5, (name, result)
                        assert result["href"].endswith("/1038016/"), (name, result)
                        assert result["alignment"] == ["left", "center", "right"], (name, result)
                        if name in ("narrow-window", "standard"):
                            wide, short = result["tables"]
                            assert wide["scroll"] > wide["width"], (name, result)
                            assert short["scroll"] == short["width"], (name, result)
                        if output is not None and name in ("standard", "narrow-window"):
                            page.screenshot(path=str(output / f"table-{name}.png"))
                        print(f"{name}: article {result['right'] - result['left']:.0f}px, "
                              f"table {result['tables'][0]['right'] - result['tables'][0]['left']:.0f}px, "
                              f"URL {result['lines']} lines")
                        page.close()
                    browser.close()
            finally:
                server.terminate()


if __name__ == "__main__":
    main()
