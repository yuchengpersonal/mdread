// Run the actual app closure in a small DOM adapter; production exposes no test API.
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const source = readFileSync(require('node:path').join(__dirname, '../view/app.js'), 'utf8');
const boot = readFileSync(require('node:path').join(__dirname, '../view/boot.js'), 'utf8');

function harness(options = {}) {
  const elements = new Map();
  function element() {
    const classes = new Set(['hidden']);
    return { value: '', textContent: '', dataset: {}, style: { setProperty() {} },
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
        toggle(c, on) { if (on) classes.add(c); else classes.delete(c); } },
      setAttribute() {}, focus() { dom.activeElement = this; }, blur() {}, scrollTop: 0, innerHTML: '',
      selectionStart: 0, selectionEnd: 0,
      setRangeText(text, start, end, mode) {
        this.value = this.value.slice(0, start) + text + this.value.slice(end);
        this.selectionStart = this.selectionEnd = start + text.length;
      },
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
      contains() { return false; }, querySelectorAll() { return []; } };
  }
  const storage = new Map(options.settings ? [['mdread:settings', JSON.stringify(options.settings)]] : []);
  const nativeThemeMessages = [];
  const nativeSaveMessages = [];
  const media = {
    matches: !!options.systemDark,
    listeners: new Set(),
    addEventListener(type, listener) { if (type === 'change') this.listeners.add(listener); },
    removeEventListener(type, listener) { if (type === 'change') this.listeners.delete(listener); },
    addListener(listener) { this.listeners.add(listener); },
    removeListener(listener) { this.listeners.delete(listener); },
    setDark(dark) {
      this.matches = !!dark;
      for (const listener of this.listeners) listener({ matches: this.matches });
    },
  };
  const dom = { documentElement: element(), body: element(), querySelector(s) {
    if (!elements.has(s)) elements.set(s, element());
    return elements.get(s);
  }, querySelectorAll: () => [], addEventListener() {} };
  let fetcher;
  const context = { document: dom, window: { innerWidth: options.width ?? 1200,
    webkit: { messageHandlers: {
      ...(options.native ? { mdreadOpen: { postMessage() {} } } : {}),
      mdreadTheme: { postMessage: value => nativeThemeMessages.push(value) },
      mdreadSaveNew: { postMessage: value => nativeSaveMessages.push(value) },
    } } },
    console, URL, Blob,
    File: class extends Blob { constructor(parts, name, opts = {}) { super(parts, opts); this.name = name; this.lastModified = opts.lastModified || 0; } },
    localStorage: { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    sessionStorage: { getItem: () => null }, history: { pushState() {} }, location: { href: 'http://127.0.0.1:7321/' },
    confirm: () => false, matchMedia: () => media, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame() {}, getComputedStyle: el => el.style, fetch: (...args) => fetcher(...args) };
  const expose = `
    renderDoc = () => {}; setActiveInTree = async () => {}; pushRecent = () => {};
    rememberPosition = () => {}; saveVirtualWorkspace = async () => {};
    refreshIndex = async () => {}; loadRoot = async () => {};
    globalThis.testApp = { state, openDoc, saveDoc, watchTick, markDocumentChanged, setEditing,
      loadSettings, saveSettings, applySettings, bindSystemTheme, taskLineOffsets, toggleTaskInSource,
      preprocess, onKey, handleThemeKey, updatePaneButtons, showFileBrowser, setTreeOpen,
      externalHref, localLinkPath, applyReadingWidth, adjustReadingStep, fitDiagram, setDiagramScale,
      setAppearance, setTheme, cycleTheme, preparePrint: window.mdreadPreparePrint,
      showComposer, saveComposer, composerMarkdown, composerFilename, sanitizeDocName,
      composerHasContent, saveComposerDraftNow, restoreComposerDraft, clearComposerDraft,
      nativeMenu: window.mdreadMenu,
      prepareTasks(text) { taskOffsets = taskLineOffsets(text); } };
  `;
  vm.runInNewContext(`${boot}\n${source.replace("document.addEventListener('DOMContentLoaded', init);", expose)}`, context);
  return { ...context.testApp, elements, storage, dom, element, media, nativeThemeMessages, nativeSaveMessages,
    get(selector) { return dom.querySelector(selector); }, request(fn) { fetcher = fn; } };
}
function response(data, status = 200) { return { ok: status < 400, status, json: async () => data }; }
function doc(path, text = '# Original') { return { path, name: path, dir: '', text, savedText: text, revision: 'v1', mtime: 1, size: 10 }; }
function deferred() { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; }

