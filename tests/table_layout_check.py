"""Browser regression check for reading-column boundaries and table scrolling.

Run with Python Playwright; MDREAD_TEST_ENGINE selects chromium (default) or webkit. Set MDREAD_TEST_CHROMIUM to an executable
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

这一段用于确认表格跟随当前阅读栏和正文的共同起点。长段落应该随着实际窗口宽度变化，而不是在固定的阅读栏提前换行。长段落应该随着实际窗口宽度变化，而不是在固定的阅读栏提前换行。长段落应该随着实际窗口宽度变化，而不是在固定的阅读栏提前换行。长段落应该随着实际窗口宽度变化，而不是在固定的阅读栏提前换行。长段落应该随着实际窗口宽度变化，而不是在固定的阅读栏提前换行。

| 需求项 | 需求文档 | 工单 | 进展 | 当前数据效果 | 预期增长数据 | 优先级 | 截止日期 | 备注 |
| --- | --- | --- | --- | --- | --- | :---: | ---: | --- |
| 关注内容候选策略验证，观察有效阅读与互动指标 | [候选实验的方案说明](https://example.invalid/brief) | https://tracker.example.invalid/workspaces/reader/requests/2026-q4/1038016/ | 11.9 已上线 | 有效阅读量与互动数据 | 有效阅读量、互动量、时长 | P0 | 11.19 | 最右列标记 |
| 调整活跃条件，比较不同人群的阅读结果 | [活跃策略调整说明](https://example.invalid/other) | https://tracker.example.invalid/workspaces/reader/requests/2026-q4/1038279/ | 本周一已上线 |  | 有效阅读量 | P1 | 11.21 | 扫尾检查 |

## 三列长文本

| 阶段 | 数据来源 | 处理规则 |
| --- | --- | --- |
| 提交 | 示例数据包括 `sample_identifier` 和普通中文说明，用于模拟真实长文本的显示行为。 | 连续的中文与英文说明 text 应根据当前单元格的实际宽度自然换行。连续的中文与英文说明 text 应根据当前单元格的实际宽度自然换行。连续的中文与英文说明 text 应根据当前单元格的实际宽度自然换行。连续的中文与英文说明 text 应根据当前单元格的实际宽度自然换行。 |
| 发布 | 另一条数据采用简单标识。 | 第二行的长文本应与表格的列宽保持一致，不应在右边留下大块空白。 |

## 普通表格

| 名称 | 状态 | 总数 |
| --- | :---: | ---: |
| 指标 | 正常 | 24 |

- 中文列表中的长段落也应该使用实际阅读区域，随窗口变窄自动换行。
- 第二个列表项目用于测试非表格布局。

> 引用文字也应跟随正文区域，不应保留旧的固定阅读宽度。

| 图片 | 说明 |
| --- | --- |
| ![合成图片](fixture.svg) | 媒体保留有限的尺寸，文字仍可自适应。 |
"""

