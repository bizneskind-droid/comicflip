// Minimal Node 22+ self-hostable CORS proxy for ComicFlip v2 Web BYOK.
// Usage: PROXY_TOKEN=secret ALLOWED_HOSTS=api.openai.com,api.anthropic.com node server.mjs

import http from 'node:http';
import worker from './worker.mjs';

const PORT = Number(process.env.PORT || 8787);
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const ENV = {
  PROXY_TOKEN: process.env.PROXY_TOKEN || '',
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || '*',
  ALLOWED_HOSTS: process.env.ALLOWED_HOSTS || '',
};

const server = http.createServer(async (req, res) => {
  try {
    const method = req.method || 'GET';
    const chunks = [];
    if (method === 'POST') {
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > MAX_BODY_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Request body too large' }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      }
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }
    const request = new Request(`http://localhost:${PORT}${req.url || '/'}`, {
      method,
      headers,
      body: method === 'POST' ? Buffer.concat(chunks) : undefined,
    });
    const response = await worker.fetch(request, ENV);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Proxy error' }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`ComicFlip CORS proxy listening on http://127.0.0.1:${PORT}`);
});
