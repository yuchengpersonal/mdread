/* Find page boundaries in the laid-out export document before WebKit captures it. */
(() => {
  'use strict';
  function pageEnds(height, pageHeight, intervals) {
    const ends = [];
    let start = 0;
    while (start < height) {
      const limit = Math.min(height, start + pageHeight);
      let end = limit;
      // Move backwards until no reasonably sized block/line crosses the boundary.
      // Oversized blocks still make progress and are split at their line boundaries.
      for (;;) {
        let next = end;
        for (const [top, bottom] of intervals) {
          if (bottom - top <= pageHeight && top > start + 32 && top < end && bottom > end) {
            next = Math.min(next, top);
          }
        }
        if (next === end) break;
        end = next;
      }
      if (end <= start) end = limit;
      ends.push(end);
      start = end;
    }
    return ends;
  }

  window.mdreadExportPageEnds = (height, pageHeight) => {
    const root = document.querySelector('#content');
    const intervals = [];
    const add = (rect, padding = 2) => {
      if (rect.width && rect.height) intervals.push([
        Math.max(0, Math.round(rect.top + window.scrollY) - padding),
        Math.round(rect.bottom + window.scrollY) + padding,
      ]);
    };
    if (root) {
      root.querySelectorAll('p,h1,h2,h3,h4,h5,h6,pre,tr,blockquote,.callout,.mermaid-block,img,details').forEach((el) => {
        const rect = el.getBoundingClientRect();
        // Adjacent rows share a boundary. Padding both creates an overlap
        // that can push the page break back through every preceding row.
        add(rect, el.tagName === 'TR' ? 0 : 2);
        if (/^H[1-6]$/.test(el.tagName) && el.nextElementSibling) {
          const next = el.nextElementSibling.getBoundingClientRect();
          if (next.height) add({ ...rect.toJSON(), bottom: next.top + Math.min(28, next.height),
            height: next.top + Math.min(28, next.height) - rect.top });
        }
      });
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) add(rect);
      }
    }
    return pageEnds(height, pageHeight, intervals);
  };
  // Pure boundary calculation is also exercised by the development regression suite.
  if (typeof module !== 'undefined') module.exports = pageEnds;
})();
