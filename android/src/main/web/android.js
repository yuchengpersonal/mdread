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
    const button = element.closest('#btn-export, #btn-export-side');
    if (button && !button.disabled) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (button.id === 'btn-export-side') window.mdreadAndroidBack();
      void printDocument(button);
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
    const closeImage = document.querySelector('#btn-close-diagram').cloneNode(true);
    closeImage.id = 'btn-close-image';
    closeImage.setAttribute('aria-label', '关闭图片预览');
    document.querySelector('#lightbox').prepend(closeImage);
    document.querySelector('#lightbox-img').addEventListener('click', event => event.stopPropagation());
    document.querySelector('#find-input').enterKeyHint = 'search';
    document.querySelector('#crumb-rename').enterKeyHint = 'done';
    const exportButton = document.createElement('button');
    exportButton.id = 'btn-export-side';
    exportButton.type = 'button';
    exportButton.className = 'text-btn';
    exportButton.textContent = '导出 PDF';
    document.querySelector('.side-foot').append(exportButton);
    const toolbarExport = document.querySelector('#btn-export');
    const syncExport = () => { exportButton.disabled = toolbarExport.disabled; };
    new MutationObserver(syncExport).observe(toolbarExport, { attributes: true, attributeFilter: ['disabled'] });
    syncExport();

    new MutationObserver(updateBars).observe(html, { attributes: true, attributeFilter: ['data-theme', 'data-scheme'] });
    updateBars();
    resizeDiagram();


  });
})();
