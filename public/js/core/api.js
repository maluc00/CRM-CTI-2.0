(function attachCtiApi(global) {
  'use strict';

  let onAuthRequiredHandler = null;
  let lastAuthRequiredAt = 0;

  function setOnAuthRequired(fn) {
    onAuthRequiredHandler = typeof fn === 'function' ? fn : null;
  }

  function newIdempotencyKey(prefix = 'cti') {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return `${prefix}-${global.crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  async function request(method, apiPath, body = undefined, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts.idempotencyKey) {
      headers['x-idempotency-key'] = opts.idempotencyKey;
    }

    const timeoutMs = opts.timeoutMs === undefined ? 15000 : Number(opts.timeoutMs);
    const controller = new AbortController();
    let timedOut = false;
    let timeoutId = null;
    const onExternalAbort = () => controller.abort();

    if (opts.signal) {
      if (opts.signal.aborted) {
        controller.abort();
      } else {
        opts.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    if (timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }

    let res;
    try {
      res = await fetch(apiPath, {
        method,
        headers,
        credentials: 'same-origin',
        signal: controller.signal,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (fetchErr) {
      if (timedOut) {
        const tErr = new Error('Tempo limite esgotado. Verifique a conexão com o servidor.');
        tErr.name = 'AbortError';
        tErr.isAbort = true;
        tErr.isTimeout = true;
        throw tErr;
      }
      if (fetchErr && fetchErr.name === 'AbortError') {
        fetchErr.isAbort = true;
        throw fetchErr;
      }
      if (fetchErr instanceof TypeError || (fetchErr && fetchErr.name === 'TypeError')) {
        const nErr = new Error('Sem conexão com o servidor. Verifique o Wi-Fi da oficina.');
        nErr.isNetworkError = true;
        nErr.cause = fetchErr;
        throw nErr;
      }
      throw fetchErr;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_err) {
      data = { error: text || 'Resposta invalida do servidor.' };
    }

    if (!res.ok) {
      const err = new Error((data && data.error) || `Erro HTTP ${res.status}`);
      err.status = res.status;
      err.code = data && data.code ? data.code : '';
      err.payload = data;
      if (res.status === 401 && !opts.skipAuthHook && onAuthRequiredHandler) {
        const now = Date.now();
        if (now - lastAuthRequiredAt > 1500) {
          lastAuthRequiredAt = now;
          onAuthRequiredHandler(err);
        }
      }
      throw err;
    }
    return data;
  }

  global.CTI_API = {
    request,
    newIdempotencyKey,
    setOnAuthRequired,
    get: (path, opts) => request('GET', path, undefined, opts),
    post: (path, body, opts) => request('POST', path, body, opts),
    put: (path, body, opts) => request('PUT', path, body, opts),
    del: (path, opts) => request('DELETE', path, undefined, opts)
  };
})(window);
