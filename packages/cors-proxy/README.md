# ComicFlip CORS Proxy

Optional lightweight CORS proxy for Web BYOK providers whose endpoints do not send permissive CORS headers.

Android builds use `CapacitorHttp` directly and do **not** need this proxy.

## Protocol

- Client sends `GET` or `POST` to the proxy URL with header `X-Target-URL: https://...`.
- Optional auth: if `PROXY_TOKEN` is configured, client must send `X-Proxy-Token: <token>`.
- Security: only `https:` targets are allowed; private, loopback, link-local, and `.local`/`.internal` hostnames are blocked (SSRF protection).

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| `PROXY_TOKEN` | Optional shared secret checked via `X-Proxy-Token` | *(empty — disabled)* |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins | `*` |
| `ALLOWED_HOSTS` | Comma-separated allowed target hostnames (recommended) | *(all public HTTPS)* |
| `PORT` | Listen port for `server.mjs` | `8787` |

## Run with Node 22+

```bash
PROXY_TOKEN=change-me \
ALLOWED_HOSTS=api.openai.com,api.anthropic.com,api.deepseek.com \
node packages/cors-proxy/server.mjs
```

## Deploy to Cloudflare Workers

Use `worker.mjs` as your Worker entrypoint and configure `PROXY_TOKEN`, `ALLOWED_ORIGINS`, and `ALLOWED_HOSTS` as Worker secrets/vars.
