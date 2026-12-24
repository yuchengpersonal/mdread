// The same catalog and migration are used before first paint and by the reader.
const readingThemes = (() => {
  const catalog = {
    light: [
      { id: 'light', label: '明亮' },
      { id: 'mist', label: '雾青' },
      { id: 'sepia', label: '暖纸' },
      { id: 'sky', label: '晴蓝' },
      { id: 'lavender', label: '薄紫' },
      { id: 'rose', label: '淡玫' },
    ],
    dark: [
      { id: 'dark', label: '石墨' },
      { id: 'midnight', label: '深海' },
      { id: 'pine', label: '松墨' },
      { id: 'plum', label: '暮紫' },
      { id: 'ember', label: '暖夜' },
      { id: 'ink', label: '墨黑' },
    ],
  };
  const modes = [
    { id: 'system', label: '跟随系统' },
    { id: 'light', label: '始终浅色' },
    { id: 'dark', label: '始终深色' },
  ];
  const groups = { light: '浅色主题', dark: '深色主题' };
  const schemeOf = id => Object.keys(catalog).find(scheme => catalog[scheme].some(theme => theme.id === id));
  const keyFor = scheme => scheme === 'dark' ? 'darkTheme' : 'lightTheme';

  function preferences(saved) {
    const source = saved || {};
    const legacy = schemeOf(source.theme);
    const pick = scheme => {
      const id = source[keyFor(scheme)];
      if (schemeOf(id) === scheme) return id;
      return legacy === scheme ? source.theme : catalog[scheme][0].id;
    };
    return {
      appearance: modes.some(mode => mode.id === source.appearance) ? source.appearance : legacy || 'system',
      lightTheme: pick('light'),
      darkTheme: pick('dark'),
    };
  }

  function resolve(settings, systemDark) {
    const scheme = settings.appearance === 'system' ? (systemDark ? 'dark' : 'light') : settings.appearance;
    return { scheme, theme: settings[keyFor(scheme)] };
  }

  return { catalog, modes, groups, schemeOf, keyFor, preferences, resolve };
})();

(() => {
  let saved;
  try { saved = JSON.parse(localStorage.getItem('mdread:settings') || '{}'); } catch { /* Use defaults. */ }
  const { scheme, theme } = readingThemes.resolve(
    readingThemes.preferences(saved), matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.scheme = scheme;
  document.documentElement.dataset.theme = theme;
})();