test('a late read cannot replace the file selected more recently', async () => {
  const app = harness(); const old = deferred();
  app.request(url => url.includes('slow.md') ? old.promise : Promise.resolve(response(doc('fast.md'))));
  const first = app.openDoc('slow.md');
  assert.equal(await app.openDoc('fast.md'), true);
  old.resolve(response(doc('slow.md')));
  assert.equal(await first, false);
  assert.equal(app.state.doc.path, 'fast.md');
});

test('Android print preparation waits for images and diagrams and rejects a switched document', async () => {
  const app = harness();
  const diagram = deferred();
  const image = deferred();
  const img = { loading: 'lazy', decode: () => image.promise };
  app.get('#content').querySelectorAll = () => [img];
  app.state.doc = doc('first.md');
  app.state.mermaidRenderPromise = diagram.promise;

  let finished = false;
  const preparing = app.preparePrint().then((result) => { finished = true; return result; });
  assert.equal(img.loading, 'eager');
  image.resolve();
  await new Promise(setImmediate);
  assert.equal(finished, false);

  app.state.doc = doc('second.md');
  diagram.resolve();
  assert.equal(await preparing, false);
  assert.equal(await app.preparePrint(), true);
});

test('edits typed while a save is running are saved in order with the returned revision', async () => {
  const app = harness(); const pending = deferred(); const writes = [];
  app.state.doc = doc('one.md'); app.state.doc.text = '# First'; app.state.dirty = true;
  app.request((url, opts) => {
    writes.push(JSON.parse(opts.body));
    return writes.length === 1 ? pending.promise : Promise.resolve(response({ revision: 'v3', mtime: 3, size: 30 }));
  });
  const saving = app.saveDoc({ silent: true });
  app.state.doc.text = '# Second';
  pending.resolve(response({ revision: 'v2', mtime: 2, size: 20 }));
  assert.equal(await saving, true);
  assert.deepEqual(writes.map(w => [w.text, w.baseRevision]), [['# First', 'v1'], ['# Second', 'v2']]);
  assert.equal(app.state.doc.savedText, '# Second');
  assert.equal(app.state.dirty, false);
});

test('conflicts keep the draft and stop automatic retries', async () => {
  const app = harness(); let calls = 0;
  app.state.doc = doc('one.md'); app.state.doc.text = '# Draft'; app.state.dirty = true;
  app.request(async () => { calls++; return response({ error: 'External change' }, 409); });
  assert.equal(await app.saveDoc(), false);
  assert.equal(app.state.doc.text, '# Draft');
  assert.equal(app.state.conflict, true);
  assert.equal(await app.saveDoc(), false);
  assert.equal(calls, 1);
});

test('switching imported files works after saving changes to the virtual file map', async () => {
  const app = harness(); const file = new File(['# Next'], 'next.md');
  app.state.virtualFiles = new Map([['next.md', file]]);
  app.state.doc = { ...doc('one.md'), virtual: true, text: '# Edited' }; app.state.dirty = true;
  assert.equal(await app.openDoc('next.md'), true);
  assert.equal(app.state.doc.path, 'next.md');
  assert.equal(await app.state.virtualFiles.get('one.md').text(), '# Edited');
});

