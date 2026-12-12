(function attachCtiApi(global) {
  'use strict';

  let onAuthRequiredHandler = null;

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

    const res = await fetch(apiPath, {
      method,
      headers,
      credentials: 'same-origin',
      signal: opts.signal,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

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
        onAuthRequiredHandler(err);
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
