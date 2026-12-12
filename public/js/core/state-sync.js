(function attachCtiStateSync(global) {
  'use strict';

  const listeners = new Set();
  const wsListeners = new Set();
  let ws = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let deferredRefresh = false;

  const state = {
    status: null,
    operator: null,
    activeMode: 'BALCAO',
    gestaoElevated: false,
    settings: {},
    currentRoute: 'atendimento',
    domainFilter: 'ALL',
    sidebarCollapsed: false,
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

  function notify() {
    for (const fn of listeners) fn(state);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function onWsEvent(fn) {
    wsListeners.add(fn);
    return () => wsListeners.delete(fn);
  }

  function setState(patch) {
    Object.assign(state, patch);
    notify();
  }

  function flushDeferredIfIdle() {
    if (!deferredRefresh || isInteractingWithModalOrForm()) return;
    deferredRefresh = false;
    notify();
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
      notify();
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.connectedClients !== undefined) {
          state.connectedClients = Number(msg.connectedClients || 0);
        }
        if (msg.type === 'pong') return;
        for (const fn of wsListeners) fn(msg);
        if (isInteractingWithModalOrForm()) {
          deferredRefresh = true;
        } else {
          notify();
        }
      } catch (_err) {
        // Ignora frames invalidos
      }
    });

    ws.addEventListener('close', () => {
      state.wsConnected = false;
      clearInterval(pingTimer);
      ws = null;
      notify();
      if (state.operator) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectWebSocket, 3500);
      }
    });
  }

  function disconnectWebSocket() {
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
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

  global.CTI_STATE = {
    state,
    setState,
    subscribe,
    onWsEvent,
    isInteractingWithModalOrForm,
    flushDeferredIfIdle,
    connectWebSocket,
    disconnectWebSocket,
    bindScannerCapture
  };
})(window);