test('hot reload refreshes the saved baseline and does not overwrite an edit made during a request', async () => {
  const app = harness(); const read = deferred();
  app.state.doc = doc('one.md');
  app.request(url => url.includes('/api/watch') ? Promise.resolve(response({ exists: true, mtime: 2, size: 11 })) : read.promise);
  const watching = app.watchTick(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  app.state.dirty = true; app.state.doc.text = '# Typed meanwhile';
  read.resolve(response(doc('one.md', '# External'))); await watching;
  assert.equal(app.state.doc.text, '# Typed meanwhile');
  app.state.dirty = false;
  app.request(async url => response(url.includes('/api/watch') ? { exists: true, mtime: 2, size: 11 } : { ...doc('one.md', '# External'), mtime: 2, revision: 'v2' }));
  await app.watchTick();
  assert.equal(app.state.doc.savedText, '# External');
  assert.equal(app.state.doc.revision, 'v2');
});

test('task updates never target fenced or indented code examples', () => {
  const app = harness();
  const text = '# Tasks\n\n```md\n- [ ] example\n```\n\n    - [ ] indented code\n\n- [ ] real task\n  - [ ] nested task\n';
  app.state.doc = doc('one.md', text); app.prepareTasks(text);
  assert.equal(app.taskLineOffsets(text).length, 2);
  assert.equal(app.toggleTaskInSource(0, true), true);
  assert.match(app.state.doc.text, /- \[x\] real task/);
  assert.match(app.state.doc.text, /- \[ \] example/);
  assert.match(app.state.doc.text, /    - \[ \] indented code/);
});

test('corrupt preferences are validated before applying layout values', () => {
  const app = harness();
  app.storage.set('mdread:settings', JSON.stringify({ theme: 'broken', font: 'bad', width: -20, fontSize: 'oops', rail: 'false' }));
  app.loadSettings();
  assert.equal(app.state.settings.width, 480);
  assert.equal(app.state.settings.fontSize, 17);
  assert.equal(app.state.settings.appearance, 'system');
  assert.equal(Object.hasOwn(app.state.settings, 'rail'), false);
});

test('heading and inline code colors are restored independently and use a safe default', () => {
  const app = harness();
  app.storage.set('mdread:settings', JSON.stringify({ headingColor: 'violet', codeColor: 'invalid' }));
  app.loadSettings();
  app.applySettings();
  assert.equal(app.dom.documentElement.dataset.headingColor, 'violet');
  assert.equal(app.dom.documentElement.dataset.codeColor, 'theme');
  app.state.settings.codeColor = 'neutral';
  app.saveSettings();
  app.loadSettings();
  app.applySettings();
  assert.equal(app.dom.documentElement.dataset.headingColor, 'violet');
  assert.equal(app.dom.documentElement.dataset.codeColor, 'neutral');
});

test('local references resolve within the workspace, with query and encoding handled separately', () => {
  const app = harness();
  app.state.cfg = { root: '/workspace' };
  const current = { dir: 'notes', path: 'notes/page.md' };
  assert.equal(app.localLinkPath('../ref%20guide.md?view=1', current), 'ref guide.md');
  assert.equal(app.localLinkPath('/workspace/ref%20guide.md', current), 'ref guide.md');
  assert.equal(app.localLinkPath('../../ref.md', current), '');
  assert.equal(app.localLinkPath('folder/', current), '');
  assert.equal(app.externalHref('https://'), '');
  assert.equal(app.externalHref('//example.com/reference'), 'http://example.com/reference');
});

test('automatic theme follows system appearance changes without pinning native chrome', () => {
  const app = harness({ settings: { appearance: 'system', lightTheme: 'sky', darkTheme: 'pine' } });
  app.loadSettings();
  app.applySettings();
  app.bindSystemTheme();
  assert.equal(app.dom.documentElement.dataset.theme, 'sky');
  assert.equal(app.nativeThemeMessages.at(-1), 'auto');
  app.media.setDark(true);
  assert.equal(app.dom.documentElement.dataset.theme, 'pine');
  assert.equal(app.get('#hljs-dark').media, 'all');
  assert.equal(app.nativeThemeMessages.at(-1), 'auto');
  app.media.setDark(false);
  assert.equal(app.dom.documentElement.dataset.theme, 'sky');
  assert.equal(app.nativeThemeMessages.at(-1), 'auto');
});

test('theme choice in either family leaves the appearance mode independent', () => {
  const app = harness();
  app.bindSystemTheme();
  app.setAppearance('light');
  assert.equal(app.nativeThemeMessages.at(-1), 'light');
  app.media.setDark(true);
  app.setTheme('pine');
  assert.equal(app.dom.documentElement.dataset.theme, 'light');
  assert.equal(app.state.settings.darkTheme, 'pine');
  assert.equal(app.nativeThemeMessages.at(-1), 'light');
  app.setAppearance('dark');
  assert.equal(app.dom.documentElement.dataset.theme, 'pine');
  assert.equal(app.nativeThemeMessages.at(-1), 'dark');
  app.cycleTheme();
  assert.equal(app.dom.documentElement.dataset.theme, 'plum');
  assert.equal(app.state.settings.appearance, 'dark');
  app.setTheme('mist');
  assert.equal(app.dom.documentElement.dataset.theme, 'plum');
  app.media.setDark(false);
  assert.equal(app.dom.documentElement.dataset.theme, 'plum');
  app.setAppearance('system');
  assert.equal(app.dom.documentElement.dataset.theme, 'mist');
  assert.equal(app.get('#hljs-light').media, 'all');
  app.loadSettings();
  assert.equal(app.state.settings.lightTheme, 'mist');
  assert.equal(app.state.settings.darkTheme, 'plum');
});

test('legacy appearance and explicit picks are consistent at first paint and after init', () => {
  for (const [settings, systemDark, expected] of [
    [{ theme: 'sepia' }, true, ['light', 'sepia', 'dark', 'sepia']],
    [{ theme: 'midnight' }, false, ['dark', 'light', 'midnight', 'midnight']],
    [{ theme: 'auto' }, true, ['system', 'light', 'dark', 'dark']],
    [{ appearance: 'system', lightTheme: 'pine', darkTheme: 'rose' }, false, ['system', 'light', 'dark', 'light']],
    [{ appearance: 'dark', lightTheme: 'lavender', darkTheme: 'ink' }, false, ['dark', 'lavender', 'ink', 'ink']],
  ]) {
    const app = harness({ settings, systemDark });
    assert.equal(app.dom.documentElement.dataset.theme, expected[3]);
    app.loadSettings();
    app.applySettings();
    const { appearance, lightTheme, darkTheme } = app.state.settings;
    assert.deepEqual([appearance, lightTheme, darkTheme, app.dom.documentElement.dataset.theme], expected);
    assert.equal('theme' in app.state.settings, false);
  }
});

test('width presets and fit preserve custom width and reading position in narrow windows', () => {
  const app = harness({ width: 390 });
  app.loadSettings();
  const area = app.get('#read-area');
  Object.assign(area, { clientWidth: 390, scrollTop: 200, scrollHeight: 1600 });
  assert.equal(app.applyReadingWidth(false, 1132), true);
  assert.equal(app.state.settings.width, 1132);
  assert.equal(app.applyReadingWidth(true), true);
  assert.equal(app.get('#opt-width').value, '');
  assert.equal(app.state.settings.width, 1132);
  assert.equal(app.applyReadingWidth(false), true);
  assert.equal(app.get('#opt-width').value, 1132);
  assert.equal(area.scrollTop, 200);
});

test('typography steps stay in range and keep line-height precision', () => {
  const app = harness();
  app.loadSettings();
  app.adjustReadingStep('lineHeight', 1);
  assert.equal(app.state.settings.lineHeight, 1.83);
  for (let i = 0; i < 20; i++) app.adjustReadingStep('fontSize', 1);
  app.loadSettings();
  assert.equal(app.state.settings.fontSize, 24);
  app.adjustReadingStep('fontSize', -1);
  assert.equal(app.state.settings.fontSize, 23);
});

test('large diagrams can fit below 50% and zoom both dimensions around the viewport center', () => {
  const app = harness();
  const canvas = app.get('#diagram-canvas');
  const stage = app.get('#diagram-stage');
  const frame = app.get('#diagram-frame');
  Object.assign(canvas, { clientWidth: 800, clientHeight: 450, offsetWidth: 800, offsetHeight: 450 });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  Object.assign(frame.style, { paddingLeft: '25px', paddingRight: '25px', paddingTop: '25px', paddingBottom: '25px' });
  stage.getBoundingClientRect = () => {
    const width = parseFloat(stage.style.width);
    const height = parseFloat(stage.style.height);
    const left = Math.max(25, (canvas.clientWidth - width) / 2) - canvas.scrollLeft;
    const top = Math.max(25, (canvas.clientHeight - height) / 2) - canvas.scrollTop;
    return { left, top, width, height, right: left + width, bottom: top + height };
  };
  app.state.diagram = { width: 2600, height: 1600, scale: 1 };
  app.fitDiagram();
  assert.equal(app.get('#diagram-zoom-label').textContent, '25%');
  assert.equal(stage.style.width, '650px');
  assert.equal(stage.style.height, '400px');
  app.setDiagramScale(0.5);
  assert.equal(stage.style.width, '1300px');
  assert.equal(stage.style.height, '800px');
  assert.equal(canvas.scrollLeft, 275);
  assert.equal(canvas.scrollTop, 200);
});

test('PDF page boundaries keep table rows and blocks whole and progress through oversized content', () => {
  const context = { window: {}, module: { exports: {} } };
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname, '../view/export-pagination.js'), 'utf8'), context);
  const ends = context.module.exports;
  assert.deepEqual(Array.from(ends(2400, 1174, [[1100, 1190], [1050, 1110]])), [1050, 2224, 2400]);
  assert.deepEqual(Array.from(ends(2400, 1174, [[0, 2400], [1160, 1184]])), [1160, 2334, 2400]);
  assert.deepEqual(Array.from(ends(500, 1174, [[0, 500]])), [500]);
});

