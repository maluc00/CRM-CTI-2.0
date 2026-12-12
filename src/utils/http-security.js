'use strict';

const zlib = require('node:zlib');

const MAX_GZIP_BUFFER_BYTES = 5 * 1024 * 1024;
const MIN_GZIP_BYTES = 1024;
const COMPRESSIBLE_RE = /^(text\/|application\/json|application\/javascript|application\/manifest\+json|image\/svg\+xml)/i;

// CSP 100% offline-first: sem fontes ou scripts externos
const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' ws:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'"
].join('; ');

function securityHeadersMiddleware(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', CSP_POLICY);
  next();
}

function toBuffer(chunk, encoding) {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === 'string') {
    return Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8');
  }
  return Buffer.from(chunk);
}

function isResponseCompressible(res) {
  if (res.headersSent) return false;
  if (res.getHeader('content-encoding')) return false;
  if (res.statusCode < 200 || res.statusCode >= 300 || res.statusCode === 204) return false;
  const contentType = String(res.getHeader('content-type') || '');
  return COMPRESSIBLE_RE.test(contentType);
}

function gzipCompressionMiddleware(req, res, next) {
  if (req.method === 'HEAD' || req.headers.range) {
    return next();
  }
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) {
    return next();
  }

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const chunks = [];
  let totalBytes = 0;
  let compressible = null;

  function bypassBuffering() {
    compressible = false;
    res.write = origWrite;
    res.end = origEnd;
    for (const prev of chunks) {
      origWrite(prev);
    }
    chunks.length = 0;
  }

  res.write = function wrappedWrite(chunk, encoding, callback) {
    const cb = typeof encoding === 'function' ? encoding : callback;
    if (compressible === null) compressible = isResponseCompressible(res);
    if (!compressible) {
      bypassBuffering();
      return origWrite(chunk, encoding, callback);
    }
    if (chunk !== undefined && chunk !== null) {
      const buf = toBuffer(chunk, encoding);
      totalBytes += buf.length;
      if (totalBytes > MAX_GZIP_BUFFER_BYTES) {
        bypassBuffering();
        return origWrite(buf, cb);
      }
      chunks.push(buf);
    }
    if (typeof cb === 'function') cb();
    return true;
  };

  res.end = function wrappedEnd(chunk, encoding, callback) {
    const cb = typeof chunk === 'function' ? chunk : (typeof encoding === 'function' ? encoding : callback);
    if (compressible === null) compressible = isResponseCompressible(res);
    if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
      const buf = toBuffer(chunk, encoding);
      totalBytes += buf.length;
      if (!compressible || totalBytes > MAX_GZIP_BUFFER_BYTES) {
        bypassBuffering();
        return origEnd(buf, cb);
      }
      chunks.push(buf);
    } else if (!compressible) {
      bypassBuffering();
      return origEnd(cb);
    }

    res.write = origWrite;
    res.end = origEnd;
    const fullBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    chunks.length = 0;

    if (fullBuf.length < MIN_GZIP_BYTES || res.headersSent) {
      return origEnd(fullBuf.length > 0 ? fullBuf : undefined, cb);
    }

    zlib.gzip(fullBuf, (err, gzBuf) => {
      if (res.writableEnded) return;
      if (err || res.headersSent) {
        origEnd(fullBuf, cb);
        return;
      }
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', gzBuf.length);
      origEnd(gzBuf, cb);
    });
    return res;
  };

  return next();
}

module.exports = {
  CSP_POLICY,
  securityHeadersMiddleware,
  gzipCompressionMiddleware
};
