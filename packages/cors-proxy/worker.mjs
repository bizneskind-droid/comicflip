// Self-hostable Cloudflare Worker CORS proxy for ComicFlip v2 Web BYOK.
// Env vars (optional):
//   PROXY_TOKEN      - if set, clients must send X-Proxy-Token: <token>
//   ALLOWED_ORIGINS  - comma-separated CORS origins (default: "*")
//   ALLOWED_HOSTS    - comma-separated target hostnames allowlist (recommended in production)

const FORWARDED_HEADERS = [
  'authorization',
  'content-type',
  'x-api-key',
  'anthropic-version',
  'anthropic-dangerous-direct-browser-access',
  'http-referer',
  'x-title',
];

function isBlockedHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '[::1]' || h === '::1') return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '*';
  const rawAllowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
  const allowOrigin = rawAllowed.includes('*')
    ? '*'
    : rawAllowed.includes(origin)
      ? origin
      : rawAllowed[0] || '';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Target-URL, X-Proxy-Token, x-api-key, anthropic-version, anthropic-dangerous-direct-browser-access, HTTP-Referer, X-Title',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonError(status, message, headers) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return jsonError(405, 'Method not allowed', cors);
    }

    if (env.PROXY_TOKEN) {
      const provided = request.headers.get('x-proxy-token') || '';
      if (provided !== env.PROXY_TOKEN) {
        return jsonError(401, 'Unauthorized proxy token', cors);
      }
    }

    const rawTarget = request.headers.get('x-target-url');
    if (!rawTarget) {
      return jsonError(400, 'Missing X-Target-URL header', cors);
    }

    let target;
    try {
      target = new URL(rawTarget);
    } catch {
      return jsonError(400, 'Invalid X-Target-URL', cors);
    }

    if (target.protocol !== 'https:') {
      return jsonError(403, 'Only HTTPS targets are allowed', cors);
    }
    if (isBlockedHost(target.hostname)) {
      return jsonError(403, 'Target host is blocked', cors);
    }
    if (env.ALLOWED_HOSTS) {
      const allowed = env.ALLOWED_HOSTS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (allowed.length && !allowed.includes(target.hostname.toLowerCase())) {
        return jsonError(403, 'Target host is not in ALLOWED_HOSTS', cors);
      }
    }

    const outHeaders = new Headers();
    for (const name of FORWARDED_HEADERS) {
      const val = request.headers.get(name);
      if (val) outHeaders.set(name, val);
    }

    const upstream = await fetch(target.toString(), {
      method: request.method,
      headers: outHeaders,
      body: request.method === 'POST' ? await request.text() : undefined,
    });

    const respHeaders = new Headers(cors);
    const contentType = upstream.headers.get('content-type');
    if (contentType) respHeaders.set('Content-Type', contentType);

    return new Response(upstream.body, {
      status: upstream.status,
      headers: respHeaders,
    });
  },
};