test('adjacent table rows share page boundaries without forcing one row per page', () => {
  const rows = Array.from({ length: 42 }, (_, index) => {
    const top = 160.25 + index * 96;
    return { tagName: 'TR', getBoundingClientRect: () => ({ top, bottom: top + 96, height: 96, width: 700 }) };
  });
  const context = {
    window: { scrollY: 0 },
    document: {
      querySelector: () => ({ querySelectorAll: () => rows }),
      createTreeWalker: () => ({ nextNode: () => null }),
      createRange: () => ({}),
    },
    NodeFilter: { SHOW_TEXT: 4 },
  };
  vm.runInNewContext(readFileSync(require('node:path').join(__dirname, '../view/export-pagination.js'), 'utf8'), context);
  assert.deepEqual(Array.from(context.window.mdreadExportPageEnds(4200, 1174)), [1120, 2272, 3424, 4200]);
});

test('display settings isolate reading shortcuts, keep Tab inside, and restore focus on Escape', () => {
  const app = harness();
  const panel = app.get('#display-popover');
  const [first, last] = [app.element(), app.element()];
  panel.querySelectorAll = () => [first, last];
  panel.classList.remove('hidden');
  panel.contains = el => el === first || el === last;
  last.focus();
  const press = (key, shiftKey = false) => app.onKey({
    key, shiftKey, target: app.dom.activeElement, preventDefault() {},
  });
  press('b');
  assert.equal(app.dom.body.classList.contains('sidebar-hidden'), false);
  press('Tab');
  assert.equal(app.dom.activeElement, first);
  press('Tab', true);
  assert.equal(app.dom.activeElement, last);
  press('Escape');
  assert.equal(panel.classList.contains('hidden'), true);
  assert.equal(app.dom.activeElement, app.get('#btn-display'));
});

