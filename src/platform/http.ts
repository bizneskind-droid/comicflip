import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { ComicFlipError } from '../core/errors';
import type { HttpRequestOptions, HttpResponse, HttpTransport } from '../core/types';

export interface HttpTransportConfig {
  getCorsProxyUrl?: () => string | undefined;
  getProxyToken?: () => string | undefined;
  defaultTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

function normalizeHeaders(raw: Record<string, string> | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k.toLowerCase()] = String(v);
  }
  return out;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function toResponseBody(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data === null || data === undefined) return '';
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}

export function createHttpTransport(config: HttpTransportConfig = {}): HttpTransport {
  const defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async request(options: HttpRequestOptions): Promise<HttpResponse> {
      if (options.signal?.aborted) {
        throw new ComicFlipError('AI_ABORTED', 'Request aborted before start');
      }

      const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
      const proxyUrl = options.useProxy ? config.getCorsProxyUrl?.()?.trim() : undefined;
      const headers: Record<string, string> = { ...(options.headers ?? {}) };

      let targetUrl = options.url;
      if (proxyUrl && !Capacitor.isNativePlatform()) {
        targetUrl = proxyUrl;
        headers['X-Target-URL'] = options.url;
        const token = config.getProxyToken?.()?.trim();
        if (token) {
          headers['X-Proxy-Token'] = token;
        }
      }

      if (Capacitor.isNativePlatform()) {
        const controller = { cancelled: false };
        let timer: ReturnType<typeof setTimeout> | undefined;
        let onAbort: (() => void) | undefined;

        const nativeCall = CapacitorHttp.request({
          url: options.url,
          method: options.method,
          headers,
          data: options.body,
          connectTimeout: timeoutMs,
          readTimeout: timeoutMs,
          responseType: 'text',
        });

        try {
          const res = await new Promise<Awaited<typeof nativeCall>>((resolve, reject) => {
            timer = setTimeout(() => {
              controller.cancelled = true;
              reject(new ComicFlipError('HTTP_TIMEOUT', `Request timed out after ${timeoutMs}ms`));
            }, timeoutMs);

            if (options.signal) {
              onAbort = () => {
                controller.cancelled = true;
                reject(new ComicFlipError('AI_ABORTED', 'Request aborted'));
              };
              options.signal.addEventListener('abort', onAbort, { once: true });
            }

            nativeCall.then(
              (r) => {
                if (!controller.cancelled) resolve(r);
              },
              (e: unknown) => {
                if (!controller.cancelled) reject(e);
              },
            );
          });

          return {
            status: res.status,
            body: toResponseBody(res.data),
            headers: normalizeHeaders(res.headers),
          };
        } catch (err) {
          if (err instanceof ComicFlipError) throw err;
          throw new ComicFlipError(
            'HTTP_NETWORK_ERROR',
            err instanceof Error ? err.message : 'Native HTTP request failed',
          );
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          if (options.signal && onAbort) {
            options.signal.removeEventListener('abort', onAbort);
          }
        }
      }

      const abortController = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        abortController.abort();
      }, timeoutMs);

      const onExternalAbort = () => abortController.abort();
      options.signal?.addEventListener('abort', onExternalAbort, { once: true });

      try {
        const res = await fetch(targetUrl, {
          method: options.method,
          headers,
          body: options.method === 'POST' ? options.body : undefined,
          signal: abortController.signal,
        });

        const body = await res.text();
        const resHeaders: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          resHeaders[key.toLowerCase()] = value;
        });

        return { status: res.status, body, headers: resHeaders };
      } catch (err) {
        if (timedOut) {
          throw new ComicFlipError('HTTP_TIMEOUT', `Request timed out after ${timeoutMs}ms`);
        }
        if (options.signal?.aborted || isAbortError(err)) {
          throw new ComicFlipError('AI_ABORTED', 'Request aborted');
        }
        // Web fetch throws TypeError on both CORS failures and offline/DNS errors.
        if (err instanceof TypeError) {
          throw new ComicFlipError(
            proxyUrl ? 'HTTP_NETWORK_ERROR' : 'HTTP_CORS_BLOCKED',
            err.message || 'Network or CORS error',
          );
        }
        throw new ComicFlipError(
          'HTTP_NETWORK_ERROR',
          err instanceof Error ? err.message : 'HTTP request failed',
        );
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}
