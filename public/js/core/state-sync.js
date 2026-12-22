(function attachCtiStateSync(global) {
  'use strict';

  const listeners = new Set();
  const wsListeners = new Set();
  let ws = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let wsSyncTimer = null;
  let lastWsSyncMsg = null;
  let ignoreWsSyncUntil = 0;
  let deferredRefresh = false;
  let modalObserver = null;

  const state = {
    status: null,
    operator: null,
    activeMode: 'BALCAO',
    gestaoElevated: false,
    settings: {},
    currentRoute: 'atendimento',
    domainFilter: 'ALL',
    sidebarCollapsed: false,
    clientId: null,
    connectedClients: 0,
    wsConnected: false
  };

  function isInteractingWithModalOrForm() {
    if (global.CTI_UI && global.CTI_UI.ModalManager.hasOpen()) return true;
    const active = document.activeElement;
    if (active && active.matches && active.matches('input, select, textarea, [contenteditable="true"]')) {
      return true;
    }
    return Boolean(document.querySelector('[data-dirty-form="true"]'));
  }

  function notify(meta = {}) {
    for (const fn of listeners) fn(state, meta);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function onWsEvent(fn) {
    wsListeners.add(fn);
    return () => wsListeners.delete(fn);
  }

  function setState(patch, meta = { reason: 'state' }) {
    Object.assign(state, patch);
    notify({ ...meta, patch });
  }

  function markLocalAction(ms = 700) {
    ignoreWsSyncUntil = Math.max(ignoreWsSyncUntil, Date.now() + Number(ms || 700));
    clearTimeout(wsSyncTimer);
    wsSyncTimer = null;
    lastWsSyncMsg = null;
  }

  function scheduleWsSyncNotify(msg) {
    lastWsSyncMsg = msg;
    clearTimeout(wsSyncTimer);
    wsSyncTimer = setTimeout(() => {
      const payloadMsg = lastWsSyncMsg;
      wsSyncTimer = null;
      lastWsSyncMsg = null;
      if (Date.now() < ignoreWsSyncUntil) return;
      if (isInteractingWithModalOrForm()) {
        deferredRefresh = true;
        return;
      }
      notify({ reason: 'ws-sync', msg: payloadMsg });
    }, 180);
  }

  function flushDeferredIfIdle() {
    if (!deferredRefresh || isInteractingWithModalOrForm()) return;
    deferredRefresh = false;
    notify({ reason: 'ws-sync' });
  }

  function bindModalCloseObserver() {
    if (modalObserver || typeof global.MutationObserver !== 'function') return;
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;
    modalObserver = new global.MutationObserver(() => {
      if (modalRoot.children.length === 0) {
        setTimeout(flushDeferredIfIdle, 0);
      }
    });
    modalObserver.observe(modalRoot, { childList: true });
  }

  function connectWebSocket() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    if (!state.operator) return;

    const proto = global.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${global.location.host}/ws`;
    try {
      ws = new WebSocket(url);
    } catch (_err) {
      return;
    }

    ws.addEventListener('open', () => {
      state.wsConnected = true;
      clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
      notify({ reason: 'ws-status' });
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'sync:hello' && msg.clientId) state.clientId = msg.clientId;
        if (msg.connectedClients !== undefined) {
          state.connectedClients = Number(msg.connectedClients || 0);
        }
        if (msg.type === 'pong') return;
        for (const fn of wsListeners) fn(msg);
        if (msg.type === 'sync:clients' || msg.type === 'sync:hello') {
          notify({ reason: 'ws-status', msg });
          return;
        }
        if (Date.now() < ignoreWsSyncUntil) return;
        if (isInteractingWithModalOrForm()) {
          deferredRefresh = true;
        } else {
          scheduleWsSyncNotify(msg);
        }
      } catch (_err) {
        // Ignora frames invalidos
      }
    });

    ws.addEventListener('close', () => {
      state.wsConnected = false;
      clearInterval(pingTimer);
      ws = null;
      notify({ reason: 'ws-status' });
      if (state.operator) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectWebSocket, 3500);
      }
    });
  }

  function disconnectWebSocket() {
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
    clearTimeout(wsSyncTimer);
    wsSyncTimer = null;
    lastWsSyncMsg = null;
    if (ws) {
      try { ws.close(); } catch (_err) {}
      ws = null;
    }
    state.wsConnected = false;
  }

  // Captura leitor de codigo de barras/QR USB fora de inputs
  function bindScannerCapture(onScanCode) {
    let buffer = '';
    let lastTs = 0;
    document.addEventListener('keydown', (ev) => {
      const target = ev.target;
      if (target && target.matches && target.matches('input, select, textarea, [contenteditable="true"]')) {
        return;
      }
      const now = Date.now();
      if (now - lastTs > 95) buffer = '';
      lastTs = now;

      if (ev.key === 'Enter' && buffer.length >= 6) {
        const scanned = buffer.trim();
        buffer = '';
        if (/^OS-\d{4}-\d+$/i.test(scanned)) {
          ev.preventDefault();
          if (typeof onScanCode === 'function') onScanCode(scanned.toUpperCase());
        }
        return;
      }
      if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        buffer += ev.key;
      }
    });
  }

  document.addEventListener('focusout', () => setTimeout(flushDeferredIfIdle, 80));
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindModalCloseObserver);
  } else {
    bindModalCloseObserver();
  }

  global.CTI_STATE = {
    state,
    setState,
    subscribe,
    onWsEvent,
    markLocalAction,
    isInteractingWithModalOrForm,
    flushDeferredIfIdle,
    connectWebSocket,
    disconnectWebSocket,
    bindScannerCapture
  };
})(window);