test('theme radio arrows select and focus the next option, including wraparound', () => {
  const app = harness(); const group = app.element();
  const options = [app.element(), app.element(), app.element(), app.element()];
  let selected;
  options.forEach((option, i) => { option.closest = () => group; option.click = () => { selected = i; }; });
  group.querySelectorAll = () => options;
  assert.equal(app.handleThemeKey({ key: 'ArrowRight', target: options[3], preventDefault() {} }), true);
  assert.equal(selected, 0);
  assert.equal(app.dom.activeElement, options[0]);
  app.handleThemeKey({ key: 'ArrowLeft', target: options[0], preventDefault() {} });
  assert.equal(selected, 3);
  app.handleThemeKey({ key: 'Home', target: options[2], preventDefault() {} });
  assert.equal(selected, 0);
});

test('native modifier chords do not turn fullscreen or sidebar shortcuts into find or save', () => {
  const app = harness(); app.state.doc = doc('one.md');
  for (const key of ['f', 's']) {
    let prevented = false;
    app.onKey({ key, target: { tagName: 'BODY' }, metaKey: true, ctrlKey: true,
      preventDefault() { prevented = true; } });
    assert.equal(prevented, false);
  }
});

// Upgrading an install with the second outline enabled must keep reading
// preferences, while dropping the retired setting from subsequent saves.
test('legacy right outline preference is removed without resetting reading preferences', () => {
  const app = harness();
  app.storage.set('mdread:settings', JSON.stringify({ rail: true, theme: 'dark', width: 880, fontSize: 19 }));
  app.loadSettings();
  assert.equal(Object.hasOwn(app.state.settings, 'rail'), false);
  assert.equal(app.state.settings.appearance, 'dark');
  assert.equal(app.state.settings.darkTheme, 'dark');
  assert.equal(app.state.settings.width, 880);
  assert.equal(app.state.settings.fontSize, 19);
  app.saveSettings();
  assert.equal(Object.hasOwn(JSON.parse(app.storage.get('mdread:settings')), 'rail'), false);
  let prevented = false;
  app.onKey({ key: 'o', target: { tagName: 'BODY' }, preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
});

test('desktop files and document outline can be toggled independently', () => {
  const app = harness();
  app.state.doc = doc('note.md');
  app.state.outline = [{}];
  const press = key => app.onKey({ key, target: { tagName: 'BODY' }, preventDefault() {} });
  app.updatePaneButtons();
  assert.equal(app.get('#sidebar').inert, false);
  assert.equal(app.get('#pane-outline').inert, false);
  press('b');
  assert.equal(app.get('#sidebar').inert, true);
  assert.equal(app.get('#pane-outline').inert, false);
  press('o');
  assert.equal(app.get('#pane-outline').inert, true);
  press('b');
  assert.equal(app.get('#sidebar').inert, false);
  assert.equal(app.get('#pane-outline').inert, true);
});

test('direct files start with the files sidebar closed, including browser imports', () => {
  const app = harness();
  app.state.cfg = { empty: false, singleFile: 'note.md' };
  app.showFileBrowser();
  assert.equal(app.get('#sidebar').inert, true);
  app.state.cfg.singleFile = '';
  app.showFileBrowser();
  assert.equal(app.get('#sidebar').inert, false);

  app.state.virtualFiles = new Map();
  app.state.index.files = ['note.md'];
  app.showFileBrowser();
  assert.equal(app.get('#sidebar').inert, true);
  app.state.index.files = ['folder/note.md'];
  app.showFileBrowser();
  assert.equal(app.get('#sidebar').inert, false);
});

test('collapsing a folder hides its children and updates the disclosure button', () => {
  const app = harness();
  const row = app.element();
  const aria = new Map();
  row.firstElementChild = { setAttribute: (key, value) => aria.set(key, value) };
  row.lastElementChild = { hidden: true };
  app.setTreeOpen(row, true);
  assert.equal(row.lastElementChild.hidden, false);
  assert.equal(aria.get('aria-expanded'), 'true');
  app.setTreeOpen(row, false);
  assert.equal(row.lastElementChild.hidden, true);
  assert.equal(row.classList.contains('open'), false);
  assert.equal(aria.get('aria-expanded'), 'false');
});

test('the narrow outline replaces the files drawer and Escape restores the document', () => {
  const app = harness({ width: 390 });
  app.state.doc = doc('note.md');
  app.state.outline = [{}];
  const press = key => app.onKey({ key, target: { tagName: 'BODY' }, preventDefault() {} });
  app.updatePaneButtons();
  assert.equal(app.get('#sidebar').inert, false);
  assert.equal(app.get('#pane-outline').inert, true);
  press('o');
  assert.equal(app.get('#sidebar').inert, true);
  assert.equal(app.get('#pane-outline').inert, false);
  assert.equal(app.get('.main').inert, true);
  press('Escape');
  assert.equal(app.get('#pane-outline').inert, true);
  assert.equal(app.get('.main').inert, false);
});

test('new-document filenames come from the first heading', () => {
  const app = harness();
  app.state.composer.text = '# 日记/2026: 冬\n\n今天很冷。';
  assert.equal(app.composerFilename(), '日记 2026 冬.md');
  assert.equal(app.composerMarkdown(), '# 日记/2026: 冬\n\n今天很冷。');

  app.state.composer.text = '## 只有二级标题\n\n正文';
  assert.equal(app.composerFilename(), '未命名文档.md');

  app.state.composer.text = '# 我的**标题**\n\n正文';
  assert.equal(app.composerFilename(), '我的标题.md');
  assert.equal(app.sanitizeDocName('...'), '未命名文档');
});

test('saving a new document creates it inside the workspace and opens it', async () => {
  const app = harness();
  app.state.cfg = { root: '/tmp/notes', rootLabel: 'notes', empty: false, singleFile: '', canCreate: true };
  app.state.composer.title = '新笔记';
  app.state.composer.text = '正文';
  const creates = [];
  app.request((url, opts) => {
    if (url === '/api/create') {
      creates.push(JSON.parse(opts.body));
      return Promise.resolve(response({
        path: '新笔记.md', name: '新笔记.md', dir: '', text: '正文',
        revision: 'v1', mtime: 1, size: 12,
      }));
    }
    if (url.startsWith('/api/doc')) {
      return Promise.resolve(response({
        path: '新笔记.md', name: '新笔记.md', dir: '', text: '正文',
        revision: 'v1', mtime: 1, size: 12,
      }));
    }
    throw new Error(`unexpected request ${url}`);
  });
  assert.equal(await app.saveComposer(), true);
  assert.deepEqual(creates, [{ path: '新笔记.md', text: '正文' }]);
  assert.equal(app.state.doc.path, '新笔记.md');
  assert.equal(app.state.composer.text, '');
});

test('an existing filename gets a numbered suffix instead of being overwritten', async () => {
  const app = harness();
  app.state.cfg = { root: '/tmp/notes', empty: false, singleFile: '', canCreate: true };
  app.state.composer.title = '笔记';
  app.state.composer.text = '正文';
  const paths = [];
  app.request((url, opts) => {
    if (url === '/api/create') {
      const body = JSON.parse(opts.body);
      paths.push(body.path);
      if (paths.length === 1) return Promise.resolve(response({ error: '同名文件已存在' }, 409));
      return Promise.resolve(response({ path: body.path, name: body.path, dir: '', text: body.text, revision: 'v1', mtime: 1, size: 10 }));
    }
    if (url.startsWith('/api/doc')) {
      const name = decodeURIComponent(url.split('path=')[1]);
      return Promise.resolve(response({ path: name, name, dir: '', text: '正文', revision: 'v1', mtime: 1, size: 10 }));
    }
    throw new Error(`unexpected request ${url}`);
  });
  assert.equal(await app.saveComposer(), true);
  assert.deepEqual(paths, ['笔记.md', '笔记 2.md']);
  assert.equal(app.state.doc.path, '笔记 2.md');
});

test('without a writable workspace saving asks the native shell for a location', async () => {
  const app = harness();
  app.state.cfg = { root: '', empty: true, singleFile: '', canCreate: false };
  app.state.composer.title = '未命名';
  app.state.composer.text = '草稿';
  assert.equal(await app.saveComposer(), true);
  assert.equal(app.nativeSaveMessages.length, 1);
  assert.equal(app.nativeSaveMessages[0].name, '未命名.md');
  assert.equal(app.nativeSaveMessages[0].text, '草稿');
  assert.equal(app.nativeSaveMessages[0].directory, '');
});

test('an unfinished new document survives a reload in local storage', () => {
  const app = harness();
  app.state.composer.title = '半途';
  app.state.composer.text = '写了一半';
  app.saveComposerDraftNow();
  app.state.composer.title = '';
  app.state.composer.text = '';
  assert.equal(app.restoreComposerDraft(), true);
  assert.equal(app.state.composer.title, '半途');
  assert.equal(app.state.composer.text, '写了一半');
  app.clearComposerDraft();
  assert.equal(app.restoreComposerDraft(), false);
});

test('an empty new document is not written as a stray file', async () => {
  const app = harness();
  app.state.cfg = { root: '/tmp/notes', empty: false, singleFile: '', canCreate: true };
  let called = false;
  app.request(() => { called = true; throw new Error('should not save'); });
  assert.equal(await app.saveComposer(), false);
  assert.equal(called, false);
});

test('a cached page can still create a document against an older local server', async () => {
  const app = harness();
  app.state.cfg = { root: '/tmp/notes', empty: false, singleFile: '' };
  app.state.composer.title = '兼容旧服务';
  app.state.composer.text = '正文';
  const calls = [];
  app.request((url, opts) => {
    calls.push(url);
    if (url === '/api/save') {
      return Promise.resolve(response({ ok: true, revision: 'v1', mtime: 1, size: 10 }));
    }
    if (url.startsWith('/api/doc')) {
      return Promise.resolve(response({
        path: '兼容旧服务.md', name: '兼容旧服务.md', dir: '', text: '正文',
        revision: 'v1', mtime: 1, size: 10,
      }));
    }
    throw new Error(`unexpected request ${url}`);
  });
  assert.equal(await app.saveComposer(), true);
  assert.deepEqual(calls, ['/api/save', '/api/doc?path=%E5%85%BC%E5%AE%B9%E6%97%A7%E6%9C%8D%E5%8A%A1.md']);
  assert.equal(app.state.doc.path, '兼容旧服务.md');
});

test('native WKWebView keyboard and AppKit menu share one Command-R transition', () => {
  const app = harness({ native: true });
  app.state.doc = doc('note.md');
  const key = { key: 'r', target: { tagName: 'TEXTAREA' }, metaKey: true, preventDefault() {} };
  app.onKey(key);
  assert.equal(app.state.editing, true, 'WebKit keyboard must work even when native menu does not fire');
  app.nativeMenu('toggle-mode');
  assert.equal(app.state.editing, true, 'a duplicate native menu delivery must not reverse the transition');
});
