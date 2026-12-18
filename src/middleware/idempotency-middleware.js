'use strict';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH']);
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 2000;

function createIdempotencyMiddleware(options = {}) {
  const ttlMs = Number(options.ttlMs || DEFAULT_TTL_MS);
  const store = new Map();

  function pruneExpired(now) {
    for (const [key, entry] of store.entries()) {
      if (now - entry.createdAt > ttlMs) {
        store.delete(key);
      }
    }
    while (store.size > MAX_ENTRIES) {
      const oldestKey = store.keys().next().value;
      store.delete(oldestKey);
    }
  }

  return function idempotencyMiddleware(req, res, next) {
    if (!MUTATION_METHODS.has(req.method)) return next();
    const rawKey = req.headers['x-idempotency-key'];
    if (!rawKey || typeof rawKey !== 'string' || !rawKey.trim()) {
      return next();
    }

    const cacheKey = `${req.method}:${req.originalUrl}:${rawKey.trim()}`;
    const now = Date.now();
    pruneExpired(now);

    const existing = store.get(cacheKey);
    if (existing) {
      if (existing.pending) {
        return res.status(409).json({
          error: 'Requisicao duplicada em processamento.',
          code: 'IDEMPOTENCY_IN_FLIGHT'
        });
      }
      res.setHeader('X-Idempotency-Replay', 'true');
      return res.status(existing.statusCode).json(existing.body);
    }

    store.set(cacheKey, { pending: true, createdAt: now });

    const origJson = res.json.bind(res);
    res.json = function wrappedJson(payload) {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        store.set(cacheKey, {
          pending: false,
          statusCode: res.statusCode,
          body: payload,
          createdAt: Date.now()
        });
      } else {
        store.delete(cacheKey);
      }
      return origJson(payload);
    };

    res.on('close', () => {
      const cur = store.get(cacheKey);
      if (cur && cur.pending) {
        store.delete(cacheKey);
      }
    });

    return next();
  };
}

module.exports = {
  createIdempotencyMiddleware
};
