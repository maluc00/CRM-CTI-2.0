(function attachCtiDomMorph(global) {
  'use strict';

  function syncFormElementState(target, source) {
    const tag = target.tagName;
    if (tag === 'INPUT') {
      const type = (target.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        target.checked = source.checked;
      } else if (type !== 'file' && document.activeElement !== target) {
        const nextVal = source.getAttribute('value') ?? source.value ?? '';
        if (target.value !== nextVal) target.value = nextVal;
      }
      target.disabled = source.disabled;
      return;
    }
    if (tag === 'TEXTAREA') {
      if (document.activeElement !== target) {
        const nextVal = source.value ?? source.textContent ?? '';
        if (target.value !== nextVal) target.value = nextVal;
      }
      target.disabled = source.disabled;
      return;
    }
    if (tag === 'SELECT') {
      if (document.activeElement !== target) {
        target.value = source.value;
      }
      target.disabled = source.disabled;
      return;
    }
    if (tag === 'OPTION') {
      target.selected = source.selected;
    }
  }

  function syncAttributes(target, source) {
    const srcAttrs = source.attributes;
    const tgtAttrs = target.attributes;
    for (let i = tgtAttrs.length - 1; i >= 0; i -= 1) {
      const name = tgtAttrs[i].name;
      if (!source.hasAttribute(name)) {
        target.removeAttribute(name);
      }
    }
    for (let i = 0; i < srcAttrs.length; i += 1) {
      const { name, value } = srcAttrs[i];
      if (target.tagName === 'INPUT' && name === 'value' && document.activeElement === target) {
        continue;
      }
      if (target.getAttribute(name) !== value) {
        target.setAttribute(name, value);
      }
    }
  }

  function getNodeKey(node) {
    if (!node || node.nodeType !== 1) return '';
    return node.getAttribute('data-morph-key') || node.id || '';
  }

  function morphNode(target, source) {
    if (target.nodeType !== source.nodeType || target.nodeName !== source.nodeName) {
      const cloned = source.cloneNode(true);
      target.replaceWith(cloned);
      return;
    }

    if (target.nodeType === 3 || target.nodeType === 8) {
      if (target.nodeValue !== source.nodeValue) {
        target.nodeValue = source.nodeValue;
      }
      return;
    }

    if (target.nodeType !== 1) return;

    if (target.hasAttribute('data-morph-skip')) return;
    if (target.tagName === 'TEXTAREA' && document.activeElement === target) {
      syncAttributes(target, source);
      target.disabled = source.disabled;
      return;
    }

    syncAttributes(target, source);

    morphChildren(target, source);
    syncFormElementState(target, source);
  }

  function morphChildren(targetParent, sourceParent) {
    const srcChildren = Array.from(sourceParent.childNodes);
    const keyedOld = new Map();
    for (const child of Array.from(targetParent.childNodes)) {
      const k = getNodeKey(child);
      if (k) keyedOld.set(k, child);
    }

    let cursor = targetParent.firstChild;
    for (const srcChild of srcChildren) {
      if (srcChild.nodeType === 3 && !srcChild.nodeValue.trim()) continue;
      while (cursor && cursor.nodeType === 3 && !cursor.nodeValue.trim()) {
        const empty = cursor;
        cursor = cursor.nextSibling;
        targetParent.removeChild(empty);
      }
      const srcKey = getNodeKey(srcChild);
      let match = null;

      if (srcKey && keyedOld.has(srcKey)) {
        match = keyedOld.get(srcKey);
        keyedOld.delete(srcKey);
        if (match !== cursor) {
          targetParent.insertBefore(match, cursor);
        }
      } else if (cursor) {
        const cursorKey = getNodeKey(cursor);
        if (!cursorKey && cursor.nodeType === srcChild.nodeType && cursor.nodeName === srcChild.nodeName) {
          match = cursor;
        }
      }

      if (match) {
        const nextCursor = match.nextSibling;
        morphNode(match, srcChild);
        cursor = nextCursor;
      } else {
        const inserted = srcChild.cloneNode(true);
        targetParent.insertBefore(inserted, cursor);
      }
    }

    while (cursor) {
      const toRemove = cursor;
      cursor = cursor.nextSibling;
      targetParent.removeChild(toRemove);
    }
  }

  function morphHtml(container, html, opts = {}) {
    if (!container) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '').trim();

    if (container.childNodes.length === 0) {
      container.appendChild(tpl.content.cloneNode(true));
      return;
    }

    const active = document.activeElement;
    let prevActive = null;
    let selStart = null;
    let selEnd = null;
    if (active && active !== container && container.contains(active)) {
      prevActive = active;
      if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') {
        try {
          if (typeof active.selectionStart === 'number' && typeof active.selectionEnd === 'number') {
            selStart = active.selectionStart;
            selEnd = active.selectionEnd;
          }
        } catch (_err) {}
      }
    }

    const scrollTarget = opts.scrollContainer || container.closest?.('.modal-body') || container;
    const savedScrollTop = scrollTarget && typeof scrollTarget.scrollTop === 'number' ? scrollTarget.scrollTop : null;
    const savedScrollLeft = scrollTarget && typeof scrollTarget.scrollLeft === 'number' ? scrollTarget.scrollLeft : null;

    const preservedScrolls = new Map();
    if (typeof container.querySelectorAll === 'function') {
      for (const el of container.querySelectorAll('[data-preserve-scroll]')) {
        const key = getNodeKey(el);
        if (key) {
          preservedScrolls.set(key, {
            top: typeof el.scrollTop === 'number' ? el.scrollTop : 0,
            left: typeof el.scrollLeft === 'number' ? el.scrollLeft : 0
          });
        }
      }
    }

    morphChildren(container, tpl.content);

    if (scrollTarget) {
      if (savedScrollTop !== null) scrollTarget.scrollTop = savedScrollTop;
      if (savedScrollLeft !== null) scrollTarget.scrollLeft = savedScrollLeft;
    }

    if (preservedScrolls.size > 0 && typeof container.querySelectorAll === 'function') {
      for (const el of container.querySelectorAll('[data-preserve-scroll]')) {
        const key = getNodeKey(el);
        const saved = key ? preservedScrolls.get(key) : null;
        if (saved) {
          el.scrollTop = saved.top;
          el.scrollLeft = saved.left;
        }
      }
    }

    if (prevActive && document.contains(prevActive) && document.activeElement !== prevActive) {
      try {
        prevActive.focus({ preventScroll: true });
        if (selStart !== null && selEnd !== null && typeof prevActive.setSelectionRange === 'function') {
          prevActive.setSelectionRange(selStart, selEnd);
        }
      } catch (_err) {}
    }
  }

  global.CTI_DOM = {
    morphHtml,
    morphChildren
  };
})(window);
