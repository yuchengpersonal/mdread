/* ==========================================================================
   mdread —— 前端阅读器
   ========================================================================== */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const html = document.documentElement;
  const systemDarkQuery = matchMedia('(prefers-color-scheme: dark)');

  const LSK = { set: 'mdread:settings', recent: 'mdread:recent' };
  const VIRTUAL_SESSION_KEY = 'mdread:virtual-workspace';
  const COMPOSER_DRAFT_KEY = 'mdread:new-document';
  const MATH_OPEN = '\uE000MDMATH';    // 私用区字符：不会出现在正常文本里
  const MATH_CLOSE = '\uE001';
  const NATIVE = !!window.webkit?.messageHandlers?.mdreadOpen;
  const ANDROID = html.classList.contains('android-reader');
  // GitHub Pages: reuse the reader, but never contact a file server or persist document data.
  const STATIC = html.dataset.mdreadStatic === '1';
  const viewAsset = rel => STATIC ? new URL(`view/${rel}`, location.href).href : `/view/${rel}`;
  // Android can create new documents through SAF, but opened files stay read-only.
  const readOnlyDocument = () => ANDROID && !state.doc?.unsaved;
  const FILE_DRAWER_WIDTH = 820;
  const OUTLINE_DRAWER_WIDTH = 1100;
  const DIAGRAM_ZOOM_STEP = 1.2;
  const DIAGRAM_MAX_SCALE = 4;
  const READING_COLORS = ['theme', 'teal', 'green', 'blue', 'violet', 'neutral'];
  const STEPPERS = {
    fontSize: { label: '字号', min: 13, max: 24, step: 1, format: n => `${n} px` },
    lineHeight: { label: '行高', min: 1.3, max: 2.2, step: 0.05, format: n => n.toFixed(2) },
  };
  const WIDTHS = [
    { value: '560', label: '窄', iconWidth: 8 },
    { value: '720', label: '标准', iconWidth: 12 },
    { value: '960', label: '宽', iconWidth: 16 },
    { value: 'fit', label: '适宽', iconWidth: 18 },
  ];
  const DEFAULTS = {
    ...readingThemes.preferences(),
    fontSize: 17,
    width: 720,
    fitWidth: false,
    font: 'sans',
    lineHeight: 1.78,
    lineNumbers: false,
    autoReload: true,
    headingColor: 'theme',
    codeColor: 'theme',
  };

  const ICONS = {
    folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7a2 2 0 0 1 2-2H10l2 2h6.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
    user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.4"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5.5" width="16" height="14.5" rx="2.4"/><path d="M8 3.5v4M16 3.5v4M4 10h16"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.5V12l3 2"/></svg>',
    file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h7.2L19 8.8v11.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5v-15A1.5 1.5 0 0 1 6.5 3.5Z"/><path d="M13.5 3.8V9h5.1"/></svg>',
    note: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.2M12 7.8h.01"/></svg>',
    tip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 18h5.6M10 21h4"/><path d="M12 3a6 6 0 0 1 3.6 10.8c-.8.6-1.1 1.4-1.1 2.2H9.5c0-.8-.3-1.6-1.1-2.2A6 6 0 0 1 12 3Z"/></svg>',
    important: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8 21 20H3L12 3.8Z"/><path d="M12 9v4.6M12 16.8h.01"/></svg>',
    warning: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8 21 20H3L12 3.8Z"/><path d="M12 9v4.6M12 16.8h.01"/></svg>',
    caution: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.2 3.5h7.6l4.7 4.7v7.6l-4.7 4.7H8.2l-4.7-4.7V8.2l4.7-4.7Z"/><path d="M12 7.6v5M12 16.4h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.2M12 7.8h.01"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.6 12S6.2 6 12 6s9.4 6 9.4 6-3.6 6-9.4 6S2.6 12 2.6 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>',
    pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4.5L20 8.5 15.5 4 4 15.5V20Z"/><path d="m13.8 5.7 4.5 4.5"/></svg>',
  };

  const state = {
    cfg: null,
    index: { ready: false, files: [] },
    doc: null,          // 当前文档 {path,name,text,mtime,size,virtual}
    dirty: false,
    autoSaveTimer: null,
    savePromise: null,
    lastSaveError: '',
    conflict: false,
    loadSeq: 0,
    workspaceSeq: 0,
    loading: false,
    watchBusy: false,
    editing: false,
    outline: [],
    outlineDesktop: true,
    outlineDrawer: false,
    settings: { ...DEFAULTS },
    recent: [],
    positions: {},
    mermaid: null,      // 懒加载后的 mermaid 实例
    mermaidLoading: null,   // Promise，避免并发重复加载
    mermaidFailed: null,    // 失败原因（不再重复尝试）
    mmdSeq: 0,
    mmdRenderEpoch: 0,
    mermaidRenderPromise: Promise.resolve(),
    virtualFiles: null,  // browser-dropped files; paths are relative to the dropped folder
    virtualLabel: '',
    staticPending: new Set(), // modified browser copies not yet exported
    blobUrls: new Map(),
    findHits: [],
    findIndex: -1,
    diagram: null,
    themeScheme: null,
    pdfExportPending: false,
    composer: {
      title: '',
      text: '',
      preview: false,
      saving: false,
      saved: false,
      restored: false,
      error: '',
    },
  };

  /* ------------------------------------------------------------------ */
  /* 基础工具                                                            */
  /* ------------------------------------------------------------------ */
  let focusInput;

  function setFocusInput(input) {
    if (focusInput === input) return;
    focusInput = input;
    delete document.activeElement?.dataset?.focusInput;
  }

  function focusControl(control, options) {
    if (!control) return;
    // WebViews can inherit focus visibility from the previous control when focus moves in script.
    if (focusInput) control.dataset.focusInput = focusInput;
    control.focus(options);
    if (document.activeElement !== control) delete control.dataset.focusInput;
  }

  function closeOverlay(ov) {
    if (ov) ov.classList.add('hidden');
    if (ov?.id === 'diagram-overlay') {
      state.diagram = null;
      $('#diagram-stage').replaceChildren();
    }
    $('#app').inert = $$('.overlay:not(.hidden)').length > 0;
    focusControl(ov?._returnFocus);
  }

  function showOverlay(ov) {
    if (!ov) return;
    closeDisplay();
    ov._returnFocus = document.activeElement;
    ov.classList.remove('hidden');
    const app = $('#app');
    if (app) app.inert = true;
    const panel = $('.panel', ov);
    if (panel && !panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
    const focusable = $('button:not(:disabled), input, select, [tabindex="0"]', ov);
    focusControl(panel || focusable || ov);
  }

  function toast(msg, ms = 1800) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), ms);
  }

  async function api(url, opts) {
    if (STATIC) {
      // Fail closed: even a future server-only action must never send a request.
      if (url === '/api/config') return { empty: true, canCreate: false, root: '', rootLabel: '浏览器本地文件', version: '1.7.6 Web' };
      if (url.startsWith('/api/dir?')) return { entries: [] };
      if (url === '/api/index') return { ready: true, files: [] };
      if (url.startsWith('/api/link-targets?')) return {};
      throw new Error('网页版只处理当前标签页内的本地文件');
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || `HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch { return s; }
  }

  function docHash(path, anchor) {
    const base = `#/${path ? encodeURIComponent(path) : ''}`;
    return anchor ? `${base}#${anchor}` : base;
  }

  function joinPath(dir, rel) {
    if (!rel || /^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith('//') || /[\\\0]/.test(rel)) return '';
    const base = rel.startsWith('/') ? rel.slice(1) : (dir ? `${dir}/${rel}` : rel);
    const out = [];
    for (const part of base.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!out.length) return '';
        out.pop();
      } else out.push(part);
    }
    return out.join('/');
  }

  function dirname(p) {
    const i = p.lastIndexOf('/');
    return i < 0 ? '' : p.slice(0, i);
  }

  function prettyPath(p) {
    const path = String(p || '').replace(/\/+$/, '');
    if (!path) return '';
    return path.replace(/^\/Users\/[^/]+/, '~') || '/';
  }

  function middleEllipsis(value, max = 54) {
    const text = String(value || '');
    if (text.length <= max) return text;
    const head = Math.ceil((max - 1) * 0.42);
    const tail = Math.floor((max - 1) - head);
    return text.slice(0, head) + '…' + text.slice(-tail);
  }

  function workspaceLabels() {
    if (state.virtualFiles) {
      return { name: state.virtualLabel || '临时文件', full: state.virtualLabel || '' };
    }
    const label = state.cfg?.rootLabel;
    if (label) return { name: label, full: label };
    const root = state.cfg?.root || '';
    const name = root.replace(/\/+$/, '').split('/').pop() || 'mdread';
    return { name, full: prettyPath(root) };
  }

  function syncNativeTitle(name) {
    window.webkit?.messageHandlers?.mdreadTitle?.postMessage(name ? `${name} — mdread` : 'mdread');
  }

  function closeDisplay() {
    const panel = $('#display-popover');
    if (panel.classList.contains('hidden')) return;
    const restoreFocus = panel.contains(document.activeElement);
    panel.classList.add('hidden');
    const trigger = $('#btn-display');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) focusControl(trigger);
  }

  function toggleDisplay() {
    const panel = $('#display-popover');
    if (!panel.classList.contains('hidden')) {
      closeDisplay();
      return;
    }
    state.themeScheme = null;
    updateThemeControls();
    panel.classList.remove('hidden');
    $('#btn-display').setAttribute('aria-expanded', 'true');
    focusControl($('button[aria-checked="true"]', panel));
  }

  function handleDisplayKey(e) {
    const panel = $('#display-popover');
    if (panel.classList.contains('hidden')) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDisplay();
      return true;
    }
    if ((e.metaKey || e.ctrlKey) && [',', 'f', 'g', 's'].includes(e.key.toLowerCase())) {
      closeDisplay();
      return false;
    }
    if (e.key === 'Tab') {
      const nodes = $$('button:not(:disabled):not([tabindex="-1"]), input', panel)
        .filter(node => !node.closest?.('[hidden]'));
      const index = nodes.indexOf(document.activeElement);
      if (nodes.length && (index < 0 || (!e.shiftKey && index === nodes.length - 1) || (e.shiftKey && index === 0))) {
        e.preventDefault();
        focusControl(nodes[e.shiftKey ? nodes.length - 1 : 0]);
      }
    }
    // Keep reading shortcuts from firing while the display controls have focus.
    return true;
  }

  function handleThemeKey(e) {
    const group = e.target.closest?.('[role="radiogroup"]');
    if (!group || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return false;
    const options = $$('[role="radio"]', group);
    if (!options.length) return false;
    e.preventDefault();
    const index = options.indexOf(e.target);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 :
      (index + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : options.length - 1)) % options.length;
    options[next].click();
    focusControl(options[next]);
    return true;
  }

  function shortDay(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    return text.replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, '$1.$2.$3');
  }

  function splitTags(value) {
    return String(value || '').split(/[,，;；]/).map((tag) => tag.trim()).filter(Boolean);
  }

  function openVirtualDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('mdread-temporary-files', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('workspaces', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('浏览器存储不可用'));
    });
  }

  async function saveVirtualWorkspace(files, label) {
    if (STATIC) return; // Pages project paths share an origin: do not retain private files in IndexedDB.
    const id = sessionStorage.getItem(VIRTUAL_SESSION_KEY) ||
      (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const db = await openVirtualDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('workspaces', 'readwrite');
        tx.objectStore('workspaces').put({ id, label, scope: workspaceKey(), files: Array.from(files.entries()) });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('写入浏览器存储失败'));
        tx.onabort = () => reject(tx.error || new Error('浏览器存储空间不足'));
      });
      sessionStorage.setItem(VIRTUAL_SESSION_KEY, id);
    } finally { db.close(); }
  }

  async function restoreVirtualWorkspace() {
    if (STATIC) return false;
    const id = sessionStorage.getItem(VIRTUAL_SESSION_KEY);
    if (!id) return false;
    const db = await openVirtualDb();
    let saved;
    try {
      saved = await new Promise((resolve, reject) => {
        const req = db.transaction('workspaces', 'readonly').objectStore('workspaces').get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('读取浏览器存储失败'));
      });
    } finally { db.close(); }
    if (!saved?.files?.length) {
      sessionStorage.removeItem(VIRTUAL_SESSION_KEY);
      return false;
    }
    if (saved.scope !== workspaceKey()) return false;
    state.virtualFiles = new Map(saved.files);
    state.virtualLabel = saved.label || '临时文件';
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* 设置                                                                */
  /* ------------------------------------------------------------------ */
  function buildReadingControls() {
    const options = (items, attribute) => items.map(({ id, label }) => `
      <button type="button" ${attribute}="${id}" role="radio" aria-checked="false">${label}</button>`).join('');
    const groups = Object.entries(readingThemes.groups);
    const cards = (scheme) => readingThemes.catalog[scheme].map(({ id, label }) => `
      <button class="theme-option" type="button" data-theme-option="${id}" role="radio" aria-checked="false">
        <span class="theme-preview" aria-hidden="true">
          <span class="theme-sample" data-theme="${id}" data-scheme="${scheme}">
            <strong>阅读笔记</strong>
            <span>一页好文字</span>
            <span><code>Markdown</code> <span class="sample-link">链接</span></span>
          </span>
        </span>
        <span class="theme-label">${label}</span>
      </button>`).join('');
    const galleries = groups.map(([scheme, label]) => `
      <div class="theme-grid" data-theme-gallery="${scheme}" role="radiogroup" aria-label="${label}" hidden>
        ${cards(scheme)}
      </div>`).join('');
    $$('[data-theme-controls]').forEach(control => {
      control.innerHTML = `
        <div class="appearance-row">
          <span class="appearance-label">外观模式</span>
          <div class="segmented appearance-modes" role="radiogroup" aria-label="外观模式">
            ${options(readingThemes.modes, 'data-appearance-option')}
          </div>
        </div>
        <div class="theme-toolbar">
          <div class="theme-tabs" role="radiogroup" aria-label="选择主题色系">
            ${options(groups.map(([id, label]) => ({ id, label })), 'data-theme-scheme')}
          </div>
          <span class="theme-current">正在使用 <strong data-active-theme></strong></span>
        </div>
        ${galleries}`;
    });

    $$('[data-stepper]').forEach(control => {
      const { label } = STEPPERS[control.dataset.stepper];
      control.className = 'stepper';
      control.setAttribute('role', 'group');
      control.setAttribute('aria-label', label);
      control.innerHTML = `
        <button type="button" data-delta="-1" aria-label="减小${label}">−</button>
        <output aria-label="当前${label}"></output>
        <button type="button" data-delta="1" aria-label="增大${label}">+</button>`;
    });

    const widths = WIDTHS.map(({ value, label, iconWidth }) => {
      const inset = (22 - iconWidth) / 2;
      return `
        <button type="button" data-reading-width="${value}" aria-pressed="false">
          <svg viewBox="0 0 22 18" aria-hidden="true">
            <rect x="1" y="2" width="20" height="14" rx="2"/>
            <path d="M${inset} 6h${iconWidth}m-${iconWidth} 3h${iconWidth}m-${iconWidth} 3h${iconWidth}"/>
          </svg>
          ${label}
        </button>`;
    }).join('');
    $$('[data-width-options]').forEach(control => {
      control.className = 'segmented width-options';
      control.setAttribute('role', 'group');
      control.setAttribute('aria-label', '阅读宽度预设');
      control.innerHTML = widths;
    });
  }

  function loadSettings() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(LSK.set) || '{}');
    } catch { /* Use defaults. */ }
    state.settings = { ...DEFAULTS, ...saved, ...readingThemes.preferences(saved) };
    const s = state.settings;
    delete s.rail;
    delete s.theme;
    if (!['sans', 'serif', 'mono'].includes(s.font)) s.font = DEFAULTS.font;
    for (const key of ['headingColor', 'codeColor']) {
      if (!READING_COLORS.includes(s[key])) s[key] = DEFAULTS[key];
    }
    for (const [key, min, max] of [['fontSize', 13, 24], ['width', 480, 1200], ['lineHeight', 1.3, 2.2]]) {
      s[key] = Number.isFinite(Number(s[key])) ? Math.min(max, Math.max(min, Number(s[key]))) : DEFAULTS[key];
    }
    for (const key of ['fitWidth', 'lineNumbers', 'autoReload']) {
      if (typeof s[key] !== 'boolean') s[key] = DEFAULTS[key];
    }
    state.recent = [];
  }

  function saveSettings() {
    try { localStorage.setItem(LSK.set, JSON.stringify(state.settings)); } catch { /* 阅读仍可继续 */ }
  }

  function currentAppearance() {
    return readingThemes.resolve(state.settings, systemDarkQuery.matches);
  }

  function updateThemeControls({ scheme, theme } = currentAppearance()) {
    const viewedScheme = state.themeScheme || scheme;
    const check = (button, active) => {
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    };
    $$('[data-appearance-option]').forEach(button =>
      check(button, button.dataset.appearanceOption === state.settings.appearance));
    $$('[data-theme-scheme]').forEach(button =>
      check(button, button.dataset.themeScheme === viewedScheme));
    $$('[data-theme-gallery]').forEach(gallery => {
      gallery.hidden = gallery.dataset.themeGallery !== viewedScheme;
      const selection = state.settings[readingThemes.keyFor(gallery.dataset.themeGallery)];
      $$('[data-theme-option]', gallery).forEach(button => check(button, button.dataset.themeOption === selection));
    });
    const name = readingThemes.catalog[scheme].find(item => item.id === theme).label;
    $$('[data-active-theme]').forEach(label => { label.textContent = name; });
  }

  function applySettings() {
    const s = state.settings;
    const appearance = currentAppearance();
    const dark = appearance.scheme === 'dark';
    html.dataset.theme = appearance.theme;
    html.dataset.scheme = appearance.scheme;
    html.dataset.font = s.font;
    html.dataset.headingColor = s.headingColor;
    html.dataset.codeColor = s.codeColor;
    html.style.setProperty('--fs', `${s.fontSize}px`);
    html.style.setProperty('--lh', String(s.lineHeight));
    html.style.setProperty('--measure', `${Math.round(s.width)}px`);
    document.body.classList.toggle('fit-width', !!s.fitWidth);
    html.style.setProperty('--font-body',
      s.font === 'serif' ? 'var(--font-serif)' : s.font === 'mono' ? 'var(--font-mono)' : 'var(--font-sans)');
    updatePaneButtons();
    const nativeTheme = s.appearance === 'system' ? 'auto' : s.appearance;
    window.webkit?.messageHandlers?.mdreadTheme?.postMessage(nativeTheme);

    const hlLight = $('#hljs-light');
    const hlDark = $('#hljs-dark');
    if (hlLight && hlDark) {
      hlLight.media = dark ? 'not all' : 'all';
      hlDark.media = dark ? 'all' : 'not all';
    }
    $$('.code-block').forEach((b) => b.classList.toggle('with-lines', !!s.lineNumbers));

    // 设置面板 / 快速显示面板的控件同步
    const set = (id, v) => { const el = $(id); if (el) el.value = v; };
    set('#opt-width', s.fitWidth ? '' : Math.round(s.width));
    set('#opt-font', s.font);
    set('#opt-heading-color', s.headingColor);
    set('#opt-code-color', s.codeColor);
    const popupWidth = $('#popup-width');
    if (popupWidth) popupWidth.textContent = s.fitWidth ? '随窗口' : `${Math.round(s.width)} px`;
    const lineNumbers = $('#opt-lineno'); if (lineNumbers) lineNumbers.checked = !!s.lineNumbers;
    const autoReload = $('#opt-autoreload'); if (autoReload) autoReload.checked = !!s.autoReload;
    updateThemeControls(appearance);
    $$('.theme-sample').forEach(sample => {
      sample.dataset.headingColor = s.headingColor;
      sample.dataset.codeColor = s.codeColor;
    });
    $$('[data-stepper]').forEach(control => {
      const value = s[control.dataset.stepper];
      const { format, min, max } = STEPPERS[control.dataset.stepper];
      $('output', control).textContent = format(value);
      $('[data-delta="-1"]', control).setAttribute('aria-disabled', String(value <= min));
      $('[data-delta="1"]', control).setAttribute('aria-disabled', String(value >= max));
    });
    const width = s.fitWidth ? 'fit' : String(Math.round(s.width));
    $$('[data-reading-width]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.readingWidth === width));
    });
  }

  function adjustReadingStep(key, direction) {
    const { min, max, step } = STEPPERS[key];
    const next = clampZoom(state.settings[key] + step * direction, min, max);
    if (next === state.settings[key]) return;
    state.settings[key] = next;
    afterSettingChange();
  }

  function onSystemThemeChange() {
    if (state.settings.appearance !== 'system' || html.dataset.theme === currentAppearance().theme) return;
    applySettings();
    redrawMermaidTheme();
  }

  function bindSystemTheme() {
    // Keep the MediaQueryList alive so system appearance changes reach the reader.
    if (typeof systemDarkQuery.addEventListener === 'function') {
      systemDarkQuery.addEventListener('change', onSystemThemeChange);
    } else if (typeof systemDarkQuery.addListener === 'function') {
      systemDarkQuery.addListener(onSystemThemeChange);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 目录树（懒加载：展开某层时才读取该层）                                */
  /* ------------------------------------------------------------------ */
  let treeSeq = 0;
  function isDocument(path) {
    return !path.split('/').some((part) => part.startsWith('.') ||
      ['node_modules', '__pycache__', '.git', '.venv'].includes(part)) &&
      /\.(md|markdown|mdown|mkd|mkdn|mdx|txt|text|rst|org)$/i.test(path);
  }

  function readVirtualDir(rel) {
    const prefix = rel ? `${rel}/` : '';
    const entries = new Map();
    for (const [path, file] of state.virtualFiles) {
      if (!isDocument(path)) continue;
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) {
        const name = rest.slice(0, slash);
        if (name && !entries.has(name)) entries.set(name, { type: 'dir', name, path: prefix + name });
      } else if (isDocument(rest)) {
        entries.set(rest, { type: 'file', name: rest, path, size: file.size, mtime: file.lastModified / 1000 });
      }
    }
    return { entries: Array.from(entries.values()).sort((a, b) =>
      (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1)) };
  }

  function readDir(path) {
    return state.virtualFiles ? Promise.resolve(readVirtualDir(path)) : api(`/api/dir?path=${encodeURIComponent(path)}`);
  }

  async function loadRoot(reset = false) {
    const token = ++treeSeq;
    const workspace = state.workspaceSeq;
    const data = await readDir('');
    if (token !== treeSeq || workspace !== state.workspaceSeq) return;
    const root = $('#tree');
    if (reset) {
      root.replaceChildren();
      $('#tree-results').replaceChildren();
    }
    renderEntries(data.entries, root);
    const labels = workspaceLabels();
    $('#root-name').textContent = labels.name;
    $('#root-name').title = labels.full;
    updateWorkspaceUI();
    renderFiltered();
  }

  function markName(name, q) {
    if (!q) return escapeHtml(name);
    const i = name.toLowerCase().indexOf(q);
    if (i < 0) return escapeHtml(name);
    return escapeHtml(name.slice(0, i)) + '<span class="hit">' + escapeHtml(name.slice(i, i + q.length)) + '</span>' + escapeHtml(name.slice(i + q.length));
  }

  function setTreeOpen(li, open) {
    li.classList.toggle('open', open);
    li.firstElementChild.setAttribute('aria-expanded', String(open));
    li.lastElementChild.hidden = !open;
  }

  function makeDirLi(node) {
    const li = document.createElement('li');
    li.dataset.path = node.path;
    li.dataset.dir = '1';
    li.innerHTML = `<button type="button" class="node dir" aria-expanded="false" title="${escapeHtml(node.name)}"><span class="tw" aria-hidden="true"></span>${ICONS.folder}<span class="nm">${escapeHtml(node.name)}</span></button>`;
    const head = $('.node', li);
    const ul = document.createElement('ul');
    ul.hidden = true;
    li.appendChild(ul);
    head.addEventListener('click', () => {
      const open = !li.classList.contains('open');
      setTreeOpen(li, open);
      if (open) void fillDir(li, node.path);
    });
    return li;
  }

  async function fillDir(li, path, { quiet = false } = {}) {
    const ul = li.lastElementChild;
    if (li._loading) return li._loading;
    const workspace = state.workspaceSeq;
    li._loading = (async () => {
      try {
        const data = await readDir(path);
        if (workspace !== state.workspaceSeq || !li.isConnected) return;
        if (data.entries.length) renderEntries(data.entries, ul);
        else if (!ul.firstElementChild?.classList.contains('dir-hint')) {
          ul.innerHTML = '<li class="dir-hint">没有 Markdown 文件</li>';
        }
        li.dataset.loaded = '1';
      } catch (err) {
        if (!quiet && li.isConnected && workspace === state.workspaceSeq) toast(`读取目录失败：${err.message}`);
      } finally {
        li._loading = null;
      }
    })();
    return li._loading;
  }

  function makeFileLi(node) {
    const li = document.createElement('li');
    li.dataset.path = node.path;
    li.innerHTML = `<button type="button" class="node" title="${escapeHtml(node.path)}">${ICONS.file}<span class="nm">${escapeHtml(node.name)}</span></button>`;
    const el = $('.node', li);
    if (state.doc && state.doc.path === node.path) el.classList.add('active');
    el.addEventListener('click', () => openDoc(node.path));
    return li;
  }

  function renderEntries(entries, list) {
    const types = new Map(entries.map(({ path, type }) => [path, type]));
    const existing = new Map();
    for (const row of Array.from(list.children)) {
      const path = row.dataset.path;
      const type = row.dataset.dir === '1' ? 'dir' : 'file';
      if (types.get(path) === type) existing.set(path, row);
      else row.remove();
    }
    let next = list.firstElementChild;
    for (const entry of entries) {
      const row = existing.get(entry.path) || (entry.type === 'dir' ? makeDirLi(entry) : makeFileLi(entry));
      if (row !== next) list.insertBefore(row, next);
      next = row.nextElementSibling;
    }
  }

  function updateTreeEmpty() {
    const empty = $('#tree').children.length === 0;
    const label = $('#tree-empty');
    label.textContent = state.cfg?.empty && !state.virtualFiles ? '尚未选择文件或文件夹' : '没有找到可阅读的 Markdown 文件';
    label.classList.toggle('hidden', !empty);
  }

  /* 筛选：有输入时用后台索引做全仓库扁平搜索 */
  function renderFiltered(q = $('#tree-filter').value.trim().toLowerCase()) {
    const tree = $('#tree');
    const results = $('#tree-results');
    tree.hidden = !!q;
    results.hidden = !q;
    if (!q) {
      updateTreeEmpty();
      return;
    }
    const idx = state.index;
    const pool = allFiles();
    const hits = pool.filter((p) => p.toLowerCase().includes(q)).slice(0, 300);
    const empty = $('#tree-empty');
    empty.classList.toggle('hidden', hits.length > 0);
    if (!hits.length) empty.textContent = idx.ready ? '没有匹配的文件' : '正在查找文件…';
    if (results.dataset.query === q && results.children.length === hits.length &&
        hits.every((path, index) => results.children[index].dataset.path === path)) return;
    results.dataset.query = q;
    results.replaceChildren();
    hits.forEach((p) => {
      const name = p.split('/').pop();
      const li = document.createElement('li');
      li.dataset.path = p;
      li.innerHTML = `<button type="button" class="node" title="${escapeHtml(p)}">${ICONS.file}<span class="nm">${markName(name, q)}<span class="node-dir"> ${escapeHtml(dirname(p))}</span></span></button>`;
      const el = $('.node', li);
      if (state.doc && state.doc.path === p) el.classList.add('active');
      el.addEventListener('click', () => openDoc(p));
      results.appendChild(li);
    });
  }

  function loadedFiles() {
    return $$('#tree li[data-path]:not([data-dir])').map((li) => li.dataset.path);
  }

  function allFiles() {
    if (state.index.ready && state.index.files.length) return state.index.files;
    return loadedFiles();
  }

  let indexTimer = null;
  let indexSeq = 0;
  async function refreshIndex() {
    clearTimeout(indexTimer);
    const token = ++indexSeq;
    const workspace = state.workspaceSeq;
    if (state.virtualFiles) {
      state.index = { ready: true, files: Array.from(state.virtualFiles.keys()).filter(isDocument).sort() };
      $('#index-status').textContent = `${state.index.files.length} 个文档`;
      updateWorkspaceUI();
      renderFiltered();
      return;
    }
    try {
      const idx = await api('/api/index');
      if (token !== indexSeq || workspace !== state.workspaceSeq) return;
      state.index = idx;
      updateWorkspaceUI();
      renderFiltered();
      const status = idx.error ? '文件列表更新失败' :
        !idx.ready ? '正在读取文件…' : `${allFiles().length} 个文档${idx.truncated ? ' · 索引已达上限' : ''}`;
      if ($('#index-status').textContent !== status) $('#index-status').textContent = status;
      if (!idx.ready) indexTimer = setTimeout(refreshIndex, 1200);     // 索引在后台构建，就绪后自动补齐
    } catch { /* 忽略 */ }
  }

  let treeRefreshing = false;
  async function refreshTreeTick() {
    if (treeRefreshing || !state.settings.autoReload || document.hidden || $('#sidebar').inert ||
        !state.cfg || state.cfg.empty || state.cfg.singleFile || state.virtualFiles) return;
    treeRefreshing = true;
    const workspace = state.workspaceSeq;
    try {
      await loadRoot();
      for (const li of $$('#tree li[data-dir="1"].open')) {
        if (workspace !== state.workspaceSeq || document.hidden || $('#sidebar').inert) return;
        if (li.isConnected && li.classList.contains('open') && !li.closest('ul[hidden]')) {
          await fillDir(li, li.dataset.path, { quiet: true });
        }
      }
      if (workspace === state.workspaceSeq) await refreshIndex();
    } catch { /* 后台读取失败时保留当前文件列表，下次再试 */ }
    finally { treeRefreshing = false; }
  }

  /* 逐层展开到某个目录，返回它的 li（必要时现建节点） */
  async function ensureTreeDir(dirPath) {
    if (!dirPath) return null;
    const workspace = state.workspaceSeq;
    const parts = String(dirPath).split('/').filter(Boolean);
    let parentUl = $('#tree');
    let dirLi = null;
    for (let i = 0; i < parts.length; i++) {
      const p = parts.slice(0, i + 1).join('/');
      dirLi = Array.from(parentUl.children).find((c) => c.dataset.path === p);
      if (!dirLi) {
        dirLi = makeDirLi({ type: 'dir', name: parts[i], path: p });
        parentUl.appendChild(dirLi);
      }
      setTreeOpen(dirLi, true);
      if (dirLi.dataset.loaded !== '1') await fillDir(dirLi, p);
      if (workspace !== state.workspaceSeq || !dirLi.isConnected || !dirLi.classList.contains('open')) return null;
      parentUl = dirLi.lastElementChild;
    }
    return dirLi;
  }

  /* 让某个文件在树里可见并高亮 */
  async function setActiveInTree(path) {
    $$('#tree .node.active, #tree-results .node.active').forEach((el) => el.classList.remove('active'));
    const tree = $('#tree');
    let li = $$('li[data-path]:not([data-dir])', tree).find((n) => n.dataset.path === path);
    if (!li && !tree.hidden) {
      await ensureTreeDir(dirname(path));
      if (state.doc?.path !== path) return;
      li = $$('li[data-path]:not([data-dir])', tree).find((n) => n.dataset.path === path);
    }
    const result = $$('#tree-results li').find((n) => n.dataset.path === path);
    for (const row of [li, result]) row?.firstElementChild.classList.add('active');
    if (!$('#sidebar').inert) (tree.hidden ? result : li)?.scrollIntoView({ block: 'nearest' });
  }

  /* 把某个目录展开并滚动过去（用于“拖目录/app 传入目录”的场景） */
  async function focusDirInTree(dirPath) {
    $('#tree-filter').value = '';
    renderFiltered();
    const li = await ensureTreeDir(dirPath);
    if (!li) return;
    setTreeOpen(li, true);
    li.scrollIntoView({ block: 'center' });
    const node = $('.node', li);
    if (node) {
      node.classList.add('flash');
      setTimeout(() => node.classList.remove('flash'), 1400);
    }
    setFilesOpen(true);
  }

  /* ------------------------------------------------------------------ */
  /* Markdown 预处理 & 渲染                                              */
  /* ------------------------------------------------------------------ */
  function splitFrontMatter(text) {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
    if (!m) return { body: text, meta: null };
    const meta = {};
    m[1].split(/\r?\n/).forEach((line) => {
      const kv = /^([A-Za-z0-9_\-. ]+):\s*(.*)$/.exec(line);
      if (kv) meta[kv[1].trim()] = kv[2].trim().replace(/^["']|["']$/g, '');
    });
    return { body: text.slice(m[0].length), meta };
  }

  /* 把源码切成「代码 / 数学 / 文本」片段，代码与公式原样保留，
     避免 Markdown 把 LaTeX 里的 \\ \, _ { } 吃掉（例如矩阵换行、\, 空格）。 */
  function scanBlocks(src) {
    const chunks = [];
    const n = src.length;
    let i = 0, buf = '', bufStart = 0;
    const flush = () => {
      if (buf) { chunks.push({ type: 'text', text: buf, start: bufStart, end: bufStart + buf.length }); buf = ''; }
    };

    while (i < n) {
      const atLineStart = i === 0 || src[i - 1] === '\n';
      if (atLineStart) {
        const fence = /^( {0,3})(`{3,}|~{3,})/.exec(src.slice(i, i + 8));
        if (fence) {
          const char = fence[2][0];
          const close = new RegExp(`\\n {0,3}\\${char}{${fence[2].length},}[^\\n]*(?:\\n|$)`);
          const rest = src.slice(i + fence[0].length);
          const cm = close.exec(rest);
          const end = cm ? i + fence[0].length + cm.index + cm[0].length : n;
          flush();
          chunks.push({ type: 'code', text: src.slice(i, end), start: i, end });
          i = end;
          continue;
        }
      }
      // 行内代码
      if (src[i] === '`') {
        let r = 0;
        while (src[i + r] === '`') r++;
        const tick = '`'.repeat(r);
        const j = src.indexOf(tick, i + r);
        if (j > -1) {
          flush();
          chunks.push({ type: 'code', text: src.slice(i, j + r), start: i, end: j + r });
          i = j + r;
          continue;
        }
      }
      // 块级公式
      if (src.startsWith('$$', i) || src.startsWith('\\[', i)) {
        const close = src.startsWith('$$', i) ? '$$' : '\\]';
        const j = src.indexOf(close, i + 2);
        if (j > -1) {
          flush();
          chunks.push({ type: 'math', tex: src.slice(i + 2, j), display: true });
          i = j + close.length;
          continue;
        }
      }
      // \( ... \)
      if (src.startsWith('\\(', i)) {
        const j = src.indexOf('\\)', i + 2);
        if (j > -1) {
          flush();
          chunks.push({ type: 'math', tex: src.slice(i + 2, j), display: false });
          i = j + 2;
          continue;
        }
      }
      // $ ... $
      if (src[i] === '$') {
        const hit = parseInlineDollar(src, i);
        if (hit) {
          flush();
          chunks.push({ type: 'math', tex: hit.tex, display: false });
          i = hit.end;
          continue;
        }
      }
      if (!buf) bufStart = i;
      buf += src[i];
      i++;
    }
    flush();
    return chunks;
  }

  // 行内 $...$：开 $ 后不接空白/数字，闭 $ 前不接空白、后不接数字（避免误伤 “$100 与 $200”）
  function parseInlineDollar(src, start) {
    const n = src.length;
    let j = start + 1;
    if (j >= n || /\s/.test(src[j]) || /\d/.test(src[j])) return null;
    let k = j;
    while (k < n) {
      const c = src[k];
      if (c === '\\') { k += 2; continue; }
      if (c === '\n' || c === '$') break;
      k++;
    }
    if (k >= n || src[k] !== '$') return null;
    if (/\s/.test(src[k - 1] || '') || /\d/.test(src[k + 1] || '')) return null;
    return { tex: src.slice(j, k), end: k + 1 };
  }

  /* 预处理：脚注 + 公式占位。只处理代码之外的文本。 */
  function preprocess(src) {
    let chunks = scanBlocks(src);

    // 1) 摘掉脚注定义
    const defs = new Map();
    chunks = chunks.map((c) => {
      if (c.type !== 'text') return c;
      const text = c.text.replace(/^\[\^([^\]\n]+)\]:[ \t]*(.+)(?:\n[ \t]{2,}(.+))*$/gm, (all, label) => {
        defs.set(label, all.replace(/^\[\^[^\]\n]+\]:[ \t]*/, '').replace(/\n[ \t]{2,}/g, ' '));
        return '';
      });
      return { type: 'text', text };
    });

    // 2) 公式占位 + 脚注引用
    const math = [];
    const order = [];
    let result = chunks.map((c) => {
      if (c.type === 'code') return c.text;
      if (c.type === 'math') {
        math.push({ tex: c.tex, display: c.display });
        // 用私用区字符包裹，避免正文里恰好写到 "@@MDMATH0@@" 时被误替换
        return `${MATH_OPEN}${math.length - 1}${MATH_CLOSE}`;
      }
      return c.text.replace(/\[\^([^\]\n]+)\]/g, (all, label) => {
        if (!defs.has(label)) return all;
        if (!order.includes(label)) order.push(label);
        const i = order.indexOf(label) + 1;
        return `<sup class="fn-ref" id="fnref-${escapeHtml(label)}"><a href="#fn-${escapeHtml(label)}">[${i}]</a></sup>`;
      });
    }).join('');

    // 3) 文末脚注列表
    if (defs.size) {
      const items = order.concat(Array.from(defs.keys()).filter((k) => !order.includes(k)))
        .filter((k) => defs.has(k))
        .map((k) => {
          const back = `<a class="fn-back" href="#fnref-${escapeHtml(k)}">↩</a>`;
          return `<li id="fn-${escapeHtml(k)}">${defs.get(k)} ${back}</li>`;
        })
        .join('');
      result += `\n\n<section class="footnotes">\n<ol>${items}</ol>\n</section>\n`;
    }
    return { text: result, math };
  }

  function restoreMath(htmlStr, math) {
    const re = new RegExp(`${MATH_OPEN}(\\d+)${MATH_CLOSE}`, 'g');
    return htmlStr.replace(re, (all, idx) => {
      const item = math[Number(idx)];
      if (!item) return '';
      const cls = item.display ? 'md-math-display' : 'md-math-inline';
      return `<span class="${cls}">${escapeHtml(item.tex.trim())}</span>`;
    });
  }

  function setupMarked() {
    window.marked.setOptions({ gfm: true, breaks: false, pedantic: false, silent: true });
    // 任务列表、脚注等由 marked 的 GFM 支持 + 后处理完成
  }

  function sanitize(dirty) {
    // 缺了消毒库就宁可报错，也不能把未消毒的 HTML 直接插进页面
    if (!window.DOMPurify) throw new Error('DOMPurify 未加载，已停止渲染以保护本地文件');
    const options = {
      ADD_TAGS: ['details', 'summary', 'kbd', 'mark', 'input', 'section', 'figure', 'figcaption', 'dl', 'dt', 'dd'],
      ADD_ATTR: ['id', 'class', 'target', 'rel', 'align', 'checked', 'disabled', 'type', 'start', 'value', 'colspan', 'rowspan', 'loading', 'data-lang'],
      FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link'],
      FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick'],
      ALLOW_DATA_ATTR: false,
    };
    if (!STATIC) return window.DOMPurify.sanitize(dirty, options);
    // Parse in an inert fragment. Make image sources inert until rewritten to
    // explicitly selected local blobs; disallow active/media elements and URL-bearing extras.
    options.USE_PROFILES = { html: true };
    options.FORBID_TAGS.push('video', 'audio', 'source', 'track', 'picture', 'svg', 'math');
    options.FORBID_ATTR.push('srcset', 'poster', 'background', 'ping', 'action', 'formaction', 'autoplay');
    options.RETURN_DOM_FRAGMENT = true;
    const fragment = window.DOMPurify.sanitize(dirty, options);
    fragment.querySelectorAll('img[src]').forEach(image => {
      image.setAttribute('data-mdread-src', image.getAttribute('src'));
      image.removeAttribute('src');
    });
    const inert = document.createElement('template');
    inert.content.append(fragment);
    return inert.innerHTML;
  }

  function slugify(text, used) {
    let base = String(text).trim().toLowerCase()
      .replace(/[\s\u3000]+/g, '-')
      .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~，。！？；：、"“”‘’（）《》【】·…—]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'section';
    let id = base, i = 1;
    while (used.has(id)) id = `${base}-${i++}`;
    used.add(id);
    return id;
  }

  function assignHeadingIds(root) {
    const used = new Set();
    return $$('h1, h2, h3, h4, h5, h6', root).map((heading) => {
      const text = heading.textContent.trim();
      heading.id = slugify(text, used);
      return { heading, text, level: Number(heading.tagName[1]) };
    });
  }

  function findAnchor(root, id) {
    return id ? root.querySelector(`#${CSS.escape(id)}`) : null;
  }

  function parseDocument(text) {
    const { body, meta } = splitFrontMatter(text);
    const { text: md, math } = preprocess(body);
    let parsed;
    try { parsed = restoreMath(window.marked.parse(md), math); }
    catch (err) { parsed = `<p>解析失败：${escapeHtml(err.message)}</p>`; }
    return { html: sanitize(parsed), meta };
  }

  /* ------------------------------------------------------------------ */
  /* 文档渲染                                                            */
  /* ------------------------------------------------------------------ */
  async function openDoc(path, opts = {}) {
    if (isComposing()) {
      if (state.composer.saving && !opts.force) return false;
      if (!saveComposerDraftNow() && composerIsDirty()) { toast('请先保存新文档再打开其他文件'); return false; }
    }
    const seq = ++state.loadSeq;
    const workspace = state.workspaceSeq;
    if ((state.dirty || state.savePromise) && !opts.force && !(await saveDoc({ silent: true }))) {
      if (!confirm('当前文件仍有未保存的修改。建议先下载草稿。确定要放弃并切换吗？')) return false;
    }
    if (seq !== state.loadSeq) return false;
    const previous = state.doc;
    rememberPosition();
    const previousText = previous?.text;
    state.loading = true;
    reportDirty();
    let doc;
    try {
      if (state.virtualFiles) {
        const file = state.virtualFiles.get(path);
        if (!file || !isDocument(path)) throw new Error('找不到文件');
        if (file.size > 16 * 1024 * 1024) throw new Error('文件超过 16 MB');
        doc = { path, name: file.name, dir: dirname(path), text: await file.text(),
          mtime: file.lastModified / 1000, size: file.size, virtual: true };
      } else {
        doc = await api(`/api/doc?path=${encodeURIComponent(path)}`);
      }
    } catch (err) {
      if (seq === state.loadSeq) { state.loading = false; reportDirty(); toast(`打开失败：${err.message}`, 4000); }
      return false;
    }
    if (seq !== state.loadSeq || workspace !== state.workspaceSeq) return false;
    let parsed;
    if (opts.checkAnchor && opts.anchor) {
      parsed = parseDocument(doc.text);
      const template = document.createElement('template');
      template.innerHTML = parsed.html;
      assignHeadingIds(template.content);
      if (!findAnchor(template.content, opts.anchor)) {
        state.loading = false;
        reportDirty();
        toast('目标文档中找不到该章节');
        return false;
      }
    }
    // A user can keep typing while the next file is being read.
    if (previous === state.doc && previous?.text !== previousText && !(await saveDoc({ silent: true }))) {
      state.loading = false; reportDirty(); return false;
    }
    if (seq !== state.loadSeq || workspace !== state.workspaceSeq) return false;
    clearTimeout(state.autoSaveTimer);
    setEditing(false, { silent: true, keepRendered: true });
    state.doc = { ...doc, virtual: !!doc.virtual, savedText: doc.text };
    state.dirty = false;
    state.loading = false;
    state.conflict = false;
    state.lastSaveError = '';
    reportDirty();
    if (opts.push !== false) {
      history.pushState(null, '', docHash(doc.path, opts.anchor ? encodeURIComponent(opts.anchor) : ''));
    }
    document.body.classList.remove('composing');
    renderDoc(parsed);
    $('#read-area').scrollTop = state.positions[doc.path] || 0;
    if (opts.anchor) scrollToAnchor(opts.anchor);
    setActiveInTree(doc.path);
    if (!doc.virtual) pushRecent(doc.path);
    if (window.innerWidth <= FILE_DRAWER_WIDTH) setFilesOpen(false);
    state.outlineDrawer = false;
    closeDisplay();
    updatePaneButtons();
    updateSpy();
    if (!doc.virtual && opts.discardDraft) {
      try { localStorage.removeItem(draftKey(doc.path)); } catch { /* 存储不可用 */ }
    }
    if (!ANDROID && !doc.virtual && !opts.discardDraft) {
      try {
        const draft = JSON.parse(localStorage.getItem(draftKey(doc.path)) || 'null');
        if (draft && typeof draft.text === 'string' && draft.text !== state.doc.text) {
          state.doc.text = draft.text;
          state.dirty = true;
          state.conflict = draft.revision !== state.doc.revision;
          state.lastSaveError = state.conflict ? '恢复了未保存的草稿，但原文件已变更。请下载草稿后再重新载入。' : '';
          setEditing(true);
          reportDirty();
          toast('已恢复未保存的草稿，请检查后保存', 4000);
        }
      } catch { /* 无可恢复草稿 */ }
    }
    return true;
  }

  async function setVirtualWorkspace(files, firstPath, label = '拖入的文件') {
    if (!confirmStaticWorkspaceReplacement()) return false;
    if (STATIC) { state.staticPending.clear(); state.positions = {}; }
    ++state.loadSeq;
    ++state.workspaceSeq;
    setEditing(false, { silent: true, keepRendered: true });
    if (!$('#find-bar').classList.contains('hidden')) closeDocFind();
    for (const url of state.blobUrls.values()) URL.revokeObjectURL(url);
    state.blobUrls.clear();
    state.virtualFiles = files;
    state.virtualLabel = label;
    try {
      await saveVirtualWorkspace(files, label);
    } catch (err) {
      console.warn('[mdread] 临时文件保存失败：', err);
      toast('浏览器无法保存临时文件，刷新后需重新选择', 4000);
    }
    clearTimeout(state.autoSaveTimer);
    state.doc = null;
    state.dirty = false;
    state.conflict = false;
    state.lastSaveError = '';
    reportDirty();
    state.index = { ready: true, files: Array.from(files.keys()).filter(isDocument).sort() };
    await showComposer({ push: false, focus: false });
    updateWorkspaceUI();
    $('#tree-filter').value = '';
    await loadRoot(true);
    await refreshIndex();
    const rootDir = $('#tree > li[data-dir="1"]');
    if (rootDir && $('#tree').children.length === 1) $('.node', rootDir).click();
    showFileBrowser();
    if (firstPath) await openDoc(firstPath, { force: true });
    else if (state.index.files.length === 1) await openDoc(state.index.files[0], { force: true });
    else if (files.size) toast(`已载入 ${state.index.files.length} 个文档`);
  }

  function renderDoc(parsed) {
    const doc = state.doc;
    if (!doc) return;
    const content = $('#content');
    if ($('#editor').value !== doc.text) $('#editor').value = doc.text;
    document.body.classList.remove('no-document');

    const { html: clean, meta } = parsed || parseDocument(doc.text);

    content.innerHTML = '';
    content.insertAdjacentHTML('beforeend', `<div class="doc-meta"></div>`);
    content.insertAdjacentHTML('beforeend', clean);

    if (doc.text.trim()) buildMeta(meta);
    else $('.doc-meta', content)?.remove();
    postProcess();
    updateCrumb();
    $('#read-area').scrollTop = 0;
    applySettings();
    if (!$('#find-bar').classList.contains('hidden')) updateDocFind();
  }

  function buildMeta(front) {
    const doc = state.doc;
    const box = $('.doc-meta', $('#content'));
    if (!box || !doc) return;
    const stats = readStatsParts(splitFrontMatter(doc.text).body);
    const items = [];
    const add = (icon, text, title = '') => {
      if (!text) return;
      items.push(`<span class="meta-item"${title ? ` title="${escapeHtml(title)}"` : ''}>${ICONS[icon] || ''}<span>${escapeHtml(text)}</span></span>`);
    };
    add('user', front?.author, '作者');
    if (front?.date) add('calendar', shortDay(front.date), '文档标注日期');
    add('clock', `约 ${stats.minutes} 分钟`, `${stats.words} 字`);
    if (doc.missing) add('note', '找不到原文件', '当前内容仍可阅读和下载');

    const tags = splitTags(front?.tags);
    const tagHtml = tags.length
      ? `<span class="meta-tags" aria-label="标签">${tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</span>`
      : '';
    box.innerHTML = `<span class="meta-group">${items.join('<span class="meta-sep" aria-hidden="true">·</span>')}</span>${tagHtml}`;
    const openingTitle = box.nextElementSibling;
    if (openingTitle?.tagName === 'H1') {
      openingTitle.classList.add('document-title');
      openingTitle.after(box);
    }
  }

  function readStatsParts(text) {
    const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    const words = (text.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9_'’\-]+/g) || []).length;
    return { words: cjk + words, minutes: Math.max(1, Math.round(cjk / 400 + words / 220)) };
  }

  function updateCrumb() {
    const doc = state.doc;
    const composing = isComposing();
    const crumb = $('#crumb');
    const nameEl = $('#crumb-name');
    const name = composing ? composerFilename().replace(/\.md$/i, '') : doc?.name || 'mdread';
    if (composing) doc.name = composerFilename();
    nameEl.textContent = name;
    nameEl.disabled = !composing || state.composer.saving;
    crumb.title = composing ? '点击修改文件名' : doc?.path || '';
    document.title = doc ? `${name} · mdread` : 'mdread';
    syncNativeTitle(doc ? name : '');
  }

  function beginRename() {
    if (!isComposing() || state.composer.saving) return;
    const field = $('#crumb-rename');
    field.value = $('#crumb-name').textContent;
    $('#crumb-name').classList.add('hidden');
    field.classList.remove('hidden');
    focusControl(field);
    field.select();
  }

  function finishRename(cancel = false) {
    const field = $('#crumb-rename');
    if (field.classList.contains('hidden')) return;
    field.classList.add('hidden');
    $('#crumb-name').classList.remove('hidden');
    if (!cancel && isComposing()) {
      state.composer.title = field.value.trim() ? sanitizeDocName(field.value) : '';
      markComposerChanged();
    }
  }

  function workspaceKey() { return `${state.cfg?.root || ''}\u0000${state.cfg?.singleFile || ''}`; }

  function updateWorkspaceUI() {
    const imported = !!state.virtualFiles;
    const hasFiles = allFiles().length > 0;
    const emptyWorkspace = !imported && !!state.cfg?.empty && !hasFiles;
    document.body.classList.toggle('empty-workspace', emptyWorkspace);
    $('#btn-return-workspace').classList.toggle('hidden', !imported);
    if (STATIC) $('#btn-return-workspace').textContent = '清空已打开文件';
  }

  /* ------------------------------------------------------------------ */
  /* DOM 后处理                                                          */
  /* ------------------------------------------------------------------ */
  function decorateAlerts(root) {
    $$('blockquote', root).forEach((bq) => {
      const first = bq.firstElementChild;
      if (!first || first.tagName !== 'P') return;
      const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.textContent || '');
      if (!m) return;
      const kind = m[1].toUpperCase();
      // 只改第一个文本节点，别用 textContent 整体覆盖（那会把链接/粗体/行内代码一起抹掉）
      const tn = first.firstChild;
      if (tn && tn.nodeType === Node.TEXT_NODE) {
        tn.nodeValue = tn.nodeValue.replace(m[0], '');
      } else {
        first.textContent = first.textContent.replace(m[0], '');
      }
      if (!first.textContent.trim() && first.childNodes.length === 0) first.remove();
      bq.classList.add('alert', `alert-${kind.toLowerCase()}`, 'plain');
      const title = document.createElement('div');
      title.className = 'alert-title';
      const iconKey = { NOTE: 'note', TIP: 'tip', IMPORTANT: 'important', WARNING: 'warning', CAUTION: 'caution' };
      const zh = { NOTE: '说明', TIP: '提示', IMPORTANT: '重要', WARNING: '警告', CAUTION: '注意' };
      title.innerHTML = `${ICONS[iconKey[kind]] || ''}<span>${zh[kind]}</span>`;
      bq.prepend(title);
    });
  }

  function postProcess() {
    const root = $('#content');

    // 1. 标题：加 id、锚点，并收集大纲
    const headings = assignHeadingIds(root);
    for (const { heading, text } of headings) {
      const a = document.createElement('a');
      a.className = 'anchor plain';
      a.href = `#${encodeURIComponent(heading.id)}`;
      a.textContent = '#';
      a.title = '此小节的链接';
      a.setAttribute('aria-label', `链接到小节：${text}`);
      heading.prepend(a);
    }

    // 2. GitHub 提示框
    decorateAlerts(root);

    // 3. 任务列表（勾选后自动保存 Markdown 源码）
    taskOffsets = state.doc ? taskLineOffsets(state.doc.text) : null;
    let taskIndex = 0;
    $$('li > input[type="checkbox"]', root).forEach((cb) => {
      const li = cb.parentElement;
      li.classList.add('plain');
      const ul = li.closest('ul');
      if (ul) ul.classList.add('tasks');
      cb.disabled = readOnlyDocument();
      const wrap = document.createElement('span');
      wrap.className = 'task-text';
      while (cb.nextSibling) wrap.appendChild(cb.nextSibling);
      li.appendChild(wrap);
      li.classList.toggle('done', cb.checked);
      const idx = taskIndex++;
      cb.addEventListener('change', () => {
        if (readOnlyDocument()) return;
        li.classList.toggle('done', cb.checked);
        // 定位数与实际渲染出的复选框数不一致时不写回源码，避免改错行
        const reliable = taskOffsets && taskOffsets.length === $$('li > input[type="checkbox"]', root).length;
        if (reliable && toggleTaskInSource(idx, cb.checked)) {
          markDocumentChanged();
        } else {
          toast('已在页面切换（为避免改错行，本次不写回源码）', 2600);
        }
      });
    });

    // 4. 代码块
    const mermaidBlocks = enhanceCode(root);

    // 5. 链接、图片和表格
    rewriteLinks(root);
    enhanceFigures(root);
    enhanceTables(root);

    // 6. 数学公式
    renderMath(root);
    if (window.renderMathInElement) {
      // 兜底：处理 raw HTML 块里残留的 $...$ 等写法
      try {
        window.renderMathInElement(root, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '\\[', right: '\\]', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\(', right: '\\)', display: false },
          ],
          ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
          ignoredClasses: ['md-math-inline-rendered', 'md-math-display-rendered', 'katex'],
          throwOnError: false,
        });
      } catch (err) { console.warn('katex', err); }
    }

    // 7. 图表
    state.mermaidRenderPromise = mermaidBlocks.length
      ? renderMermaid(mermaidBlocks).then(() => {
        if (!$('#find-bar').classList.contains('hidden') && $('#find-input').value.trim()) updateDocFind(true);
      })
      : Promise.resolve();

    buildOutline(headings.filter(({ heading, text }) => text && !heading.classList.contains('document-title')));
  }

  function enhanceTables(root) {
    for (const table of $$('table', root)) {
      let wrap = table.parentElement;
      if (!wrap.classList.contains('table-wrap')) {
        wrap = document.createElement('div');
        wrap.className = 'table-wrap';
        table.replaceWith(wrap);
        wrap.appendChild(table);
      }
      wrap.tabIndex = 0;
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', table.caption?.textContent.trim() || '数据表格');

      for (const row of table.rows) {
        for (const cell of row.cells) {
          const content = document.createElement('div');
          content.className = 'table-cell';
          // Approximate text width so short values stay compact and CJK prose
          // gets the same room as Latin text of a comparable visual length.
          const length = cell.textContent.trim().replace(/\s+/g, ' ').replace(/[^\x00-\x7F]/gu, 'xx').length;
          if (cell.querySelector('img, video')) content.classList.add('table-cell-media');
          else if (length > 30) content.classList.add('table-cell-wide');
          else if (length > 14) content.classList.add('table-cell-medium');
          else if (cell.tagName === 'TH') content.classList.add('table-cell-short-heading');
          else if (length >= 6) content.classList.add('table-cell-compact');
          while (cell.firstChild) content.appendChild(cell.firstChild);
          cell.appendChild(content);
        }
      }
    }
  }

  /* 找出源码里真正会被渲染成复选框的那些待办行，返回它们的行首偏移。

     不能简单地"第 n 个正则匹配"——围栏代码块和四空格缩进代码块里的
     `- [ ] xxx` 也会被正则命中，那样点第一个复选框会改到代码块那一行，
     保存后就把文件写坏了。这里按行扫描并维护一个列表层级栈来判定。 */
  function taskLineOffsets(text) {
    const codeRanges = scanBlocks(text)
      .filter((c) => c.type === 'code')
      .map((c) => [c.start, c.end]);
    const inCode = (pos) => codeRanges.some(([a, b]) => pos >= a && pos < b);

    const out = [];
    const stack = [];           // 尚未闭合的列表项内容缩进
    let offset = 0;
    for (const line of text.split('\n')) {
      const lineStart = offset;
      offset += line.length + 1;

      if (!line.trim()) continue;      // 空行不会关闭列表（loose list）

      // 去掉 "> " 之类的容器前缀（引用块里也能有待办项）
      const prefix = /^[ \t]*(?:>[ \t]*)*/.exec(line)[0];
      const rest = line.slice(prefix.length);
      const afterQuote = prefix.includes('>')
        ? /[ \t]*$/.exec(prefix)[0].replace(/\t/g, '    ').length   // 引用内的缩进从 0 重新开始
        : prefix.replace(/\t/g, '    ').length;
      const indent = afterQuote;

      // 先按缩进回退列表层级——这一步对所有非空行都要做，
      // 否则"围栏代码块那一行"不会把已被关闭的列表弹出栈，
      // 后面同在 4 空格缩进的缩进代码块就会被误判成待办项。
      while (stack.length && stack[stack.length - 1] > indent) stack.pop();

      if (inCode(lineStart)) continue;

      const m = /^((?:[-*+]|\d+[.)]))(\s+)(\[[ xX]\])(\s|$)/.exec(rest);
      if (!m) continue;
      // 缩进代码块判定：顶层 ≥4 空格，或比所在列表项的内容列再多 ≥4 空格
      if (indent >= 4 && stack.length === 0) continue;
      if (stack.length && indent >= stack[stack.length - 1] + 4) continue;

      out.push(lineStart + prefix.length);
      stack.push(indent + m[1].length + m[2].length);
    }
    return out;
  }

  // 把页面上的勾选写回 Markdown 源码（按源码偏移精确定位）
  let taskOffsets = null;
  function toggleTaskInSource(index, checked) {
    if (!state.doc || readOnlyDocument()) return false;
    if (!taskOffsets) return false;
    const at = taskOffsets[index];
    if (at === undefined) return false;
    const text = state.doc.text;
    const m = /^((?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(text.slice(at, at + 24));
    if (!m) return false;
    state.doc.text = text.slice(0, at) + m[1] + (checked ? 'x' : ' ') + m[3] + text.slice(at + m[1].length + 1 + m[3].length);
    $('#editor').value = state.doc.text;
    return true;
  }

  function enhanceCode(root) {
    const mermaidBlocks = [];
    $$('pre > code', root).forEach((code) => {
      const pre = code.parentElement;
      const lang = (Array.from(code.classList).find((c) => c.startsWith('language-')) || '').slice(9).toLowerCase();

      if (lang === 'mermaid' || lang === 'mmd') {
        const div = document.createElement('div');
        div.className = 'mermaid-block';
        div.dataset.code = code.textContent;
        pre.replaceWith(div);
        mermaidBlocks.push(div);
        return;
      }

      const raw = code.textContent.replace(/\n$/, '');
      let inner = escapeHtml(raw);
      if (window.hljs && raw.length < 40000) {
        try {
          if (lang && window.hljs.getLanguage(lang)) {
            inner = window.hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
          } else if (lang) {
            inner = escapeHtml(raw);
          } else {
            inner = window.hljs.highlightAuto(raw).value;
          }
        } catch { /* 保留转义文本 */ }
      }
      code.innerHTML = inner;
      code.classList.add('hljs');
      if (lang) code.classList.add(`language-${lang}`);

      const box = document.createElement('div');
      box.className = 'code-block';
      if (state.settings.lineNumbers) box.classList.add('with-lines');
      const head = document.createElement('div');
      head.className = 'code-head';
      head.innerHTML = `<span class="code-lang">${escapeHtml(lang || 'text')}</span>`;
      const btn = document.createElement('button');
      btn.className = 'code-copy';
      btn.type = 'button';
      btn.textContent = '复制';
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(raw);
          btn.textContent = '已复制 ✓';
        } catch {
          btn.textContent = '复制失败';
        }
        setTimeout(() => { btn.textContent = '复制'; }, 1400);
      });
      head.appendChild(btn);
      pre.replaceWith(box);
      box.appendChild(head);
      box.appendChild(pre);

      if (state.settings.lineNumbers) reflowLines(code);
    });
    return mermaidBlocks;
  }

  // 把高亮后的代码按行包裹，便于显示行号（保留跨行的 span 样式）
  function reflowLines(codeEl) {
    const lines = [];
    let current = document.createElement('span');
    current.className = 'cl';
    let targets = [current];
    const open = [];

    const pushLine = () => {
      lines.push(current);
      current = document.createElement('span');
      current.className = 'cl';
      targets = [current];
      open.forEach((src) => {
        const clone = src.cloneNode(false);
        targets[targets.length - 1].appendChild(clone);
        targets.push(clone);
      });
    };

    const handle = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const parts = node.nodeValue.split('\n');
        parts.forEach((part, i) => {
          if (i) pushLine();
          if (part) targets[targets.length - 1].appendChild(document.createTextNode(part));
        });
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const clone = node.cloneNode(false);
        targets[targets.length - 1].appendChild(clone);
        open.push(node);
        targets.push(clone);
        Array.from(node.childNodes).forEach(handle);
        targets.pop();
        open.pop();
      }
    };
    Array.from(codeEl.childNodes).forEach(handle);
    lines.push(current);
    if (lines.length > 1 && !lines[lines.length - 1].childNodes.length) lines.pop();

    codeEl.textContent = '';
    lines.forEach((l) => codeEl.appendChild(l));
  }

  function externalHref(raw) {
    if (!/^(https?:\/\/|\/\/|mailto:|tel:)/i.test(raw)) return '';
    try {
      const url = new URL(raw, location.href);
      if ((url.protocol === 'mailto:' || url.protocol === 'tel:') && !url.pathname) return '';
      return url.href;
    } catch {
      return '';
    }
  }

  function localLinkPath(raw, doc) {
    const clean = safeDecode(raw.split('?')[0]);
    if (clean.endsWith('/')) return '';
    const workspaceRoot = !doc.virtual && state.cfg?.root?.replace(/\/+$/, '');
    if (workspaceRoot && clean.startsWith(workspaceRoot + '/')) {
      return joinPath('', clean.slice(workspaceRoot.length + 1));
    }
    return joinPath(doc.dir || '', clean);
  }

  function enableAnchor(link, root, anchor, path) {
    if (!findAnchor(root, anchor)) {
      link.setAttribute('title', '找不到该章节');
      return;
    }
    const encoded = encodeURIComponent(anchor);
    link.setAttribute('href', '#' + encoded);
    link.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      scrollToAnchor(anchor);
      history.replaceState(null, '', docHash(path, encoded));
    });
  }

  function enableLocalLink({ link, path, anchor }, kind, file) {
    const fragment = anchor ? encodeURIComponent(anchor) : '';
    if (kind === 'document') {
      link.setAttribute('href', docHash(path, fragment));
      link.addEventListener('click', (event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        void openDoc(path, { anchor, checkAnchor: true });
      });
    } else if (kind === 'asset') {
      if (STATIC && file) {
        // Never navigate to an untrusted local blob (e.g. a spoofed HTML/PDF MIME).
        link.setAttribute('href', virtualUrl(path, new Blob([file], { type: 'application/octet-stream' }), 'download:'));
        link.setAttribute('download', file.name);
        link.setAttribute('title', '下载本地文件');
      } else {
        const url = file ? virtualUrl(path, file) : '/api/asset?path=' + encodeURIComponent(path);
        setExternalLink(link, fragment ? url + '#' + fragment : url);
      }
    } else {
      link.setAttribute('title', '本地文件找不到或无法预览');
    }
  }

  async function checkLocalLinks(pending) {
    const paths = Array.from(pending.keys());
    // Batch filesystem checks without downloading the targets.
    for (let i = 0; i < paths.length; i += 16) {
      const batch = paths.slice(i, i + 16);
      if (!batch.some((path) => pending.get(path).some(({ link }) => link.isConnected))) return;
      const query = new URLSearchParams(batch.map((path) => ['path', path]));
      let targets;
      try { targets = await api('/api/link-targets?' + query); }
      catch { targets = {}; }
      for (const path of batch) {
        for (const entry of pending.get(path)) {
          if (entry.link.isConnected) enableLocalLink(entry, targets[path]);
        }
      }
    }
  }

  function setExternalLink(link, href) {
    link.setAttribute('href', href);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }

  function rewriteLinks(root) {
    const doc = state.doc;
    const pending = new Map();
    $$('a[href]', root).forEach((link) => {
      const raw = link.getAttribute('href').trim();
      link.removeAttribute('href');
      link.removeAttribute('target');
      const external = externalHref(raw);
      if (external) {
        setExternalLink(link, external);
        return;
      }
      if (!raw || raw === '#' || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return;
      const hash = raw.indexOf('#');
      const anchor = hash >= 0 ? safeDecode(raw.slice(hash + 1)) : '';
      if (raw.startsWith('#')) {
        enableAnchor(link, root, anchor, doc.path);
        return;
      }
      const path = localLinkPath(hash >= 0 ? raw.slice(0, hash) : raw, doc);
      if (!path) return;
      if (path === doc.path && anchor) {
        enableAnchor(link, root, anchor, doc.path);
        return;
      }
      const entry = { link, path, anchor };
      if (doc.virtual) {
        const file = state.virtualFiles?.get(path);
        const kind = file && (isDocument(path) ? 'document' :
          /\.(png|jpe?g|gif|webp|avif|bmp|ico|tiff?|mp[34]|webm|mov|ogv|wav|ogg|m4a|flac|pdf|csv|json|log|ya?ml|diff|patch)$/i.test(path) ? 'asset' : null);
        enableLocalLink(entry, kind, file);
      } else {
        if (!pending.has(path)) pending.set(path, []);
        pending.get(path).push(entry);
      }
    });
    void checkLocalLinks(pending);

    $$('img', root).forEach((img) => {
      const src = (STATIC ? img.getAttribute('data-mdread-src') : img.getAttribute('src')) || '';
      if (STATIC) {
        img.removeAttribute('data-mdread-src');
        // Data raster images are self-contained; remote images and other schemes stay unloaded.
        if (/^data:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon);base64,/i.test(src)) {
          img.src = src; bindLightbox(img); return;
        }
        if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) {
          img.alt = img.alt || '网页版不会加载远程图片'; return;
        }
      }
      if (!src || /^(https?:|data:|\/\/)/i.test(src)) { bindLightbox(img); return; }
      const path = localLinkPath(src.split('#')[0], doc);
      const file = doc.virtual && state.virtualFiles?.get(path);
      if (!path || (doc.virtual && !file) || (STATIC && !/\.(png|jpe?g|gif|webp|avif|bmp|ico|tiff?|svg)$/i.test(path))) {
        img.alt = img.alt || '找不到图片';
        img.removeAttribute('src');
        return;
      }
      img.src = file ? virtualUrl(path, file) : '/api/asset?path=' + encodeURIComponent(path);
      img.loading = 'lazy';
      bindLightbox(img);
    });
  }

  function enhanceFigures(root) {
    $$('p', root).forEach((p) => {
      if (p.children.length !== 1 || p.firstElementChild.tagName !== 'IMG') return;
      if (Array.from(p.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim())) return;
      const img = p.firstElementChild;
      const caption = (img.getAttribute('alt') || '').trim();
      if (!caption) return;
      const figure = document.createElement('figure');
      const text = document.createElement('figcaption');
      text.textContent = caption;
      p.replaceWith(figure);
      figure.append(img, text);
    });
  }

  function virtualUrl(path, file, kind = '') {
    const key = kind + path;
    if (!state.blobUrls.has(key)) state.blobUrls.set(key, URL.createObjectURL(file));
    return state.blobUrls.get(key);
  }

  // 用 KaTeX 渲染占位符里的 LaTeX（原文未经 Markdown 转义，因此 \\ \, _ 都完好）
  function renderMath(root) {
    if (!window.katex) return;
    $$('.md-math-inline, .md-math-display', root).forEach((el) => {
      const display = el.classList.contains('md-math-display');
      const tex = el.textContent.trim();
      const parent = el.parentElement;
      const aloneInP = display && parent && parent.tagName === 'P' && parent.childNodes.length === 1;
      const holder = document.createElement(display ? 'div' : 'span');
      holder.className = display ? 'md-math-display-rendered' : 'md-math-inline-rendered';
      try {
        window.katex.render(tex, holder, { displayMode: display, throwOnError: false, output: 'htmlAndMathml' });
      } catch (err) {
        holder.classList.add('math-error');
        holder.textContent = tex;
      }
      if (aloneInP) parent.replaceWith(holder);
      else el.replaceWith(holder);
    });
  }

  function openImagePreview(src, alt, trigger) {
    const img = $('#lightbox-img');
    img.src = src;
    img.alt = alt;
    const overlay = $('#lightbox');
    showOverlay(overlay);
    if (trigger) overlay._returnFocus = trigger;
  }
  window.mdreadOpenImagePreview = openImagePreview;

  function bindLightbox(img) {
    img.addEventListener('click', (e) => {
      if (!img.naturalWidth) return;
      e.preventDefault();
      e.stopPropagation();     // 避免 [![](img)](other.md) 同时触发外层链接跳转
      openImagePreview(img.src, img.alt, img.closest('a'));
    });
  }

  /* ------------------------------------------------------------------ */
  /* mermaid（懒加载）                                                    */
  /* ------------------------------------------------------------------ */
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`加载失败 ${src}`));
      document.head.appendChild(s);
    });
  }

  async function ensureMermaid(forceTheme = false) {
    if (state.mermaidFailed) return null;
    if (!state.mermaid) {
      if (!state.mermaidLoading) state.mermaidLoading = (async () => {
        if (!window.mermaid) await loadScript(viewAsset('vendor/mermaid.min.js'));
        if (!window.mermaid) throw new Error('mermaid 脚本已下载但未注册全局对象');
        window.mermaid.initialize(mermaidOptions());
        state.mermaid = window.mermaid;
      })();
      const pending = state.mermaidLoading;
      try {
        await pending;
      } catch (err) {
        state.mermaidFailed = err.message || String(err);
        console.error('[mdread] mermaid 初始化失败：', err);
        toast(`流程图组件加载失败：${state.mermaidFailed}`, 4000);
      } finally {
        if (state.mermaidLoading === pending) state.mermaidLoading = null;
      }
    }
    if (state.mermaid && forceTheme) {
      state.mermaid.mermaidAPI.globalReset();
      state.mermaid.initialize(mermaidOptions());
    }
    return state.mermaid;
  }

  /* mermaid 生成的 SVG 里含 style 属性与内嵌 <style>，DOMPurify 不会清理其中的 CSS，
     因此这里再挡一层：只保留内部引用（url(#id)）与 data: 资源，去掉外链，
     免得一篇恶意文档借 CSS 把你读文档的行为当信标发出去。 */
  function neutralizeExternalCss(svg) {
    return svg
      .replace(/url\(\s*(['"]?)(?!#|data:)[^)]*\)/gi, 'none')   // 外链背景图等
      .replace(/@import[^;]*;?/gi, '');                          // 外部样式表
  }

  function mermaidOptions() {
    const style = getComputedStyle(html);
    const color = name => style.getPropertyValue(name).trim();
    const background = color('--surface');
    const fill = color('--accent-soft');
    const border = color('--quote-bar');
    const text = color('--accent');
    const line = color('--muted');
    return {
      startOnLoad: false,
      // SVG 原生文字可以安全地通过 SVG 消毒，并且不会丢失中文标签。
      // 不能用 'loose'：Mermaid 在那一档不消毒，而结果会被插入 DOM。
      securityLevel: 'antiscript',
      theme: 'base',
      layout: 'elk',
      htmlLabels: false,
      flowchart: {
        htmlLabels: false,
        useMaxWidth: true,
        nodeSpacing: 28,
        rankSpacing: 28,
        padding: 12,
        curve: 'step',
      },
      themeVariables: {
        darkMode: html.dataset.scheme === 'dark',
        background,
        primaryColor: fill,
        primaryTextColor: text,
        primaryBorderColor: border,
        secondaryColor: fill,
        secondaryTextColor: text,
        secondaryBorderColor: border,
        tertiaryColor: fill,
        tertiaryTextColor: text,
        tertiaryBorderColor: border,
        mainBkg: fill,
        nodeBorder: border,
        textColor: text,
        lineColor: line,
        edgeLabelBackground: background,
        fontFamily: 'PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif',
        fontSize: '12px',
      },
    };
  }

  function prepareMermaidSvg(markup) {
    if (!window.DOMPurify) throw new Error('DOMPurify 未加载，出于安全考虑不渲染图表');
    const clean = window.DOMPurify.sanitize(markup, {
      USE_PROFILES: { svg: true, svgFilters: true, html: true },
      ADD_ATTR: ['dominant-baseline', 'marker-end', 'marker-start', 'transform-origin'],
    });
    const holder = document.createElement('div');
    holder.innerHTML = neutralizeExternalCss(clean);
    const svg = holder.querySelector('svg');
    if (!svg) throw new Error('流程图没有生成 SVG');
    // ELK 已算好每个节点的接线端口与整条路径。只把圆角弯折的 Q
    // 换成经过同一控制点的直角，保留所有端点与箭头朝向。
    const num = '(-?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?)';
    const roundCorner = new RegExp(`Q\\s*${num}[\\s,]+${num}[\\s,]+${num}[\\s,]+${num}`, 'gi');
    svg.querySelectorAll('path.flowchart-link').forEach((path) => {
      const d = path.getAttribute('d') || '';
      path.setAttribute('d', d.replace(roundCorner, (_all, cx, cy, x, y) => `L${cx},${cy}L${x},${y}`));
    });
    // Keep the source direction and its full viewBox; CSS scales the diagram
    // uniformly to the available reading width without moving arrow endpoints.
    svg.style.width = '100%';
    return svg;
  }

  async function renderMermaid(blocks, forceTheme = false) {
    const epoch = ++state.mmdRenderEpoch;
    const mm = await ensureMermaid(forceTheme);
    for (const block of blocks) {
      if (epoch !== state.mmdRenderEpoch) return;
      const code = (block.dataset.code || '').trim();
      block.innerHTML = '';
      if (mm) {
        try {
          const { svg: markup } = await mm.render(`mdread-mmd-${state.mmdSeq++}`, code);
          if (epoch !== state.mmdRenderEpoch) return;
          const svg = prepareMermaidSvg(markup);
          const shown = document.createElement('div');
          shown.className = 'mermaid-screen';
          shown.appendChild(svg);
          block.appendChild(shown);
          const expand = document.createElement('button');
          expand.type = 'button';
          expand.className = 'mermaid-expand';
          expand.title = '放大查看流程图';
          expand.setAttribute('aria-label', '放大查看流程图');
          expand.textContent = '⤢';
          expand.addEventListener('click', () => openDiagram(svg, expand));
          block.appendChild(expand);
          continue;
        } catch (err) {
          console.error('[mdread] mermaid 渲染失败：', err);
          const pre = document.createElement('div');
          pre.className = 'mermaid-fallback';
          pre.textContent = `图表渲染失败：${err.message || err}\n\n${code}`;
          block.appendChild(pre);
          continue;
        }
      }
      const pre = document.createElement('div');
      pre.className = 'mermaid-fallback';
      pre.textContent = `${state.mermaidFailed ? `图表组件不可用（${state.mermaidFailed}）\n\n` : ''}${code}`;
      block.appendChild(pre);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 大纲                                                                */
  /* ------------------------------------------------------------------ */
  function buildOutline(outline) {
    const firstLevel = outline.reduce((min, heading) => Math.min(min, heading.level), 6);
    $('#outline').innerHTML = outline.map(({ heading, text, level }) => {
      const id = heading.id;
      const depth = Math.min(level - firstLevel, 4);
      return `<li class="depth-${depth}"><a href="#${escapeHtml(id)}" data-anchor="${escapeHtml(id)}">${escapeHtml(text)}</a></li>`;
    }).join('');
    state.outline = $$('#outline a').map((link, index) => ({ link, heading: outline[index].heading }));
    updatePaneButtons();
    updateSpy();
  }

  let spyTicking = false;
  function updateSpy() {
    if (spyTicking) return;
    spyTicking = true;
    requestAnimationFrame(() => {
      spyTicking = false;
      const area = $('#read-area');
      const toTop = $('#btn-to-top');
      if (toTop) toTop.classList.toggle('hidden', !state.doc || state.editing || area.scrollTop < 620);
      rememberPosition();
      if (state.editing || !state.outline.length) return;
      const top = area.getBoundingClientRect().top + 84;
      const max = area.scrollHeight - area.clientHeight;
      const atEnd = max > 1 && area.scrollTop >= max - 1;
      let current = null;
      for (const { link, heading } of state.outline) {
        if (heading.closest('details:not([open])')) continue;
        if (atEnd || heading.getBoundingClientRect().top <= top) current = link;
        else break;
      }
      const previous = $('#outline [aria-current]');
      if (previous !== current) {
        previous?.removeAttribute('aria-current');
        current?.setAttribute('aria-current', 'location');
      }
      const list = $('#outline');
      if (current && list.clientHeight && !list.contains(document.activeElement)) {
        const r = current.getBoundingClientRect();
        const viewport = list.getBoundingClientRect();
        if (r.top < viewport.top || r.bottom > viewport.bottom) {
          list.scrollTop += r.top - viewport.top - (viewport.height - r.height) / 2;
        }
      }
    });
  }

  function rememberPosition() {
    if (!state.doc || state.editing || isComposing()) return;
    state.positions[state.doc.path] = $('#read-area').scrollTop;
    if (STATIC) return;
    clearTimeout(rememberPosition.timer);
    rememberPosition.timer = setTimeout(() => {
      try {
        const entries = Object.entries(state.positions).slice(-80);
        localStorage.setItem(`mdread:positions:${workspaceKey()}`, JSON.stringify(Object.fromEntries(entries)));
      } catch { /* 存储不可用不阻断阅读 */ }
    }, 300);
  }

  function clearDocFind() {
    $$('#content mark.doc-find-hit').forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
    $$('#content svg .doc-find-hit').forEach((node) => node.classList.remove('doc-find-hit', 'active'));
    state.findHits = [];
    state.findIndex = -1;
  }

  function activateDocFind(index, scroll = true) {
    state.findHits.forEach((hit) => hit.classList.remove('active'));
    if (!state.findHits.length) {
      $('#find-count').textContent = '0/0';
      return;
    }
    state.findIndex = (index + state.findHits.length) % state.findHits.length;
    const hit = state.findHits[state.findIndex];
    hit.classList.add('active');
    $('#find-count').textContent = (state.findIndex + 1) + '/' + state.findHits.length;
    if (scroll) hit.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  function updateDocFind(keepIndex = false) {
    const oldIndex = state.findIndex;
    clearDocFind();
    const query = $('#find-input').value.trim();
    if (!query || !state.doc) {
      $('#find-count').textContent = '0/0';
      return;
    }
    const needle = query.toLocaleLowerCase();
    const root = $('#content');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || !node.textContent.trim() ||
            parent.closest('svg, .mermaid-block, .anchor, .doc-meta, button, script, style')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const text = node.textContent;
      const lower = text.toLocaleLowerCase();
      let start = 0;
      let pos = lower.indexOf(needle, start);
      if (pos < 0) continue;
      const pieces = document.createDocumentFragment();
      while (pos >= 0 && state.findHits.length < 2000) {
        pieces.append(document.createTextNode(text.slice(start, pos)));
        const mark = document.createElement('mark');
        mark.className = 'doc-find-hit';
        mark.textContent = text.slice(pos, pos + query.length);
        pieces.append(mark);
        state.findHits.push(mark);
        start = pos + query.length;
        pos = lower.indexOf(needle, start);
      }
      pieces.append(document.createTextNode(text.slice(start)));
      node.replaceWith(pieces);
      if (state.findHits.length >= 2000) break;
    }
    // Mermaid labels remain SVG; highlight matching labels without rewriting the SVG tree.
    $$('#content .mermaid-block svg tspan').forEach((label) => {
      if (state.findHits.length < 2000 && label.textContent.toLocaleLowerCase().includes(needle)) {
        label.classList.add('doc-find-hit');
        state.findHits.push(label);
      }
    });
    activateDocFind(keepIndex ? Math.max(0, oldIndex) : 0, !keepIndex);
  }

  function openDocFind() {
    if (state.doc) closeNavigationDrawer();
    if (!state.doc) { toast('请先打开一个文档'); return; }
    closeDisplay();
    if (state.editing && !setEditing(false)) return;
    const selected = window.getSelection()?.toString().trim();
    if (selected && selected.length <= 80) $('#find-input').value = selected;
    $('#find-bar').classList.remove('hidden');
    updateDocFind();
    $('#find-input').focus();
    $('#find-input').select();
  }

  function closeDocFind() {
    $('#find-bar').classList.add('hidden');
    clearDocFind();
    focusControl($('#btn-find'));
  }

  function stepDocFind(delta) {
    if ($('#find-bar').classList.contains('hidden')) openDocFind();
    if (state.findHits.length) activateDocFind(state.findIndex + delta);
  }
  window.mdreadOpenFind = openDocFind;
  window.mdreadStepFind = stepDocFind;

  /* ------------------------------------------------------------------ */
  /* 最近打开                                                            */
  /* ------------------------------------------------------------------ */
  function pushRecent(path) {
    if (STATIC) return;
    state.recent = [path, ...state.recent.filter((p) => p !== path)].slice(0, 10);
    try { localStorage.setItem(`${LSK.recent}:${workspaceKey()}`, JSON.stringify(state.recent)); } catch { /* 存储被禁用 */ }
  }

  /* ------------------------------------------------------------------ */
  /* 新建文档                                                            */
  /* ------------------------------------------------------------------ */
  function isComposing() { return !!state.doc?.unsaved; }

  function composerHasContent() {
    return !!(state.composer.title.trim() || state.composer.text.trim());
  }

  function composerIsDirty() {
    return isComposing() && composerHasContent() && !state.composer.saved;
  }

  function saveComposerDraftNow() {
    if (STATIC) return true; // composer remains available in this tab only.
    try {
      if (!composerHasContent() || state.composer.saved) {
        localStorage.removeItem(COMPOSER_DRAFT_KEY);
        return true;
      }
      localStorage.setItem(COMPOSER_DRAFT_KEY, JSON.stringify({
        version: 2,
        title: state.composer.title,
        text: state.composer.text,
        savedAt: Date.now(),
      }));
      return true;
    } catch { return false; }
  }

  function restoreComposerDraft() {
    if (STATIC) return false;
    try {
      const saved = JSON.parse(localStorage.getItem(COMPOSER_DRAFT_KEY) || 'null');
      if (!saved || typeof saved.text !== 'string') return false;
      let text = saved.text;
      const title = typeof saved.title === 'string' ? saved.title : '';
      // 1.7.2 stored the H1 outside the body. Restore that legacy draft's
      // previous save representation once; v2 drafts always store raw Markdown.
      if (saved.version !== 2 && title.trim()) {
        text = `# ${title.trim()}${text ? '\n\n' + text : '\n'}`;
      }
      if (!title.trim() && !text.trim()) return false;
      state.composer.title = title;
      state.composer.text = text;
      state.composer.restored = true;
      return true;
    } catch {
      return false;
    }
  }

  function clearComposerDraft() {
    if (STATIC) return;
    try { localStorage.removeItem(COMPOSER_DRAFT_KEY); } catch { /* 存储不可用 */ }
  }

  function syncComposerFields() {
    if (isComposing() && $('#editor').value !== state.composer.text) $('#editor').value = state.composer.text;
  }

  function canCreateDocuments() {
    const cfg = state.cfg;
    if (ANDROID || !cfg || cfg.empty || cfg.singleFile || state.virtualFiles) return false;
    // Older servers only have /api/save. Assume a folder workspace is writable,
    // and let createComposerInWorkspace fall back to its versioned save call.
    return typeof cfg.canCreate === 'boolean' ? cfg.canCreate : !!cfg.root;
  }

  function updateComposerUI() {
    const saving = isComposing() && state.composer.saving;
    $('#btn-save').disabled = !state.doc || readOnlyDocument() || saving || (isComposing() && !composerHasContent());
    if (STATIC) {
      $('#btn-save').title = isComposing() ? '下载 Markdown (⌘S)' : '下载副本 (⌘S)';
      $('#btn-save').setAttribute('aria-label', isComposing() ? '下载 Markdown' : '下载副本');
      const marker = $('#web-status');
      if (marker) marker.textContent = state.staticPending.size ? `${state.staticPending.size} 份修改待下载` : '仅当前标签页 · 本地处理';
    }
    $('#btn-editor-download').classList.toggle('hidden', !state.doc || !state.editing || !!state.doc.virtual || isComposing());
    $('#editor').readOnly = saving || readOnlyDocument();
    $('#btn-new').disabled = saving;
    $('#btn-new-side').disabled = saving;
    $('#btn-open').disabled = saving;
    $('#btn-open-side').disabled = saving;
    $('#btn-edit').disabled = !state.doc || readOnlyDocument() || saving;
    $('#crumb-name').disabled = !isComposing() || saving;
  }

  function sanitizeDocName(raw) {
    let name = String(raw || '')
      .replace(/\.(md|markdown|mdown|mkd|mkdn|mdx|txt|text|rst|org)$/i, '')
      .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    name = name.replace(/^[.\s]+|[.\s]+$/g, '');
    if ([...name].length > 80) name = [...name].slice(0, 80).join('').trim();
    return name || '未命名文档';
  }

  function headingFromMarkdown(text) {
    const body = splitFrontMatter(String(text || '').replace(/\r\n?/g, '\n')).body;
    // The same Markdown parser as the reader distinguishes headings from
    // fenced and indented code, quotes and front matter.
    if (window.marked?.lexer) {
      const token = window.marked.lexer(body).find(t => t.type === 'heading' && t.depth === 1);
      if (!token) return '';
      return String(token.text || '').replace(/!?(?:\[([^\]]*)\]\([^)]*\))/g, '$1')
        .replace(/[*_`~]/g, '').trim();
    }
    let fence = null;
    for (const line of body.split('\n')) {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
        continue;
      }
      if (!fence) {
        const m = /^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?\s*$/.exec(line);
        if (m) return m[1].replace(/[*_`~]/g, '').trim();
      }
    }
    return '';
  }

  function composerFilename() {
    const source = state.composer.title.trim() || headingFromMarkdown(state.composer.text) || '未命名文档';
    return `${sanitizeDocName(source)}.md`;
  }

  function composerMarkdown() { return state.composer.text; }

  function markComposerChanged() {
    state.composer.saved = false;
    state.composer.error = '';
    if (isComposing()) {
      state.doc.text = state.composer.text;
      updateCrumb();
    }
    updateComposerUI();
    // Persist immediately, including the very last keystroke before close.
    const backedUp = saveComposerDraftNow();
    if (!backedUp && !markComposerChanged.warned) {
      markComposerChanged.warned = true; toast('无法备份草稿，请先保存文件再关闭', 4000);
    }
    editorSaveStatus(STATIC ? '草稿仅在当前标签页，请下载保存' : backedUp ? '新文档尚未保存到文件' : '草稿备份失败，请先保存文件');
    reportDirty();
  }

  async function showComposer({ push = true, focus = true } = {}) {
    if (state.savePromise) await state.savePromise;
    if (isComposing()) {
      state.doc.virtual = STATIC || !!state.virtualFiles;
      if (focus && !state.editing) setEditing(true);
      if (focus) focusControl($('#editor'));
      return true;
    }
    rememberPosition();
    ++state.loadSeq;
    clearTimeout(state.autoSaveTimer);
    setEditing(false, { silent: true, keepRendered: true });
    if (!$('#find-bar').classList.contains('hidden')) closeDocFind();
    state.doc = { unsaved: true, path: '', dir: '', name: composerFilename(), text: state.composer.text,
      savedText: '', virtual: STATIC || !!state.virtualFiles };
    state.loading = false;
    state.dirty = false;
    state.lastSaveError = '';
    state.conflict = false;
    state.outlineDrawer = false;
    $$('#tree .node.active, #tree-results .node.active').forEach(el => el.classList.remove('active'));
    document.body.classList.add('composing');
    renderDoc();
    setEditing(true, { focus: ANDROID ? focus : true });
    syncComposerFields();
    updateComposerUI();
    updateCrumb();
    updatePaneButtons();
    reportDirty();
    if (push) history.pushState(null, '', location.pathname);
    if (focus) focusControl($('#editor'));
    return true;
  }

  async function newDocument() {
    if (isComposing()) {
      if (state.composer.saving) return false;
      if (ANDROID) closeNavigationDrawer();
      if (composerIsDirty()) {
        toast('请先保存当前新文档，再新建另一份文档');
        return false;
      }
      if (state.composer.saved) {
        state.composer = { title: '', text: '', saving: false, saved: false, restored: false, error: '' };
        state.doc.text = ''; state.doc.name = '未命名文档.md';
        state.doc.editorSelection = [0, 0, 0];
        renderDoc();
        updateComposerUI();
      }
      if (!state.editing) setEditing(true);
      focusControl($('#editor'));
      return true;
    }
    if ((state.dirty || state.savePromise) && !(await saveDoc({ silent: true }))) return false;
    return showComposer({ focus: true });
  }

  function toggleReadingMode() {
    if (!state.doc || state.composer.saving) return false;
    return setEditing(!state.editing);
  }

  let lastToggleAt = 0;
  function requestToggleReadingMode() {
    const now = Date.now();
    if (now - lastToggleAt < 220) return false;
    lastToggleAt = now;
    return toggleReadingMode();
  }

  function composerNumberedName(base, attempt) {
    const stem = base.replace(/\.md$/i, '');
    return attempt <= 1 ? `${stem}.md` : `${stem} ${attempt}.md`;
  }

  async function createComposerInWorkspace(base, text) {
    let saved = null;
    let lastError = null;
    const wasEditing = state.editing;
    const selection = wasEditing ? [$('#editor').selectionStart, $('#editor').selectionEnd, $('#editor').scrollTop] : state.doc?.editorSelection;
    // 1.7.0 added /api/create. An old server serializes an unknown POST route
    // without draining the body, which poisons the keep-alive connection, so
    // pick the endpoint up front instead of probing it.
    const modernCreate = typeof state.cfg?.canCreate === 'boolean';
    for (let attempt = 1; attempt <= 30 && !saved; attempt++) {
      try {
        const path = composerNumberedName(base, attempt);
        if (modernCreate) {
          saved = await api('/api/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Mdread': '1' },
            body: JSON.stringify({ path, text }),
          });
        } else {
          // Cached 1.7 pages may talk to a 1.6 server; its versioned save can
          // create a missing file when the base revision is "missing".
          const result = await api('/api/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Mdread': '1' },
            body: JSON.stringify({ path, text, baseRevision: 'missing' }),
          });
          saved = { ...result, path, name: path.split('/').pop(), text };
        }
      } catch (err) {
        if (err.status !== 409) throw err;
        lastError = err;
      }
    }
    if (!saved) throw lastError || new Error('无法找到可用的文件名');
    await refreshIndex();
    if (!state.index.files.includes(saved.path)) {
      state.index.files = [...state.index.files, saved.path].sort((a, b) => a.localeCompare(b));
    }
    await loadRoot();
    const opened = await openDoc(saved.path, { force: true });
    state.composer.saving = false;
    if (opened) {
      clearComposerDraft();
      state.composer = { title: '', text: '', preview: false, saving: false, saved: false, restored: false, error: '' };
      if (wasEditing) { state.doc.editorSelection = selection; setEditing(true); }
      reportDirty();
      toast(saved.name === base ? `已创建 ${saved.name}` : `同名文件已存在，已创建 ${saved.name}`, 2600);
      return true;
    }
    state.composer.saved = true;
    updateComposerUI();
    toast(`已创建 ${saved.name}，请从文件列表打开`, 3600);
    return false;
  }

  function downloadText(text, name) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function saveComposerInBrowser(name, text) {
    if (!STATIC && typeof window.showSaveFilePicker === 'function') {
      let handle = null;
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } }],
        });
      } catch (err) {
        if (err?.name === 'AbortError') {
          state.composer.saving = false;
          updateComposerUI();
          return false;
        }
        handle = null;
      }
      if (handle) {
        try {
          const writable = await handle.createWritable();
          await writable.write(text);
          await writable.close();
          state.composer.saving = false;
          state.composer.saved = true;
          clearComposerDraft();
          updateComposerUI();
          toast('已保存到所选位置');
          reportDirty();
          return true;
        } catch (err) {
          state.composer.saving = false;
          updateComposerUI();
          toast(`保存失败：${err.message || err}`, 4000);
          return false;
        }
      }
    }
    downloadText(text, name);
    state.composer.saving = false;
    state.composer.saved = true;
    clearComposerDraft();
    updateComposerUI();
    toast(STATIC ? '已发起下载，请确认文件保存完成' : '已下载 Markdown 文件');
    reportDirty();
    return true;
  }

  async function saveComposer() {
    const composer = state.composer;
    if (composer.saving) return false;
    finishRename();
    if (!composerHasContent()) {
      toast('写点什么或填个标题再保存');
      if (!state.editing) setEditing(true);
      focusControl($('#editor'));
      return false;
    }
    saveComposerDraftNow();
    const text = composerMarkdown();
    const base = composerFilename();
    composer.error = '';
    composer.saving = true;
    updateComposerUI();
    try {
      if (ANDROID) {
        if (!window.MdreadAndroid?.createDocument) throw new Error('系统保存功能不可用，请更新应用');
        window.MdreadAndroid.createDocument(base, text);
        return true;
      }
      const nativeSave = window.webkit?.messageHandlers?.mdreadSaveNew;
      if (NATIVE && nativeSave) {
        const editor = $('#editor');
        nativeSave.postMessage({ name: base, text, directory: state.cfg?.root || '',
          editing: state.editing, selection: [editor.selectionStart, editor.selectionEnd, editor.scrollTop] });
        return true;
      }
      if (canCreateDocuments()) return await createComposerInWorkspace(base, text);
      if (nativeSave) {
        nativeSave.postMessage({ name: base, text, directory: state.cfg?.root || '', editing: state.editing });
        return true;
      }
      return await saveComposerInBrowser(base, text);
    } catch (err) {
      composer.saving = false;
      composer.error = err.message || String(err);
      updateComposerUI();
      toast(`保存失败：${composer.error}`, 4000);
      return false;
    }
  }

  window.mdreadNewFileResult = (result) => {
    const composer = state.composer;
    composer.saving = false;
    if (result?.saved) {
      composer.saved = true;
      clearComposerDraft();
      updateComposerUI();
      reportDirty();
      if (ANDROID) toast('已保存到所选位置');
      return;
    }
    if (result?.canceled) {
      updateComposerUI();
      if (state.editing) requestAnimationFrame(() => focusControl($('#editor')));
      return;
    }
    composer.error = result?.error || '保存失败';
    updateComposerUI();
    toast(`保存失败：${composer.error}`, 4000);
  };

  /* ------------------------------------------------------------------ */
  /* 编辑 / 保存                                                         */
  /* ------------------------------------------------------------------ */
  function reportDirty() {
    window.webkit?.messageHandlers?.mdreadDirty?.postMessage(!!state.dirty || composerIsDirty());
    $('#save-error').classList.toggle('hidden', !state.lastSaveError);
    $('#save-error-message').textContent = state.lastSaveError;
    $('#btn-retry-save').disabled = state.conflict;
    $('#btn-retry-save').title = state.conflict ? '请先下载草稿，再重新载入原文件' : '重试保存当前内容';
    for (const id of ['#btn-edit', '#btn-find', '#btn-export']) {
      const button = $(id);
      if (button) button.disabled = !state.doc;
    }
    updateComposerUI();
  }

  function draftKey(path) { return `mdread:draft:${workspaceKey()}:${path}`; }

  function preserveDraft() {
    if (!state.doc || state.doc.virtual || isComposing() || readOnlyDocument()) return;
    try {
      if (state.dirty) localStorage.setItem(draftKey(state.doc.path), JSON.stringify({ text: state.doc.text, revision: state.doc.revision }));
      else localStorage.removeItem(draftKey(state.doc.path));
    } catch {
      if (!preserveDraft.warned) { toast('浏览器无法备份草稿，请保持窗口打开并及时保存或下载', 4500); preserveDraft.warned = true; }
    }
  }

  function editorSaveStatus(message) {
    $('#editor-hint').textContent = message;
  }

  function scheduleAutoSave() {
    clearTimeout(state.autoSaveTimer);
    if (state.dirty && !state.conflict) state.autoSaveTimer = setTimeout(() => { void saveDoc({ silent: true }); }, 700);
  }

  function markDocumentChanged() {
    if (!state.doc || readOnlyDocument()) return;
    if (isComposing()) { state.composer.text = state.doc.text; markComposerChanged(); return; }
    state.dirty = state.doc.text !== state.doc.savedText;
    if (STATIC && state.dirty) state.staticPending.add(state.doc.path);
    if (!state.conflict) state.lastSaveError = '';
    reportDirty();
    preserveDraft();
    editorSaveStatus(state.conflict ? '原文件已变更；请下载草稿或重新载入' : state.dirty ? '等待自动保存…' : '所有更改已保存');
    scheduleAutoSave();
  }

  function setEditing(on, opts = {}) {
    if (on && (!state.doc || readOnlyDocument())) return false;
    const was = state.editing;
    if (on === was) return true;
    if (on) closeNavigationDrawer();
    if (!on && was && state.doc) {
      const editor = $('#editor');
      state.doc.editorSelection = [editor.selectionStart, editor.selectionEnd, editor.scrollTop];
    }
    if (!on && was && state.dirty && !opts.silent) void saveDoc({ silent: true });

    state.editing = on;
    document.body.classList.toggle('editing', on);
    $('#editor-wrap').classList.toggle('hidden', !on);
    $('#content').classList.toggle('hidden', on);
    const editButton = $('#btn-edit');
    editButton.classList.toggle('on', on);
    editButton.setAttribute('aria-pressed', String(on));
    editButton.innerHTML = on ? ICONS.eye : ICONS.pencil;
    editButton.title = on ? '阅读 (⌘R)' : '编辑源码 (⌘R)';
    editButton.setAttribute('aria-label', on ? '返回阅读' : '编辑源码');
    if (on) {
      state.readingScrollTop = $('#read-area').scrollTop;
      closeDisplay();
      if (!$('#find-bar').classList.contains('hidden')) closeDocFind();
      const editor = $('#editor');
      if (editor.value !== state.doc.text) editor.value = state.doc.text;
      $('#btn-save').title = state.doc?.virtual && !isComposing() ? '下载副本 (⌘S)' : '保存 (⌘S)';
      editorSaveStatus(STATIC ? (isComposing() ? '仅当前标签页 · 下载 Markdown 保存' : '浏览器副本 · 下载保存，不覆盖原文件') : isComposing() ? (composerHasContent() ? '新文档尚未保存到文件' : '新建文档') : state.doc?.virtual ? '浏览器副本' :
        state.conflict ? '原文件已变更；请下载草稿或重新载入' : state.dirty ? '等待自动保存…' : '所有更改已保存');
      if (opts.focus !== false) editor.focus();
      const [start, end, top] = state.doc.editorSelection || [0, 0, 0];
      editor.setSelectionRange(start, end);
      editor.scrollTop = top;
      updateSpy();
    } else if (state.doc && was && !opts.keepRendered) {
      const top = state.readingScrollTop || 0;
      renderDoc();     // 仅当确实从编辑态切回来时才重渲染，避免打开文档时渲染两遍
      $('#read-area').scrollTop = top;
      updateSpy();
    }
    state.outlineDrawer = false;
    updateComposerUI();
    updatePaneButtons();
    return true;
  }

  async function saveDoc({ silent = false } = {}) {
    const doc = state.doc;
    if (!doc || doc.unsaved || readOnlyDocument()) return true;
    clearTimeout(state.autoSaveTimer);
    if (state.savePromise) {
      await state.savePromise;
      return state.doc === doc ? saveDoc({ silent }) : true;
    }
    if (doc.text === doc.savedText) {
      state.dirty = false;
      reportDirty();
      if (!silent) toast('已保存');
      return true;
    }
    const text = doc.text;
    if (state.conflict) return false;
    editorSaveStatus('正在保存…');
    const job = (async () => {
      try {
        if (doc.virtual) {
          const files = new Map(state.virtualFiles);
          files.set(doc.path, new File([text], doc.name, { type: 'text/markdown', lastModified: Date.now() }));
          await saveVirtualWorkspace(files, state.virtualLabel);
          return { files };
        }
        const result = await api('/api/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Mdread': '1' },
          body: JSON.stringify({ path: doc.path, text, baseRevision: doc.revision }),
        });
        return { result };
      } catch (error) { return { error }; }
    })();
    state.savePromise = job;
    reportDirty();
    const { files, result, error } = await job;
    if (state.savePromise === job) state.savePromise = null;
    if (state.doc !== doc) return true;
    if (error) {
      state.conflict = error.status === 409;
      state.lastSaveError = error.message || String(error);
      state.dirty = doc.text !== doc.savedText;
      reportDirty();
      editorSaveStatus('保存失败：' + state.lastSaveError);
      toast('保存失败：' + state.lastSaveError, 4000);
      return false;
    }
    if (files) state.virtualFiles = files;
    if (result) { doc.mtime = result.mtime; doc.size = result.size; doc.revision = result.revision; }
    doc.savedText = text;
    state.dirty = doc.text !== doc.savedText;
    state.lastSaveError = '';
    reportDirty();
    preserveDraft();
    editorSaveStatus(STATIC ? '更改仅保留在标签页，请下载副本' : state.dirty ? '等待自动保存…' : '所有更改已保存');
    if (state.dirty) return saveDoc({ silent });
    if (!silent && !doc.virtual) toast('已保存 ✓');
    return true;
  }

  async function manualSaveDoc() {
    if (readOnlyDocument()) return false;
    if (isComposing()) return saveComposer();
    const doc = state.doc;
    if (!doc || !(await saveDoc({ silent: doc.virtual }))) return;
    if (!doc.virtual) return;
    if (STATIC) { downloadText(doc.text, doc.name); state.staticPending.delete(doc.path); updateComposerUI(); }
    else downloadDraft();
    toast(STATIC ? '已发起下载；原文件未改动' : '已下载副本；原文件未改动');
  }

  function downloadDraft() {
    const doc = state.doc;
    if (!doc) return;
    downloadText(doc.text, doc.name);
  }

  async function reloadCurrentDocument() {
    if (!state.doc || isComposing()) return;
    if (state.dirty && !confirm('重新载入会放弃当前草稿。请先下载需要保留的内容。继续吗？')) return;
    await openDoc(state.doc.path, { force: true, push: false, discardDraft: true });
  }

  function confirmStaticWorkspaceReplacement() {
    return !STATIC || !state.staticPending.size || confirm('还有修改过的文件没有下载副本。确定要清空当前文件吗？');
  }

  async function showHome({ returnToLocal = false, push = true } = {}) {
    if ((state.dirty || state.savePromise) && !(await saveDoc({ silent: true }))) return false;
    if (returnToLocal) {
      if (!confirmStaticWorkspaceReplacement()) return false;
      if (STATIC) { state.staticPending.clear(); state.positions = {}; }
      ++state.workspaceSeq;
      if (!STATIC) { try { sessionStorage.removeItem(VIRTUAL_SESSION_KEY); } catch { /* 存储不可用 */ } }
      state.virtualFiles = null;
      state.virtualLabel = '';
      for (const url of state.blobUrls.values()) URL.revokeObjectURL(url);
      state.blobUrls.clear();
    }
    await showComposer({ push, focus: false });
    await loadRoot(returnToLocal);
    await refreshIndex();
    showFileBrowser();
    return true;
  }

  window.mdreadReload = async () => { if (await saveDoc({ silent: true })) location.reload(); };

  async function flushForNativeAction(handlerName) {
    const draftSafe = saveComposerDraftNow();
    let safe = false;
    try { safe = (!composerIsDirty() || draftSafe) && !state.composer.saving && await saveDoc({ silent: true }); }
    catch (error) { state.lastSaveError = error.message || String(error); }
    window.webkit?.messageHandlers?.[handlerName]?.postMessage({ safe: safe && !state.dirty,
      reason: state.lastSaveError || (!draftSafe ? '未能备份新文档，请先保存到文件。' : '仍有未保存的修改') });
  }
  window.mdreadPrepareClose = () => flushForNativeAction('mdreadClose');
  window.mdreadPrepareSwitch = () => flushForNativeAction('mdreadSwitch');
  window.mdreadOpenSettings = () => showOverlay($('#settings-overlay'));
  window.mdreadOpenHelp = () => showOverlay($('#help-overlay'));
  window.mdreadToggleSidebar = () => toggleSidebar();
  window.mdreadToggleEdit = () => setEditing(!state.editing);
  window.mdreadOpenHome = () => showHome();
  window.mdreadNewDocument = () => newDocument();
  window.mdreadToggleReading = () => requestToggleReadingMode();
  window.mdreadExportPDF = () => exportPDF();
  window.mdreadNativeFullscreen = (on) => {
    if (NATIVE) document.body.classList.toggle('fullscreen', !!on);
  };
  window.mdreadMenu = (action) => {
    switch (action) {
      case 'settings': showOverlay($('#settings-overlay')); break;
      case 'help': showOverlay($('#help-overlay')); break;
      case 'sidebar': toggleSidebar(); break;
      case 'outline': toggleOutline(); break;
      case 'edit': setEditing(!state.editing); break;
      case 'find': openDocFind(); break;
      case 'export': exportPDF(); break;
      case 'save': manualSaveDoc(); break;
      case 'fit': toggleFitWidth(); break;
      case 'home': showHome(); break;
      case 'new': newDocument(); break;
      case 'toggle-mode': requestToggleReadingMode(); break;
      case 'reload': window.mdreadReload(); break;
      default: break;
    }
  };

  /* ------------------------------------------------------------------ */
  /* 热重载                                                             */
  /* ------------------------------------------------------------------ */
  async function watchTick() {
    const doc = state.doc;
    if (state.watchBusy || !doc || doc.unsaved || doc.virtual || state.editing || state.dirty || state.savePromise || state.loading || !state.settings.autoReload) return;
    if (document.hidden) return;
    state.watchBusy = true;
    try {
      const r = await api(`/api/watch?path=${encodeURIComponent(doc.path)}`);
      if (r.exists && (r.mtime !== doc.mtime || r.size !== doc.size)) {
        const keepScroll = $('#read-area').scrollTop;
        const d = await api(`/api/doc?path=${encodeURIComponent(doc.path)}`);
        // await 期间用户可能已经切换文档，别用旧文件的内容覆盖新文档
        if (state.doc !== doc || state.editing || state.dirty || state.savePromise || state.loading) return;
        state.doc = { ...state.doc, ...d, savedText: d.text, virtual: false };
        renderDoc();
        $('#read-area').scrollTop = keepScroll;
      } else if (!r.exists && state.doc === doc && !doc.missing) {
        doc.missing = true;
        toast('原文件已被移走或删除；当前内容仍可阅读和下载', 4500);
      }
    } catch { /* 忽略瞬时错误 */ }
    finally { state.watchBusy = false; }
  }

  /* ------------------------------------------------------------------ */
  /* 事件绑定                                                            */
  /* ------------------------------------------------------------------ */
  function chooseWorkspace() {
    if (state.composer.saving) return;
    if (ANDROID && window.MdreadAndroid) {
      if (!saveComposerDraftNow() && composerIsDirty()) { toast('请先保存新文档再打开其他文件'); return; }
      window.MdreadAndroid.pick();
      return;
    }
    const nativeOpen = window.webkit?.messageHandlers?.mdreadOpen;
    if (nativeOpen) {
      nativeOpen.postMessage('any');
      return;
    }
    if (STATIC) { if (!staticPickerPending) { refreshStaticPickerUI(); showOverlay($('#web-open-overlay')); } return; }
    $('#file-picker').click();
  }

  function showPDFLoading() {
    showOverlay($('#pdf-export-overlay'));
    $('#pdf-export-status').textContent = '正在准备文档…';
    $('#pdf-export-loading').classList.remove('hidden');
    $('#pdf-export-loading').lastElementChild.textContent = '正在生成 PDF 预览…';
    $('#pdf-export-frame').classList.add('hidden');
    $('#pdf-export-save').disabled = true;
  }

  function closePDFOverlay() {
    closeOverlay($('#pdf-export-overlay'));
    $('#pdf-export-frame').srcdoc = '';
    state.pdfExportPending = false;
    window.webkit?.messageHandlers?.mdreadExport?.postMessage({ action: 'cancel' });
  }

  window.mdreadNativePDFState = (status) => {
    if (status === 'shown' || status === 'ready' || status === 'error' || status === 'closed') {
      closeOverlay($('#pdf-export-overlay'));
    }
    if (status !== 'shown') state.pdfExportPending = false;
  };

  function exportArticleHtml() {
    const copy = $('#content').cloneNode(true);
    copy.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; });
    copy.querySelectorAll('details').forEach((details) => { details.open = true; });
    copy.querySelectorAll('mark.doc-find-hit').forEach((mark) => mark.replaceWith(document.createTextNode(mark.textContent)));
    copy.querySelectorAll('svg .doc-find-hit').forEach((el) => el.classList.remove('doc-find-hit', 'active'));
    return copy.outerHTML;
  }

  window.mdreadPreparePrint = async () => {
    const doc = state.doc;
    if (!doc) return false;
    const images = $$('img', $('#content'));
    images.forEach((img) => { img.loading = 'eager'; });
    await Promise.allSettled([state.mermaidRenderPromise, document.fonts?.ready, ...images.map((img) => img.decode())]);
    return state.doc === doc;
  };

  function showBrowserPDFPreview() {
    const title = escapeHtml(state.doc?.name || 'mdread');
    const frame = $('#pdf-export-frame');
    frame.onload = () => {
      $('#pdf-export-loading').classList.add('hidden');
      frame.classList.remove('hidden');
      $('#pdf-export-status').textContent = '预览就绪 · 在打印面板中选择“存储为 PDF”';
      $('#pdf-export-save').disabled = false;
      state.pdfExportPending = false;
    };
    frame.srcdoc = `<!doctype html><html lang="zh-CN" data-theme="light" data-font="sans" class="pdf-export-document"><head>
      <meta charset="utf-8"><title>${title} · PDF 预览</title>
      <link rel="stylesheet" href="${new URL(viewAsset('vendor/katex.min.css'), location.href).href}">
      <link rel="stylesheet" href="${new URL(viewAsset('style.css'), location.href).href}">
      <style>
        html,body{height:auto!important;overflow:visible!important;margin:0!important;background:#fff!important}
        @media screen {
          .markdown-body{max-width:794px;margin:auto;padding:28px;font-size:16px;line-height:1.5}
        }
        .markdown-body .mermaid-block{left:auto!important;transform:none!important;width:100%!important}
        .code-copy,.anchor,.mermaid-expand{display:none!important}
      </style></head><body>${exportArticleHtml()}</body></html>`;
  }

  function clampZoom(value, min, max) {
    return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
  }

  function setPageWidth(value) {
    const area = $('#read-area');
    const maxWidth = Math.max(480, Math.min(1200, area.clientWidth));
    if (!applyReadingWidth(false, Math.round(Math.min(maxWidth, Math.max(480, value))))) return;
    clearTimeout(setPageWidth._save);
    setPageWidth._save = setTimeout(saveSettings, 180);
  }

  function applyReadingWidth(fitWidth, width = state.settings.width) {
    if (width === state.settings.width && fitWidth === state.settings.fitWidth) return false;
    const area = $('#read-area');
    const oldHeight = area.scrollHeight;
    const oldTop = area.scrollTop;
    state.settings.width = width;
    state.settings.fitWidth = fitWidth;
    applySettings();
    area.scrollTop = oldTop * area.scrollHeight / Math.max(1, oldHeight);
    return true;
  }

  function currentPageWidth() {
    const available = Math.max(480, $('#read-area').clientWidth);
    return state.settings.fitWidth ? available : Math.min(state.settings.width, available);
  }

  function adjustPageZoom(factor) {
    if (state.diagram) {
      zoomDiagram(factor);
      return;
    }
    setPageWidth(currentPageWidth() * factor);
    toast('页面宽度 ' + state.settings.width + 'px');
  }
  window.mdreadAdjustPageZoom = adjustPageZoom;
  window.mdreadResetZoom = () => {
    if (state.diagram) fitDiagram();
    else setPageWidth(DEFAULTS.width);
  };

  function openDiagram(svg, trigger) {
    const viewBox = svg.viewBox.baseVal;
    const bounds = svg.getBoundingClientRect();
    const width = viewBox.width || bounds.width;
    const height = viewBox.height || bounds.height;
    if (!(width > 0 && height > 0)) return;

    const preview = svg.cloneNode(true);
    // Mermaid's intrinsic max-width belongs to the copy in the document.
    for (const property of ['width', 'height', 'max-width', 'max-height']) {
      preview.style.removeProperty(property);
    }
    $('#diagram-stage').replaceChildren(preview);
    state.diagram = { width, height, scale: 1, fitScale: 1, fit: true };
    const overlay = $('#diagram-overlay');
    showOverlay(overlay);
    overlay._returnFocus = trigger;
    fitDiagram();
    focusControl($('#btn-close-diagram'), { preventScroll: true });
  }

  function diagramMinScale(diagram) {
    return Math.min(0.1, diagram.fitScale / 2);
  }

  function drawDiagram(scale) {
    const diagram = state.diagram;
    diagram.scale = scale;
    const stage = $('#diagram-stage');
    stage.style.width = `${diagram.width * scale}px`;
    stage.style.height = `${diagram.height * scale}px`;
    const percent = Math.round(scale * 100);
    $('#diagram-zoom-label').textContent = percent ? `${percent}%` : '<1%';
    $('#diagram-zoom-reset').setAttribute('aria-pressed', String(diagram.fit));
    $('#diagram-zoom-out').setAttribute('aria-disabled', String(scale <= diagramMinScale(diagram)));
    $('#diagram-zoom-in').setAttribute('aria-disabled', String(scale >= DIAGRAM_MAX_SCALE));
  }

  function fitDiagram() {
    const diagram = state.diagram;
    if (!diagram) return;
    const canvas = $('#diagram-canvas');
    const padding = getComputedStyle($('#diagram-frame'));
    const availableWidth = canvas.offsetWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
    const availableHeight = canvas.offsetHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
    if (availableWidth <= 0 || availableHeight <= 0) return;
    diagram.fit = true;
    diagram.fitScale = Math.min(2, availableWidth / diagram.width, availableHeight / diagram.height);
    drawDiagram(diagram.fitScale);
    canvas.scrollLeft = 0;
    canvas.scrollTop = 0;
  }

  function setDiagramScale(value, clientX, clientY) {
    const diagram = state.diagram;
    if (!diagram || !Number.isFinite(value)) return;
    const next = Math.max(diagramMinScale(diagram), Math.min(DIAGRAM_MAX_SCALE, value));
    if (next === diagram.scale) return;

    const stage = $('#diagram-stage');
    const canvas = $('#diagram-canvas');
    const rect = canvas.getBoundingClientRect();
    const before = stage.getBoundingClientRect();
    const anchorX = Number.isFinite(clientX) && clientX >= before.left && clientX <= before.right;
    const anchorY = Number.isFinite(clientY) && clientY >= before.top && clientY <= before.bottom;
    const x = anchorX ? clientX : rect.left + canvas.clientWidth / 2;
    const y = anchorY ? clientY : rect.top + canvas.clientHeight / 2;
    const pointX = (x - before.left) / before.width;
    const pointY = (y - before.top) / before.height;
    diagram.fit = false;
    drawDiagram(next);
    // The frame centers any axis that fits. Once it overflows, scroll so the
    // same point in the SVG stays under the viewport center or pinch location.
    const after = stage.getBoundingClientRect();
    const targetX = anchorX ? x : rect.left + canvas.clientWidth / 2;
    const targetY = anchorY ? y : rect.top + canvas.clientHeight / 2;
    canvas.scrollLeft = Math.round(canvas.scrollLeft + after.left + pointX * after.width - targetX);
    canvas.scrollTop = Math.round(canvas.scrollTop + after.top + pointY * after.height - targetY);
  }

  function zoomDiagram(factor, clientX, clientY) {
    if (state.diagram) setDiagramScale(state.diagram.scale * factor, clientX, clientY);
  }

  function handleDiagramKey(event) {
    if (event.altKey || (event.metaKey && event.ctrlKey)) return false;
    switch (event.key) {
      case '+': case '=': zoomDiagram(DIAGRAM_ZOOM_STEP); break;
      case '-': case '_': zoomDiagram(1 / DIAGRAM_ZOOM_STEP); break;
      case '0': fitDiagram(); break;
      default: return false;
    }
    event.preventDefault();
    return true;
  }

  window.mdreadApplyPinchFactor = (factor, clientX, clientY) => {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const target = document.elementFromPoint(clientX, clientY);
    if (state.diagram && target?.closest('#diagram-canvas')) {
      zoomDiagram(factor, clientX, clientY);
    } else if (target?.closest('#read-area') && state.doc) {
      setPageWidth(currentPageWidth() * factor);
    }
  };

  let browserGesture = null;
  function bindPinchGestures() {
    // The native AppKit recognizer handles WKWebView pinch gestures; browsers
    // use WebKit GestureEvent or the ctrl+wheel pinch fallback.
    if (window.webkit?.messageHandlers?.mdreadOpen) return;
    document.addEventListener('gesturestart', (event) => {
      const diagram = !!event.target.closest?.('#diagram-canvas');
      if (!diagram && !event.target.closest?.('#read-area')) return;
      browserGesture = { diagram, start: diagram ? state.diagram.scale : currentPageWidth() };
      event.preventDefault();
    }, { passive: false });
    document.addEventListener('gesturechange', (event) => {
      if (!browserGesture) return;
      event.preventDefault();
      const target = browserGesture.start * event.scale;
      if (browserGesture.diagram) setDiagramScale(target, event.clientX, event.clientY);
      else setPageWidth(target);
    }, { passive: false });
    document.addEventListener('gestureend', () => { browserGesture = null; });
    document.addEventListener('wheel', (event) => {
      if (!event.ctrlKey || browserGesture) return;
      const target = event.target;
      const diagram = !!target.closest?.('#diagram-canvas');
      if (!diagram && !target.closest?.('#read-area')) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.01);
      if (diagram) zoomDiagram(factor, event.clientX, event.clientY);
      else setPageWidth(currentPageWidth() * factor);
    }, { passive: false });
  }

  function skipStaticPath(path) {
    return path.split('/').some(part => part.startsWith('.') || ['node_modules', '__pycache__', 'venv'].includes(part));
  }

  async function usePickedFiles(input) {
    if (ANDROID) return;
    const files = new Map();
    for (const file of Array.from(input.files || [])) {
      const path = STATIC ? (file.webkitRelativePath || file.name) : file.name;
      if (STATIC && skipStaticPath(path)) continue;
      if (STATIC && files.size >= 20000) break;
      files.set(path, file);
    }
    input.value = '';
    await applyPickedFiles(files);
  }

  async function applyPickedFiles(files) {
    const docs = Array.from(files.keys()).filter(isDocument);
    if (!docs.length) {
      toast('没有找到可阅读的 Markdown 文件');
      return;
    }
    if ((state.dirty || state.savePromise) && !(await saveDoc({ silent: true })) &&
        !confirm('当前文件仍有未保存的修改。确定要放弃并打开其它内容吗？')) return;
    const label = STATIC && docs[0].includes('/') ? docs[0].split('/')[0] : docs.length === 1 ? docs[0] : '已选择的文件';
    await setVirtualWorkspace(files, STATIC ? docs.slice().sort()[0] : docs.length === 1 ? docs[0] : '', label);
  }

  // Web only: native read-only pickers are an enhancement of the same
  // in-memory File map, not a different workspace or persistence model.
  let staticPickerPending = false;
  let staticCompatPicker = false;
  function canPickNative(kind) {
    return STATIC && isSecureContext && window === window.top &&
      typeof window[kind === 'folder' ? 'showDirectoryPicker' : 'showOpenFilePicker'] === 'function';
  }
  function refreshStaticPickerUI() {
    if (!STATIC) return;
    const file = canPickNative('file'), folder = canPickNative('folder');
    $('#web-open-compat').classList.toggle('hidden', !file && !folder);
    $('#web-open-compat').setAttribute('aria-pressed', String(staticCompatPicker));
    $('#web-open-compat').textContent = staticCompatPicker ? '返回系统选择' : '兼容选择器';
    $('#web-open-privacy').textContent = staticCompatPicker || !file || !folder
      ? '“上传”仅为浏览器提示，文件仍在本地。' : '仅本地读取，不会上传。';
  }

  async function collectNativeFolder(root) {
    const entries = [];
    async function scan(dir, prefix) {
      for await (const [name, entry] of dir.entries()) {
        if (entries.length >= 20000) return;
        const path = prefix + '/' + name;
        if (skipStaticPath(path)) continue;
        if (entry.kind === 'directory') await scan(entry, path);
        else if (entry.kind === 'file') entries.push([path, entry]);
      }
    }
    if (!skipStaticPath(root.name)) await scan(root, root.name);
    const files = new Map();
    // Bounded parallel metadata reads; content is still read lazily on open.
    for (let i = 0; i < entries.length; i += 24) {
      const batch = await Promise.all(entries.slice(i, i + 24).map(async ([path, handle]) => [path, await handle.getFile()]));
      for (const [path, file] of batch) files.set(path, file);
    }
    return files;
  }

  async function openStaticPicker(kind) {
    if (staticPickerPending) return;
    closeOverlay($('#web-open-overlay'));
    if (staticCompatPicker || !canPickNative(kind)) {
      $('#' + (kind === 'folder' ? 'folder' : 'file') + '-picker').click();
      return;
    }
    staticPickerPending = true;
    let progressTimer = null;
    const progressText = '正在读取本地文件…';
    try {
      let files;
      if (kind === 'folder') {
        const directory = await window.showDirectoryPicker({ mode: 'read' });
        progressTimer = setTimeout(() => toast(progressText, 8000), 350);
        files = await collectNativeFolder(directory);
      } else {
        const handles = await window.showOpenFilePicker({
          multiple: true,
          types: [{description:'Markdown', accept:{
            'text/markdown':['.md','.markdown','.mdown','.mkd','.mkdn','.mdx'],
            'text/plain':['.txt','.text','.rst','.org']
          }}]
        });
        files = new Map();
        for (let i = 0; i < handles.length && files.size < 20000; i += 24) {
          const batch = await Promise.all(handles.slice(i, i + 24).map(handle => handle.getFile()));
          for (const file of batch) {
            if (!skipStaticPath(file.name) && files.size < 20000) files.set(file.name, file);
          }
        }
      }
      clearTimeout(progressTimer);
      if ($('#toast').textContent === progressText) { clearTimeout(toast._timer); $('#toast').classList.add('hidden'); }
      await applyPickedFiles(files);
    } catch (err) {
      if (err?.name !== 'AbortError') toast('系统选择失败，可使用兼容选择器。', 3500);
    } finally {
      clearTimeout(progressTimer);
      if ($('#toast').textContent === progressText) { clearTimeout(toast._timer); $('#toast').classList.add('hidden'); }
      staticPickerPending = false;
    }
  }

  function readEntryFiles(entry, files) {
    if (entry.name.startsWith('.') || ['node_modules', '__pycache__', 'venv'].includes(entry.name)) return Promise.resolve();
    if (entry.isFile) return new Promise((resolve) => entry.file((file) => {
      if (!entry.fullPath.split('/').some((part) => part.startsWith('.') && part)) {
        files.set(entry.fullPath.replace(/^\/+/, ''), file);
      }
      resolve();
    }, resolve));
    if (!entry.isDirectory) return Promise.resolve();
    return new Promise((resolve) => {
      const reader = entry.createReader();
      const next = () => reader.readEntries(async (batch) => {
        if (!batch.length || files.size >= 20000) { resolve(); return; }
        for (const child of batch) {
          if (files.size >= 20000) break;
          await readEntryFiles(child, files);
        }
        next();
      }, resolve);
      next();
    });
  }

  async function handleDrop(e) {
    if (ANDROID) { chooseWorkspace(); return; }
    const transfer = e.dataTransfer;
    const items = Array.from(transfer?.items || []);
    const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
    const files = new Map();
    if (entries.length) {
      for (const entry of entries) await readEntryFiles(entry, files);
    } else {
      for (const file of Array.from(transfer?.files || [])) {
        files.set(file.webkitRelativePath || file.name, file);
      }
    }
    if (!Array.from(files.keys()).some(isDocument)) {
      toast('没有找到可阅读的 Markdown 文件', 3500);
      return;
    }
    if ((state.dirty || state.savePromise) && !(await saveDoc({ silent: true })) &&
        !confirm('当前文件仍有未保存的修改。确定要放弃并打开拖入的内容吗？')) return;
    const docs = Array.from(files.keys()).filter(isDocument);
    const label = entries.length === 1 ? entries[0].name : '拖入的文件';
    await setVirtualWorkspace(files, STATIC ? docs.slice().sort()[0] : docs.length === 1 ? docs[0] : '', label);
  }

  function bindEvents() {
    window.addEventListener('pointerdown', (event) => {
      if (event.isTrusted) setFocusInput('pointer');
    }, true);
    window.addEventListener('click', (event) => {
      if (event.isTrusted) setFocusInput(event.detail > 0 ? 'pointer' : 'keyboard');
    }, true);
    window.addEventListener('keydown', (event) => {
      if (event.isTrusted && !event.isComposing) setFocusInput('keyboard');
    }, true);
    document.addEventListener('focusout', (event) => { delete event.target.dataset?.focusInput; });

    $('#btn-new').addEventListener('click', () => newDocument());
    $('#btn-new-side').addEventListener('click', () => newDocument());
    $('#btn-return-workspace').addEventListener('click', () => showHome({ returnToLocal: true }));
    $('#btn-download-draft').addEventListener('click', downloadDraft);
    $('#btn-retry-save').addEventListener('click', () => saveDoc());
    $('#btn-reload-doc').addEventListener('click', reloadCurrentDocument);
    $('#panel-backdrop').addEventListener('click', closeNavigationDrawer);
    $('#btn-side-close').addEventListener('click', toggleSidebar);
    $('#btn-outline').addEventListener('click', toggleOutline);
    $('#btn-outline-close').addEventListener('click', toggleOutline);
    $('#outline').addEventListener('click', (event) => {
      const link = event.target.closest('a[data-anchor]');
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      closeNavigationDrawer();
      scrollToAnchor(link.dataset.anchor);
    });

    // 打开文件 / 文件夹
    $('#btn-open-side').addEventListener('click', chooseWorkspace);
    $('#btn-open').addEventListener('click', chooseWorkspace);
    $('#file-picker').addEventListener('change', (e) => usePickedFiles(e.target));
    if (STATIC) {
      const dialog = $('#web-open-overlay');
      $('#web-open-file').addEventListener('click', () => openStaticPicker('file'));
      $('#web-open-folder').addEventListener('click', () => openStaticPicker('folder'));
      $('#web-open-compat').addEventListener('click', () => { staticCompatPicker = !staticCompatPicker; refreshStaticPickerUI(); });
      refreshStaticPickerUI();
      $('#folder-picker').addEventListener('change', e => usePickedFiles(e.target));
      $('#web-open-cancel').addEventListener('click', () => closeOverlay(dialog));
      $('#web-open-demo').addEventListener('click', async () => {
        closeOverlay(dialog);
        if ((state.dirty || state.savePromise) && !(await saveDoc({ silent: true }))) return;
        const file = new File([window.mdreadWebDemo], '示例.md', { type: 'text/markdown' });
        await setVirtualWorkspace(new Map([[file.name, file]]), file.name, '示例文档');
      });
    }

    $('#crumb-name').addEventListener('click', beginRename);
    $('#crumb-rename').addEventListener('blur', () => finishRename());
    $('#crumb-rename').addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishRename(e.key === 'Escape');
        requestAnimationFrame(() => focusControl(state.editing ? $('#editor') : $('#crumb-name')));
      }
    });

    // 文件树
    let filterTimer = null;
    $('#tree-filter').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => renderFiltered(q), q ? 120 : 0);
    });
    $('#tree-filter').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        clearTimeout(filterTimer);
        e.target.value = '';
        renderFiltered('');
        e.target.blur();
      }
      if (e.key === 'Enter') {
        clearTimeout(filterTimer);
        renderFiltered();
        const first = $$('#tree-results .node, #tree .node:not(.dir)').find((node) => !node.closest('ul[hidden]'));
        first?.click();
      }
    });
    // 顶栏
    $('#btn-menu').addEventListener('click', toggleSidebar);
    $('#btn-find').addEventListener('click', openDocFind);
    $('#find-input').addEventListener('input', () => updateDocFind());
    $('#find-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); stepDocFind(event.shiftKey ? -1 : 1); }
      if (event.key === 'Escape') { event.preventDefault(); closeDocFind(); }
    });
    $('#find-prev').addEventListener('click', () => stepDocFind(-1));
    $('#find-next').addEventListener('click', () => stepDocFind(1));
    $('#find-close').addEventListener('click', closeDocFind);
    $('#btn-edit').addEventListener('click', () => setEditing(!state.editing));
    $('#btn-export').addEventListener('click', exportPDF);
    $('#pdf-export-close').addEventListener('click', closePDFOverlay);
    $('#pdf-export-save').addEventListener('click', () => {
      const frame = $('#pdf-export-frame');
      if (!frame.classList.contains('hidden')) frame.contentWindow?.print();
    });

    // 显示设置
    $('#btn-display').addEventListener('click', toggleDisplay);
    $$('[data-appearance-option]').forEach(button => {
      button.addEventListener('click', () => setAppearance(button.dataset.appearanceOption));
    });
    $$('[data-theme-scheme]').forEach(button => {
      button.addEventListener('click', () => {
        state.themeScheme = button.dataset.themeScheme;
        updateThemeControls();
      });
    });
    $$('[data-theme-option]').forEach((button) => {
      button.addEventListener('click', () => setTheme(button.dataset.themeOption));
    });
    $$('[data-stepper] button').forEach(button => {
      button.addEventListener('click', () => adjustReadingStep(
        button.closest('[data-stepper]').dataset.stepper, Number(button.dataset.delta)));
    });
    $$('[data-reading-width]').forEach(button => {
      button.addEventListener('click', () => {
        const value = button.dataset.readingWidth;
        if (value === 'fit' ? applyReadingWidth(true) : applyReadingWidth(false, Number(value))) saveSettings();
      });
    });
    $('#btn-settings').addEventListener('click', () => showOverlay($('#settings-overlay')));
    $('#btn-help').addEventListener('click', () => {
      closeOverlay($('#settings-overlay'));
      showOverlay($('#help-overlay'));
    });
    $('#btn-to-top').addEventListener('click', () => {
      $('#read-area').scrollTo({ top: 0, behavior: 'smooth' });
    });
    // 编辑器
    $('#btn-save').addEventListener('click', manualSaveDoc);
    $('#btn-editor-download').addEventListener('click', downloadDraft);
    $('#editor').addEventListener('input', (e) => {
      if (!state.doc || readOnlyDocument() || state.composer.saving) return;
      state.doc.text = e.target.value;
      markDocumentChanged();
    });
    $('#editor').addEventListener('keydown', (event) => {
      if (readOnlyDocument() || state.composer.saving || event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      const editor = event.target;
      editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
      state.doc.text = editor.value;
      markDocumentChanged();
    });

    // 设置面板
    const commitWidth = (input) => {
      const width = Math.round(Math.max(480, Math.min(1200, input.valueAsNumber)));
      if (Number.isFinite(width) && applyReadingWidth(false, width)) saveSettings();
      input.value = state.settings.fitWidth ? '' : Math.round(state.settings.width);
    };
    $('#opt-width').addEventListener('change', e => commitWidth(e.target));
    $('#opt-width').addEventListener('keydown', e => {
      if (e.key === 'Enter') commitWidth(e.target);
    });
    $('#opt-font').addEventListener('change', (e) => { state.settings.font = e.target.value; afterSettingChange(); });
    $('#opt-heading-color').addEventListener('change', (e) => { state.settings.headingColor = e.target.value; afterSettingChange(); });
    $('#opt-code-color').addEventListener('change', (e) => { state.settings.codeColor = e.target.value; afterSettingChange(); });
    $('#opt-lineno').addEventListener('change', (e) => {
      state.settings.lineNumbers = e.target.checked;
      afterSettingChange();
      if (state.doc) rerenderPreservingScroll();
    });
    $('#opt-autoreload').addEventListener('change', (e) => { state.settings.autoReload = e.target.checked; afterSettingChange(); });
    $('#btn-reset-settings').addEventListener('click', () => {
      state.settings = { ...DEFAULTS };
      state.themeScheme = null;
      saveSettings(); applySettings();
      redrawMermaidTheme();
      toast('已恢复默认设置');
    });
    $('#btn-close-settings').addEventListener('click', () => closeOverlay($('#settings-overlay')));
    $('#btn-close-settings-x').addEventListener('click', () => closeOverlay($('#settings-overlay')));
    $('#btn-close-help').addEventListener('click', () => closeOverlay($('#help-overlay')));
    $('#btn-close-help-x').addEventListener('click', () => closeOverlay($('#help-overlay')));
    $('#btn-close-diagram').addEventListener('click', () => closeOverlay($('#diagram-overlay')));
    $('#diagram-zoom-out').addEventListener('click', () => zoomDiagram(1 / DIAGRAM_ZOOM_STEP));
    $('#diagram-zoom-in').addEventListener('click', () => zoomDiagram(DIAGRAM_ZOOM_STEP));
    $('#diagram-zoom-reset').addEventListener('click', fitDiagram);
    new ResizeObserver(() => {
      if (state.diagram?.fit) fitDiagram();
    }).observe($('#diagram-canvas'));

    // 点击空白处收起弹出层
    document.addEventListener('click', (event) => {
      if (event.target.closest('.display-control')) return;
      closeDisplay();
    });

    // 键盘
    document.addEventListener('keydown', onKey);
    bindPinchGestures();

    // 弹层点击关闭
    $$('.overlay').forEach((ov) => ov.addEventListener('click', (e) => {
      if (e.target === ov) {
        if (ov.id === 'pdf-export-overlay') closePDFOverlay();
        else closeOverlay(ov);
      }
    }));

    // 滚动
    $('#read-area').addEventListener('scroll', updateSpy, { passive: true });

    // hash 路由
    window.addEventListener('hashchange', routeFromHash);
    bindSystemTheme();
    // 离开前提示
    window.addEventListener('beforeunload', (e) => {
      rememberPosition();
      preserveDraft();
      saveComposerDraftNow();
      if (window.webkit?.messageHandlers?.mdreadClose) return;
      if (state.dirty || state.savePromise || composerIsDirty() || (STATIC && (state.staticPending.size || (composerHasContent() && !state.composer.saved)))) { e.preventDefault(); e.returnValue = ''; }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.dirty) void saveDoc({ silent: true });
      if (document.hidden) saveComposerDraftNow();
      if (!document.hidden) void refreshTreeTick();
    });

    // 拖拽打开：用整窗提示替代粗糙的虚线描边
    let dragDepth = 0;
    const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
    const clearDrag = () => {
      dragDepth = 0;
      document.body.classList.remove('dragging');
    };
    document.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      document.body.classList.add('dragging');
    });
    document.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) clearDrag();
    });
    document.addEventListener('drop', async (event) => {
      event.preventDefault();
      clearDrag();
      try { await handleDrop(event); } catch (err) { toast(`拖入失败：${err.message}`, 3500); }
    });
    document.addEventListener('dragend', clearDrag);
    window.addEventListener('resize', () => {
      closeDisplay();
      if (window.innerWidth > OUTLINE_DRAWER_WIDTH) state.outlineDrawer = false;
      updatePaneButtons();
      updateSpy();
    });
    window.addEventListener('blur', clearDrag);
    $('#lightbox').addEventListener('click', () => closeOverlay($('#lightbox')));
  }

  async function exportPDF() {
    if (!state.doc) { toast('请先打开一个文档'); return; }
    if (state.editing && !setEditing(false)) return;
    if (state.pdfExportPending) return;
    state.pdfExportPending = true;
    showPDFLoading();
    const nativeExport = window.webkit?.messageHandlers?.mdreadExport;
    const doc = state.doc;
    try {
      if (nativeExport) nativeExport.postMessage({ action: 'show', name: doc.name || 'mdread' });
      await state.mermaidRenderPromise;
      if (document.fonts?.ready) await document.fonts.ready;
      if (!state.pdfExportPending || state.doc !== doc) return;
      if (nativeExport) nativeExport.postMessage({ action: 'start', name: doc.name || 'mdread' });
      else showBrowserPDFPreview();
    } catch (error) {
      state.pdfExportPending = false;
      if (nativeExport) nativeExport.postMessage({ action: 'cancel' });
      $('#pdf-export-status').textContent = '预览失败';
      $('#pdf-export-loading').lastElementChild.textContent = '无法准备 PDF：' + (error.message || error);
    }
  }

  function afterSettingChange() {
    saveSettings();
    applySettings();
  }

  function updatePaneButtons() {
    const body = document.body;
    const filesOpen = !body.classList.contains('sidebar-hidden');
    const filesDrawer = filesOpen && window.innerWidth <= FILE_DRAWER_WIDTH;
    const outlineAvailable = !!state.doc && !state.editing && state.outline.length > 0;
    const narrowOutline = window.innerWidth <= OUTLINE_DRAWER_WIDTH;
    const outlineOpen = outlineAvailable && !filesDrawer && (narrowOutline ? state.outlineDrawer : state.outlineDesktop);
    const outlineDrawer = outlineOpen && narrowOutline;
    const sidebar = $('#sidebar');
    const outline = $('#pane-outline');
    const filesButton = $('#btn-menu');
    const outlineButton = $('#btn-outline');
    if ((!filesOpen || outlineDrawer) && sidebar.contains(document.activeElement)) focusControl(filesButton);
    if (!outlineOpen && outline.contains(document.activeElement)) {
      focusControl(outlineAvailable ? outlineButton : $('#btn-edit'));
    }
    body.classList.toggle('outline-open', outlineOpen);
    body.classList.toggle('panel-drawer-open', filesDrawer || outlineDrawer);
    sidebar.inert = !filesOpen || outlineDrawer;
    outline.inert = !outlineOpen;
    $('.main').inert = filesDrawer || outlineDrawer;
    filesButton.setAttribute('aria-expanded', String(filesOpen));
    filesButton.title = `${filesOpen ? '隐藏' : '显示'}文件 (b)`;
    outlineButton.hidden = !outlineAvailable;
    outlineButton.setAttribute('aria-expanded', String(outlineOpen));
    outlineButton.title = `${outlineOpen ? '隐藏' : '显示'}文档大纲 (o)`;
  }

  function setFilesOpen(open) {
    if (open) state.outlineDrawer = false;
    document.body.classList.toggle('sidebar-hidden', !open);
    updatePaneButtons();
    updateSpy();
  }

  function showFileBrowser() {
    const paths = state.index.files;
    const hasWorkspace = state.virtualFiles
      ? paths.length > 1 || paths.some((path) => path.includes('/'))
      : !!state.cfg && !state.cfg.empty && !state.cfg.singleFile;
    setFilesOpen(window.innerWidth > FILE_DRAWER_WIDTH && hasWorkspace);
  }

  function toggleSidebar() {
    const open = document.body.classList.contains('sidebar-hidden');
    setFilesOpen(open);
    if (open && window.innerWidth <= FILE_DRAWER_WIDTH) focusControl($('#btn-open-side'));
  }

  function toggleOutline() {
    if (!state.doc || state.editing || !state.outline.length) return;
    const drawer = window.innerWidth <= OUTLINE_DRAWER_WIDTH;
    if (drawer) {
      state.outlineDrawer = !state.outlineDrawer;
      if (state.outlineDrawer && window.innerWidth <= FILE_DRAWER_WIDTH) {
        document.body.classList.add('sidebar-hidden');
      }
    } else {
      state.outlineDesktop = !state.outlineDesktop;
    }
    updatePaneButtons();
    updateSpy();
    if (drawer && state.outlineDrawer) focusControl($('#btn-outline-close'));
  }

  function closeNavigationDrawer() {
    if (!document.body.classList.contains('panel-drawer-open')) return false;
    if (state.outlineDrawer) {
      state.outlineDrawer = false;
      updatePaneButtons();
    } else {
      setFilesOpen(false);
    }
    return true;
  }

  function rerenderPreservingScroll() {
    if (state.editing) return;         // 编辑态下不要重渲染，否则会覆盖编辑框
    const top = $('#read-area').scrollTop;
    if (state.doc) { renderDoc(); $('#read-area').scrollTop = top; }
  }

  function updateAppearance() {
    const previous = html.dataset.theme;
    afterSettingChange();
    if (previous !== html.dataset.theme) redrawMermaidTheme();
  }

  function setAppearance(mode) {
    if (state.settings.appearance === mode) return;
    state.settings.appearance = mode;
    state.themeScheme = null;
    updateAppearance();
  }

  function setTheme(id) {
    const scheme = readingThemes.schemeOf(id);
    if (!scheme) return;
    const key = readingThemes.keyFor(scheme);
    if (state.settings[key] === id) return;
    state.settings[key] = id;
    updateAppearance();
  }

  function cycleTheme() {
    const { scheme, theme } = currentAppearance();
    const colors = readingThemes.catalog[scheme];
    const index = colors.findIndex(item => item.id === theme);
    const next = colors[(index + 1) % colors.length];
    setTheme(next.id);
    toast(`主题：${next.label}`);
  }

  function toggleFitWidth() {
    if (applyReadingWidth(!state.settings.fitWidth)) saveSettings();
    toast(state.settings.fitWidth ? '页面已适宽' : '已恢复阅读宽度');
  }

  function redrawMermaidTheme() {
    // 只把 mermaid 图按新主题重画，不必重渲染整篇文档
    const blocks = $$('#content .mermaid-block');
    if (blocks.length) {
      if (!$('#diagram-overlay').classList.contains('hidden')) closeOverlay($('#diagram-overlay'));
      state.mermaidRenderPromise = renderMermaid(blocks, true)
        .then(() => {
          if (!$('#find-bar').classList.contains('hidden') && $('#find-input').value.trim()) updateDocFind(true);
        })
        .catch((err) => console.warn('[mdread] 图表重绘失败', err));
    }
  }

  function onKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (handleThemeKey(e)) return;
    if (handleDisplayKey(e)) return;
    const modal = $$('.overlay:not(.hidden)').at(-1);
    if (modal) {
      if (modal.id === 'diagram-overlay' && handleDiagramKey(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (modal.id === 'pdf-export-overlay') closePDFOverlay();
        else closeOverlay(modal);
      } else if (e.key === 'Tab') {
        const nodes = $$('button:not(:disabled):not([tabindex="-1"]), input, select, textarea, [tabindex="0"]', modal)
          .filter(node => !node.closest?.('[hidden]'));
        const index = nodes.indexOf(document.activeElement);
        if (nodes.length && (index < 0 || (!e.shiftKey && index === nodes.length - 1) || (e.shiftKey && index === 0))) {
          e.preventDefault(); focusControl(nodes[e.shiftKey ? nodes.length - 1 : 0]);
        }
      } else if ((e.metaKey || e.ctrlKey) && ['s', 'f', 'g'].includes(e.key.toLowerCase())) e.preventDefault();
      return;
    }
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;

    // Leave native Command-Control / Option menu equivalents (fullscreen,
    // sidebar, fit width) intact instead of treating them as Cmd-F / Cmd-S.
    if (e.altKey || (e.metaKey && e.ctrlKey)) return;

    if (mod && e.key === ',') { e.preventDefault(); showOverlay($('#settings-overlay')); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      // WKWebView may consume the key before AppKit dispatches its menu.
      // Both paths call the same deduplicated command, so neither drops nor doubles it.
      if (!e.repeat) requestToggleReadingMode();
      return;
    }
    if (mod && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      newDocument();
      return;
    }
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); chooseWorkspace(); return; }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); openDocFind(); return; }
    if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); stepDocFind(e.shiftKey ? -1 : 1); return; }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      manualSaveDoc();
      return;
    }
    if (e.metaKey && !e.ctrlKey && !e.altKey) {
      const plus = e.code === 'Equal' || e.key === '+' || e.key === '=';
      const minus = e.code === 'Minus' || e.key === '-' || e.key === '_';
      if (plus || minus) { e.preventDefault(); adjustPageZoom(plus ? 1.12 : 1 / 1.12); return; }
      if (e.key === '0') {
        e.preventDefault();
        window.mdreadResetZoom();
        return;
      }
    }
    if (mod || e.altKey) return;
    if (e.key === 'Escape') {
      if (!$('#find-bar').classList.contains('hidden')) { closeDocFind(); return; }
      if (!$('#lightbox').classList.contains('hidden')) { closeOverlay($('#lightbox')); return; }
      const openOverlay = $$('.overlay:not(.hidden)')[0];
      if (openOverlay) {
        if (openOverlay.id === 'pdf-export-overlay') closePDFOverlay();
        else closeOverlay(openOverlay);
        return;
      }
      if (closeNavigationDrawer()) return;
      if (state.editing) { setEditing(false); return; }
      if (typing) e.target.blur();
      return;
    }
    if (typing) return;
    if (e.key === 'o' && (!state.doc || state.editing || !state.outline.length)) return;

    // 这些按键会触发焦点/视图变化，必须阻止默认行为（否则 'e' 会被输入进刚聚焦的编辑框）
    const handled = new Set(['/', '?', 'e', 't', 'w', 'b', 'o', 'j', 'k', 'g', 'G', '+', '=', '-', '_', 'n', 'p']);
    if (handled.has(e.key)) e.preventDefault();

    const area = $('#read-area');
    switch (e.key) {
      case '/':
        setFilesOpen(true);
        if (document.body.classList.contains('empty-workspace')) focusControl($('#btn-open-side'));
        else $('#tree-filter').focus();
        break;
      case '?': showOverlay($('#help-overlay')); break;
      case 'e': setEditing(!state.editing); break;
      case 't': cycleTheme(); break;
      case 'w': toggleFitWidth(); break;
      case 'b': toggleSidebar(); break;
      case 'o': toggleOutline(); break;
      case 'j': area.scrollBy({ top: 90 }); break;
      case 'k': area.scrollBy({ top: -90 }); break;
      case 'g': area.scrollTop = 0; updateSpy(); break;
      case 'G': area.scrollTop = area.scrollHeight; updateSpy(); break;
      case '+': case '=': adjustReadingStep('fontSize', 1); break;
      case '-': case '_': adjustReadingStep('fontSize', -1); break;
      case 'n': stepFile(1); break;
      case 'p': stepFile(-1); break;
      default: break;
    }
  }

  function stepFile(delta) {
    const files = allFiles();
    if (!state.doc || !files.length) return;
    const i = files.indexOf(state.doc.path);
    const next = files[(i + delta + files.length) % files.length];
    if (next) openDoc(next);
  }

  function parseHash() {
    const h = location.hash || '';
    if (!h.startsWith('#/')) return { path: '', anchor: h.length > 1 ? safeDecode(h.slice(1)) : '', isDir: false };
    const [p, a] = h.slice(2).split('#');
    const rawPath = p ? safeDecode(p) : '';
    const isDir = rawPath.endsWith('/');
    return { path: isDir ? rawPath.replace(/\/+$/, '') : rawPath, anchor: a ? safeDecode(a) : '', isDir };
  }

  function scrollToAnchor(anchor) {
    if (!anchor) return;
    const doc = state.doc;
    state.mermaidRenderPromise.finally(() => requestAnimationFrame(() => {
      if (state.doc !== doc) return;
      const el = findAnchor($('#content'), anchor);
      if (!el) return;
      for (let details = el.closest('details'); details; details = details.parentElement?.closest('details')) {
        details.open = true;
      }
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      el.scrollIntoView({ behavior, block: 'start' });
    }));
  }

  async function routeFromHash() {
    const { path, anchor, isDir } = parseHash();
    if (!path && !anchor) { await showHome({ push: false }); return; }
    if ((state.dirty || state.savePromise) && path && state.doc && state.doc.path !== path) {
      if (!(await saveDoc({ silent: true })) &&
          !confirm('当前文件仍有未保存的修改。确定要放弃并切换吗？')) {
        history.replaceState(null, '', docHash(state.doc.path));   // 把 URL 还原，保持界面一致
        return;
      }
    }
    if (isDir) {
      focusDirInTree(path);
      return;
    }
    if (path && (!state.doc || state.doc.path !== path)) {
      if (await openDoc(path, { push: false, force: true, anchor })) return;
      if (state.doc) history.replaceState(null, '', docHash(state.doc.path));
      return;
    }
    scrollToAnchor(anchor);
  }

  /* ------------------------------------------------------------------ */
  /* 启动                                                                */
  /* ------------------------------------------------------------------ */
  async function init() {
    document.body.classList.toggle('native-app', NATIVE);
    document.documentElement.classList.toggle('native-app', NATIVE);
    window.mdreadNativeFullscreen(window.__mdreadNativeFullscreen === true);
    if (!NATIVE) {
      for (const id of ['#btn-open', '#btn-open-side']) {
        const button = $(id);
        button.title = '打开文件或文件夹';
        button.setAttribute('aria-label', '打开文件或文件夹');
      }
    }
    loadSettings();
    setupMarked();
    buildReadingControls();
    applySettings();
    updatePaneButtons();
    bindEvents();

    try {
      state.cfg = await api('/api/config');
      if (STATIC) {
        state.settings.autoReload = false;
        $('#opt-autoreload').closest('label').hidden = true;
        $('#opt-autoreload').disabled = true;
        try { window.opener = null; } catch { /* optional browser hardening */ }
      }
    } catch {
      toast('无法连接到 mdread 服务端');
      return;
    }
    const version = $('#settings-version');
    if (version) version.textContent = state.cfg.version ? `mdread ${state.cfg.version}` : 'mdread';
    try {
      if (STATIC) throw new Error('document history disabled on Pages');
      const recent = JSON.parse(localStorage.getItem(`${LSK.recent}:${workspaceKey()}`) || '[]');
      state.recent = Array.isArray(recent) ? recent.filter((p) => typeof p === 'string').slice(0, 10) : [];
      const positions = JSON.parse(localStorage.getItem(`mdread:positions:${workspaceKey()}`) || '{}');
      state.positions = positions && typeof positions === 'object' ? positions : {};
    } catch { state.recent = []; state.positions = {}; }
    restoreComposerDraft();
    reportDirty();

    let hadVirtualSession = false;
    try { hadVirtualSession = !STATIC && !!sessionStorage.getItem(VIRTUAL_SESSION_KEY); } catch { /* 浏览器禁用会话存储 */ }
    try { if (!ANDROID) await restoreVirtualWorkspace(); }
    catch (err) { console.warn('[mdread] 恢复临时文件失败：', err); }
    if (hadVirtualSession && !state.virtualFiles && state.cfg.empty) {
      history.replaceState(null, '', location.pathname);
      toast('临时文件已失效，请重新选择文件或文件夹', 4000);
    }

    try {
      await loadRoot();
      await refreshIndex();
    } catch (err) {
      toast(`目录读取失败：${err.message}`);
    }
    if (state.virtualFiles && $('#tree').children.length === 1) {
      const rootDir = $('#tree > li[data-dir="1"]');
      if (rootDir) $('.node', rootDir).click();
    }
    showFileBrowser();

    const { path: hashPath, anchor: hashAnchor, isDir: hashIsDir } = parseHash();
    let openedHash = false;
    if (hashPath && state.cfg.empty && !state.virtualFiles) {
      history.replaceState(null, '', location.pathname);
      toast('这个临时文件无法恢复，请重新选择文件或文件夹', 4000);
    } else if (hashPath && hashIsDir) {
      await focusDirInTree(hashPath);
    } else if (hashPath) {
      openedHash = await openDoc(hashPath, { force: true, push: false });
      if (openedHash) scrollToAnchor(hashAnchor);
    } else if (allFiles().length === 1) {
      await openDoc(allFiles()[0], { force: true });
    } else {
      const last = state.recent.find((p) => allFiles().includes(p));
      if (last) await openDoc(last, { force: true });
    }
    if (openedHash && new URLSearchParams(location.search).get('edit') === '1') {
      const params = new URLSearchParams(location.search);
      state.doc.editorSelection = ['start', 'end', 'scroll'].map(k => Math.max(0, Number(params.get(k)) || 0));
      history.replaceState(null, '', location.pathname + location.hash);
      setEditing(true);
    }
    if (!state.doc) {
      await showComposer({ push: false, focus: !ANDROID });
      if (state.composer.restored) toast('已恢复上次未保存的新文档', 2600);
      if (ANDROID && !state.composer.restored && state.cfg && !state.cfg.empty && !state.cfg.singleFile) setFilesOpen(true);
    }

    // 主题跟随系统时的首屏闪烁已由 CSS 变量切换避免
    setInterval(watchTick, 1400);
    setInterval(refreshTreeTick, 3000);
    updateSpy();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
