/**
 * Public same-origin image proxy for opportunity (and similar) hotlinked covers.
 * External hosts (Franchise Local, etc.) increasingly challenge browser fetches;
 * serving via our origin keeps cards reliable. Responses are CDN-cacheable.
 *
 * GET /api/public-image?url=
 */
const { setCors } = require('./_lib/auth');
const { wrapHandler } = require('./_lib/sentry');
const { enforceRateLimit } = require('./_lib/rate-limit');
const { assertUrlSafeForServerFetch, imageFetchHeadersForUrl } = require('./_lib/safe-url-fetch');

const MAX_BYTES = 2.5 * 1024 * 1024;

/** Hosts we hotlink today that are flaky under browser bot / hotlink protection. */
const ALLOWED_HOSTS = new Set([
  'www.franchiselocal.co.uk',
  'franchiselocal.co.uk',
  'www.franchiseinfo.co.uk',
  'franchiseinfo.co.uk',
  'www.franchise-uk.co.uk',
  'franchise-uk.co.uk',
]);

function parseUrlParam(req) {
  try {
    const full = new URL(req.url || '/', 'http://localhost');
    return String(full.searchParams.get('url') || '').trim();
  } catch {
    return String(req.query?.url || '').trim();
  }
}

function hostAllowed(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  return ALLOWED_HOSTS.has(host);
}

module.exports = wrapHandler(async function handler(req, res) {
  setCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'method_not_allowed' }));
  }

  const limited = enforceRateLimit(req, res, 'public_image', {
    max: 180,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    res.statusCode = 429;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'rate_limited' }));
  }

  const raw = parseUrlParam(req);
  if (!raw) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'missing_url' }));
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'invalid_url' }));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'invalid_protocol' }));
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  if (!hostAllowed(parsed.hostname)) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'host_not_allowed' }));
  }

  try {
    const headers = imageFetchHeadersForUrl(parsed.toString());
    // Prefer original JPEG/PNG when the CDN negotiates WebP — avoids
    // extension/MIME mismatches some browsers treat as broken images.
    headers.Accept = 'image/jpeg,image/png,image/gif,image/webp,image/*,*/*;q=0.8';

    const { response: upstream } = await assertUrlSafeForServerFetch(parsed.toString(), {
      preferHttps: true,
      maxRedirects: 5,
      headers,
    });
    if (!upstream.ok) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'fetch_failed', status: upstream.status }));
    }

    const contentType = String(upstream.headers.get('content-type') || 'image/jpeg')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!/^image\//i.test(contentType) && contentType !== 'application/octet-stream') {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'not_an_image', contentType }));
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (!buf.length) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'empty_image' }));
    }
    if (buf.length > MAX_BYTES) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'too_large' }));
    }

    res.statusCode = 200;
    res.setHeader(
      'Content-Type',
      /^image\//i.test(contentType) ? contentType : 'image/jpeg'
    );
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end(buf);
  } catch (err) {
    if (err && err.code === 'ssrf_blocked') {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'url_not_allowed' }));
    }
    if (err && (err.code === 'invalid_url' || err.code === 'invalid_protocol')) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: err.code }));
    }
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(
      JSON.stringify({
        error: 'image_proxy_failed',
        message: err && err.message ? err.message : 'failed',
      })
    );
  }
});
