(() => {
  const controls = window.MdreadAndroid;
  if (!controls) return;
  const html = document.documentElement;
  let systemBars = '';

  const updateBars = () => {
    const surface = getComputedStyle(html).getPropertyValue('--topbar-bg').trim();
    const dark = html.dataset.scheme === 'dark';
    const next = `${dark}:${surface}`;
    if (next === systemBars) return;
    systemBars = next;
    controls.bars(dark, surface);
  };

  const content = () => document.querySelector('#content');

  const printDocument = async (button) => {
    if (button.getAttribute('aria-busy') === 'true') return;
    const title = document.querySelector('#crumb-name').textContent.replace(/\.[^.]+$/, '');
    let timer;
    button.setAttribute('aria-busy', 'true');
    try {
      const ready = await Promise.race([
        window.mdreadPreparePrint(),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 6000); }),
      ]);
      if (!document.hidden && ready === true) controls.print(title);
      else if (!document.hidden && ready === null) controls.printStillLoading();
    } finally {
      clearTimeout(timer);
      button.removeAttribute('aria-busy');
    }
  };

  document.addEventListener('click', event => {
    const element = event.target;
    if (!(element instanceof Element)) return;
    const button = element.closest('#btn-open, #btn-open-side, #btn-export');
    if (button && !button.disabled) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (button.id === 'btn-export') void printDocument(button);
      else controls.pick();
      return;
    }

    const image = element.closest('#content img');
    // The shared reader opens inline images even when wrapped in a link.
    if (image?.naturalWidth) return;

    const anchor = element.closest('#content a[href][target="_blank"]');
    if (!anchor || event.defaultPrevented) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const url = new URL(anchor.href);
    if (url.origin === location.origin && url.pathname === '/api/asset') {
      window.mdreadOpenImagePreview(url.href, anchor.textContent.trim(), anchor);
    } else if (event.isTrusted) {
      controls.openLink(url.href);
    }
  }, true);

  document.addEventListener('keydown', event => {
    const typing = event.target instanceof Element && event.target.closest('input, textarea, select');
    if ((event.key === 'e' && !typing && !event.metaKey && !event.ctrlKey) ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  window.mdreadAndroidBack = () => {
    const overlay = document.querySelector('#display-popover:not(.hidden), .overlay:not(.hidden), #find-bar:not(.hidden)');
    if (!overlay && !document.body.classList.contains('panel-drawer-open')) return false;
    const focused = document.activeElement || document.body;
    focused.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  };

  const resizeDiagram = () => {
    const canvas = document.querySelector('#diagram-canvas');
    let span = null;
    const gesture = event => {
      if (event.touches.length !== 2) { span = null; return; }
      const [a, b] = event.touches;
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!distance) return;
      if (event.cancelable) event.preventDefault();
      if (span !== null && event.type === 'touchmove') {
        window.mdreadApplyPinchFactor(distance / span, (a.clientX + b.clientX) / 2,
          (a.clientY + b.clientY) / 2);
      }
      span = distance;
    };
    canvas.addEventListener('touchstart', gesture, { passive: false });
    canvas.addEventListener('touchmove', gesture, { passive: false });
    for (const name of ['touchend', 'touchcancel']) {
      canvas.addEventListener(name, () => { span = null; });
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    // The shared reader renders Markdown locally. Tasks inherit its appearance
    // and are exposed as read-only controls on Android.
    const disableTasks = () => content().querySelectorAll('li input[type="checkbox"]:enabled').forEach(task => {
      task.disabled = true;
    });
    new MutationObserver(disableTasks).observe(content(), { subtree: true, childList: true });

    for (const id of ['btn-open', 'btn-open-side']) {
      const button = document.getElementById(id);
      button.title = '打开文件或文件夹';
      button.setAttribute('aria-label', '打开文件或文件夹');
    }
    const closeImage = document.querySelector('#btn-close-diagram').cloneNode(true);
    closeImage.id = 'btn-close-image';
    closeImage.setAttribute('aria-label', '关闭图片预览');
    document.querySelector('#lightbox').prepend(closeImage);
    document.querySelector('#lightbox-img').addEventListener('click', event => event.stopPropagation());
    document.querySelector('#find-input').enterKeyHint = 'search';
    document.querySelector('.welcome-hint').textContent = '选择本机的 Markdown 文件或文件夹。';
    const version = document.querySelector('#settings-version');
    version.textContent = 'mdread Android';

    new MutationObserver(updateBars).observe(html, { attributes: true, attributeFilter: ['data-theme', 'data-scheme'] });
    updateBars();
    resizeDiagram();

    if (new URLSearchParams(location.search).has('browse')) {
      const status = document.querySelector('#index-status');
      const displayFiles = new MutationObserver(() => {
        displayFiles.disconnect();
        requestAnimationFrame(() => {
          if (document.body.classList.contains('no-document') &&
              document.body.classList.contains('sidebar-hidden')) {
            window.mdreadToggleSidebar();
            // Opening automatically should not look like a keyboard action.
            if (document.activeElement.id === 'btn-open-side') document.activeElement.blur();
          }
        });
      });
      displayFiles.observe(status, { childList: true });
    }
  });
})();
