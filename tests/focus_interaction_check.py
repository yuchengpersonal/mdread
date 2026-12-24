"""Regression check for focus rings using Playwright's WebKit and Chromium."""

import argparse
from contextlib import contextmanager
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def reader(server_path, work):
    env = dict(os.environ, TMPDIR=str(work), MDREAD_EMBEDDED='1', PYTHONDONTWRITEBYTECODE='1')
    command = [sys.executable, str(server_path), str(ROOT / 'examples/demo.md'), '--port', '0', '--no-open']
    with subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True) as server:
        try:
            url = next(line.partition('=')[2].strip() for line in server.stdout
                       if line.startswith('MDREAD_READY_URL='))
            yield url, env
        finally:
            server.terminate()


def check(page, url, touch=False, tab_modifier=''):
    page.goto(url)
    outline = page.locator('#btn-outline')
    close = page.locator('#btn-outline-close')
    expect(outline).to_be_visible()

    def activate(target):
        if touch:
            target.tap()
        else:
            target.click()

    def focused_without_outline(target):
        expect(target).to_be_focused()
        expect(target).to_have_css('outline-style', 'none')

    # A prior keyboard action can leave the drawer close button matching :focus-visible.
    page.keyboard.press('o')
    expect(close).to_be_focused()
    expect(close).to_have_css('outline-style', 'solid')
    page.keyboard.press('Escape')
    expect(outline).to_be_focused()
    page.keyboard.press('Enter')
    expect(close).to_be_focused()
    expect(close).to_have_css('outline-style', 'solid')
    page.keyboard.press('Escape')
    activate(outline)
    focused_without_outline(close)
    activate(close)
    expect(outline).to_have_attribute('aria-expanded', 'false')
    expect(outline).to_have_css('outline-style', 'none')

    activate(outline)
    page.keyboard.press(f'{tab_modifier}Tab')
    link = page.locator('#outline a:focus')
    expect(link).to_be_visible()
    expect(link).to_have_css('outline-style', 'solid')
    page.keyboard.press(f'{tab_modifier}Shift+Tab')
    expect(close).to_be_focused()
    expect(close).to_have_css('outline-style', 'solid')
    page.keyboard.press('Escape')
    expect(outline).to_be_focused()

    if touch:
        activate(page.locator('#btn-menu'))
        focused_without_outline(page.locator('#btn-open-side'))
        activate(page.locator('#btn-side-close'))
        expect(page.locator('#btn-menu')).to_have_attribute('aria-expanded', 'false')
        expect(page.locator('#btn-menu')).to_have_css('outline-style', 'none')

    activate(page.locator('#btn-display'))
    focused_without_outline(page.locator('#display-popover button:focus'))
    page.keyboard.press('ArrowRight')
    expect(page.locator('#display-popover button:focus')).to_have_css('outline-style', 'solid')
    page.keyboard.press('Escape')

    activate(page.locator('.mermaid-expand').first)
    focused_without_outline(page.locator('#btn-close-diagram'))
    page.keyboard.press('Escape')
    expect(page.locator('#diagram-overlay')).to_be_hidden()

    image = page.locator('#content img').first
    image.scroll_into_view_if_needed()
    expect(image).to_have_js_property('complete', True)
    assert image.evaluate('(img) => img.naturalWidth > 0')
    activate(image)
    preview = page.locator('#lightbox')
    expect(preview).to_be_visible()
    focused_without_outline(preview.locator(':focus').or_(page.locator('#lightbox:focus')))
    if touch:
        assert page.evaluate('window.mdreadAndroidBack()')
    else:
        page.keyboard.press('Escape')
    expect(preview).to_be_hidden()


def check_touch_targets(browser, url):
    for width, height in ((280, 645), (320, 720), (390, 844), (780, 390)):
        page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=True, is_mobile=True)
        page.add_init_script('window.MdreadAndroid = { bars() {}, print() {}, printStillLoading() {} };')
        page.goto(url)
        expect(page.locator('#btn-outline')).to_be_visible()
        controls = page.locator('.topbar .icon-btn:visible').all()
        previous_right = 0
        for control in controls:
            rect = control.bounding_box()
            left, top = rect['x'], rect['y']
            right, bottom = left + rect['width'], top + rect['height']
            middle_x, middle_y = (left + right) / 2, (top + bottom) / 2
            assert rect['width'] >= 48 and rect['height'] >= 48, rect
            assert left >= previous_right + 2 and right <= width, rect
            previous_right = right
            points = [[left + 1, middle_y], [right - 1, middle_y],
                      [middle_x, top + 1], [middle_x, bottom - 1]]
            assert control.evaluate('(button, points) => points.every(([x, y]) => button.contains(document.elementFromPoint(x, y)))', points)
        menu = page.locator('#btn-menu')
        rect = menu.bounding_box()
        page.mouse.move(rect['x'] + rect['width'] / 2, rect['y'] + rect['height'] / 2)
        page.mouse.down()
        assert menu.bounding_box() == rect, 'Pressing the toolbar button changed its hit area'
        page.mouse.up()
        expect(menu).to_have_attribute('aria-expanded', 'true')
        assert page.evaluate('window.mdreadAndroidBack()')
        page.touchscreen.tap(rect['x'] + 1, rect['y'] + rect['height'] / 2)
        expect(menu).to_have_attribute('aria-expanded', 'true')
        page.close()
        print(f'Android toolbar {width}×{height}: edge hits and stable press targets passed', flush=True)