GEOMETRY = """() => {
  const article = document.querySelector('.markdown-body');
  const area = document.querySelector('#read-area');
  const bounds = article.getBoundingClientRect();
  const style = getComputedStyle(article);
  const paragraph = article.querySelector('p').getBoundingClientRect();
  const blocks = [...article.querySelectorAll(':scope > :is(h1,h2,h3,h4,h5,h6,p,ol,ul,blockquote,.doc-meta)')].map(block => {
    const r = block.getBoundingClientRect();
    return {tag:block.tagName, left:r.left, right:r.right};
  });
  const tables = [...article.querySelectorAll(':scope > .table-wrap')];
  const [wide, long, short] = tables;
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
    paragraphLeft: paragraph.left, paragraphRight: paragraph.right, blocks,
    mediaCap: getComputedStyle(article.querySelector('.table-cell-media')).maxInlineSize,
    tables: tables.map(table => {
      const rect = table.getBoundingClientRect();
      return {left: rect.left, right: rect.right, width: table.clientWidth, scroll: table.scrollWidth};
    }),
    areaWidth: area.clientWidth, areaScroll: area.scrollWidth,
    atLastColumn, lines: range.getClientRects().length, href: link.href,
    paragraphLines: (() => {
      const r = document.createRange(); r.selectNodeContents(article.querySelector('p'));
      return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size;
    })(),
    longCells: [...long.querySelector('tbody tr').cells].map(cell => {
      const inner = cell.firstElementChild;
      const r = document.createRange(); r.selectNodeContents(inner);
      return {width: inner.getBoundingClientRect().width, available: cell.clientWidth -
          parseFloat(getComputedStyle(cell).paddingLeft) - parseFloat(getComputedStyle(cell).paddingRight),
          lines: new Set([...r.getClientRects()].map(x => Math.round(x.top))).size};
    }),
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
        (Path(work) / "fixture.svg").write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#8ca9d2"/></svg>',
            encoding="utf-8")
        env = {**os.environ, "TMPDIR": work, "MDREAD_EMBEDDED": "1", "PYTHONDONTWRITEBYTECODE": "1"}
        with subprocess.Popen([sys.executable, str(server_file), str(sample), "--port", "0", "--no-open"],
                              cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True) as server:
            try:
                line = next((line for line in server.stdout if line.startswith("MDREAD_READY_URL=")), "")
                assert line, "The mdread fixture server did not start"
                url = line.split("=", 1)[1].strip()
                with sync_playwright() as playwright:
                    engine = os.environ.get("MDREAD_TEST_ENGINE", "chromium")
                    browser = getattr(playwright, engine).launch(
                        executable_path=os.environ.get("MDREAD_TEST_CHROMIUM") if engine == "chromium" else None,
                        env=env)
                    scenarios = (
                        ("standard", 1068, {"width": 720}),
                        ("narrow-preset", 1280, {"width": 560}),
                        ("wide-preset", 1280, {"width": 960}),
                        ("large-type", 760, {"width": 720, "fontSize": 24}),
                        ("narrow-window", 390, {"width": 720}),
                        ("fit", 1920, {"fitWidth": True}),
                        ("fit-narrow", 390, {"fitWidth": True}),
                        ("fit-large-type", 1280, {"fitWidth": True, "fontSize": 24}),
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
                        if output is not None:
                            page.screenshot(path=str(output / f"table-{name}.png"))
                        for block in result["blocks"]:
                            assert abs(block["left"] - result["left"]) <= 1, (name, block, result)
                            assert abs(block["right"] - result["right"]) <= 1, (name, block, result)
                        assert result["mediaCap"] != "none", (name, result)
                        if settings.get("fitWidth"):
                            for cell in result["longCells"]:
                                assert abs(cell["width"] - cell["available"]) <= 2, (name, result)
                        assert result["areaScroll"] <= result["areaWidth"] + 1, (name, result)
                        assert result["atLastColumn"] and result["lines"] <= 5, (name, result)
                        assert result["href"].endswith("/1038016/"), (name, result)
                        assert result["alignment"] == ["left", "center", "right"], (name, result)
                        if name in ("narrow-window", "standard"):
                            wide, _, short, _ = result["tables"]
                            assert wide["scroll"] > wide["width"], (name, result)
                            assert short["scroll"] == short["width"], (name, result)

                        print(f"{name}: article {result['right'] - result['left']:.0f}px, "
                              f"table {result['tables'][0]['right'] - result['tables'][0]['left']:.0f}px, "
                              f"URL {result['lines']} lines")
                        page.close()
                    # Exercise the actual shortcut (not a class injection), resize,
                    # persisted preference, and both navigation panels.
                    page = browser.new_page(viewport={"width": 1920, "height": 1000})
                    page.add_init_script("if (!localStorage.getItem('mdread:settings')) localStorage.setItem('mdread:settings', JSON.stringify({width:720,fitWidth:false,appearance:'light'}));")
                    page.goto(url)
                    page.locator(".table-wrap").last.wait_for()
                    def close_panels():
                        for key, class_name, want in (("b", "sidebar-hidden", True), ("o", "outline-open", False)):
                            if page.locator("body").evaluate("(b,c)=>b.classList.contains(c)", class_name) != want:
                                page.keyboard.press(key)
                                page.wait_for_function("([c,w])=>document.body.classList.contains(c)===w", arg=[class_name, want])
                        page.wait_for_timeout(250)
                    close_panels()
                    initial = page.evaluate(GEOMETRY)
                    page.keyboard.press("w")
                    assert page.locator("body").evaluate("b=>b.classList.contains('fit-width')")
                    fit = page.evaluate(GEOMETRY)
                    assert fit['paragraphLines'] < initial['paragraphLines'], (initial, fit)
                    assert fit['longCells'][2]['lines'] < initial['longCells'][2]['lines'], (initial, fit)
                    assert fit['paragraphRight'] == fit['right'], fit
                    if output:
                        page.locator("h2").first.scroll_into_view_if_needed()
                        page.screenshot(path=str(output / "shortcut-fit.png"))
                    page.keyboard.press("o")
                    page.wait_for_timeout(250)
                    with_outline = page.evaluate(GEOMETRY)
                    assert with_outline['paragraphRight'] == with_outline['right'], with_outline
                    assert with_outline['right'] < fit['right'], (fit, with_outline)
                    page.keyboard.press("o")
                    page.wait_for_timeout(250)
                    page.set_viewport_size({"width": 760, "height": 700})
                    narrow = page.evaluate(GEOMETRY)
                    assert narrow['areaScroll'] <= narrow['areaWidth'] + 1, narrow
                    page.set_viewport_size({"width": 1920, "height": 1000})
                    page.emulate_media(media="print")
                    print_style = page.locator(".table-cell").first.evaluate("e=>({max:getComputedStyle(e).maxInlineSize,min:getComputedStyle(e).minInlineSize})")
                    assert print_style["max"] != "none" and float(print_style["min"].removesuffix("px")) == 0, print_style
                    page.emulate_media(media="screen")
                    page.reload()
                    page.locator(".table-wrap").last.wait_for()
                    assert page.locator("body").evaluate("b=>b.classList.contains('fit-width')")
                    page.keyboard.press("w")
                    close_panels()
                    restored = page.evaluate(GEOMETRY)
                    assert abs((restored['right']-restored['left']) - (initial['right']-initial['left'])) <= 1, (initial, restored)
                    print("W shortcut, viewport resize, outline, persisted state, and exact fixed-width restoration: PASS")
                    page.close()
                    browser.close()
            finally:
                server.terminate()


if __name__ == "__main__":
    main()
