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

    syncAttributes(target, source);
    if (target.hasAttribute('data-morph-skip')) {
      syncFormElementState(target, source);
      return;
    }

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

    const scrollTarget = opts.scrollContainer || container.closest('.modal-body') || container;
    const savedScrollTop = scrollTarget ? scrollTarget.scrollTop : 0;

    if (container.childNodes.length === 0) {
      container.appendChild(tpl.content.cloneNode(true));
      return;
    }

    morphChildren(container, tpl.content);

    if (scrollTarget && typeof savedScrollTop === 'number') {
      scrollTarget.scrollTop = savedScrollTop;
    }
  }

  global.CTI_DOM = {
    morphHtml,
    morphChildren
  };
})(window);