def check_native_toolbar_geometry(page):
    # Native input area is 28pt high plus a 1pt separator. Check actual
    # geometry for both controls and their glyphs, title and rename field,
    # at the same sizes used by the AppKit hit-target test.
    for width, height in ((760, 500), (1068, 840), (1320, 860)):
        page.set_viewport_size({'width': width, 'height': height})
        page.locator('#btn-new').click()
        expect(page.locator('#editor')).to_be_visible()
        expect(page.locator('#btn-edit')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('.topbar')).to_have_css('height', '29px')
        def geometry():
            return page.evaluate("""() => {
                const bar = document.querySelector('.topbar').getBoundingClientRect();
                const center = bar.top + (bar.height - 1) / 2;
                const selectors = '.topbar .icon-btn, .topbar .icon-btn svg, .topbar .tool-divider, #crumb-name, #crumb-rename';
                return [...document.querySelectorAll(selectors)].filter(e => e.getClientRects().length).map(e => {
                  const r = e.getBoundingClientRect();
                  return { id: e.id || e.tagName, delta: (r.top+r.bottom)/2-center,
                           above: r.top-bar.top, below: bar.bottom-1-r.bottom };
                });
            }""")
        for row in geometry():
            assert abs(row['delta']) <= 0.5, (width, row)
            assert row['above'] >= 1.5 and row['below'] >= 1.5, (width, row)
        active = page.locator('#btn-edit').bounding_box()
        assert abs(active['y'] - 2) <= 0.5 and abs(active['height'] - 24) <= 0.5, active
        page.locator('#crumb-name').click()
        expect(page.locator('#crumb-rename')).to_be_visible()
        expect(page.locator('#crumb-rename')).to_have_css('outline-offset', '-1px')
        for row in geometry():
            assert abs(row['delta']) <= 0.5, (width, row)
            assert row['above'] >= 1.5 and row['below'] >= 1.5, (width, row)
        page.locator('#crumb-rename').press('Escape')
        page.locator('#btn-edit').click()
        expect(page.locator('#content')).to_be_visible()
        for row in geometry():
            assert abs(row['delta']) <= 0.5, (width, row)
        print(f'Native toolbar {width}×{height}: center 14pt; active background 2pt / 2pt margins; title, input and controls aligned', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mac-server', type=Path, default=ROOT / 'mdread.py')
    parser.add_argument('--apk', type=Path)
    args = parser.parse_args()
    mac_server = args.mac_server.resolve()
    mac_server.relative_to(ROOT)
    (ROOT / 'tmp').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='focus.', dir=ROOT / 'tmp') as temporary, sync_playwright() as engines:
        work = Path(temporary)
        with reader(mac_server, work) as (url, env):
            with engines.webkit.launch(env=env) as browser:
                page = browser.new_page(viewport={'width': 1068, 'height': 840}, color_scheme='dark')
                page.add_init_script('window.webkit = { messageHandlers: { mdreadOpen: {} } };')
                check(page, url, tab_modifier='Alt+' if sys.platform == 'darwin' else '')
                check_native_toolbar_geometry(page)
                # Window state determines horizontal reservation only, not height.
                bar = page.locator('.topbar')
                page.evaluate('window.mdreadNativeFullscreen(true)')
                expect(bar).to_have_css('height', '29px')
                expect(bar).to_have_css('padding-left', '14px')
                check_native_toolbar_geometry(page)
                # Recreate the page just as WebKit does for reload or a new server.
                page.add_init_script('window.__mdreadNativeFullscreen = true;')
                page.reload()
                expect(bar).to_have_css('height', '29px')
                expect(bar).to_have_css('padding-left', '14px')
                page.evaluate('window.mdreadNativeFullscreen(false)')
                expect(bar).to_have_css('height', '29px')
                expect(bar).to_have_css('padding-left', '76px')
                print('Fullscreen: stable geometry on enter/reload/exit passed', flush=True)
                print('WebKit desktop: pointer focus, Tab, and Escape passed', flush=True)
        if args.apk:
            apk = args.apk.resolve()
            apk.relative_to(ROOT)
            with ZipFile(apk) as archive:
                for entry in archive.namelist():
                    if entry.startswith('assets/reader/view/'):
                        archive.extract(entry, work)
            android_server = work / 'assets/reader/mdread.py'
            shutil.copyfile(ROOT / 'mdread.py', android_server)
            with reader(android_server, work) as (url, env):
                with engines.chromium.launch(executable_path=env.get('MDREAD_TEST_CHROMIUM'), env=env) as browser:
                    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, color_scheme='dark')
                    page.add_init_script('window.MdreadAndroid = { bars() {} };')
                    check(page, url, touch=True)
                    print('APK assets in Chromium: touch, keyboard, and Android Back passed', flush=True)
                    check_touch_targets(browser, url)


if __name__ == '__main__':
    main()
