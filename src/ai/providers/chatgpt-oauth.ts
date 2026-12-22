import { ComicFlipError } from '../../core/errors';
import type {
  AIModelInfo,
  AIProviderAdapter,
  ChatGptOAuthPlugin,
  HttpTransport,
  ProviderCapability,
} from '../../core/types';
import {
  buildAssistantPrompt,
  buildCropPrompt,
  buildOcrPrompt,
  buildTextTranslatePrompt,
  buildVisionPagePrompt,
  parseAssistantOutput,
  parseCropOutput,
  parseOcrOutput,
  parsePageTranslationOutput,
  parseTextTranslateOutput,
} from '../prompts';
import { assertHttpOk } from './openai-compat';

export const SIWC_RESOURCE = 'https://api.openai.com/v1';
export const SIWC_ISSUER = 'https://auth.openai.com';
export const SIWC_SCOPE =
  'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';

const REQUIRED_SCOPES = ['chatgpt.tokens.use.direct', 'resource.invoke'] as const;
const SEALED_AAD = new TextEncoder().encode('comicvault-plan-v1');
const ENC = new TextEncoder();
const DEC = new TextDecoder();

export interface ChatGptSessionRecord {
  client: string;
  subject: string;
  email: string;
  access: string;
  refresh: string;
  idToken: string;
  scopes: string[];
  expires: number;
  model?: string;
}

interface SealedSessionPayload {
  records: ChatGptSessionRecord[];
  active: string;
  host: string;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  kty?: string;
  use?: string;
  alg?: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function randomB64Url(byteLength: number): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

function formEncode(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

export function hasRequiredScopes(scopes: string[]): boolean {
  return REQUIRED_SCOPES.every((s) => scopes.includes(s));
}

export function parseCallbackUrl(
  callbackPath: string,
  expectedState: string,
  previousClient = '',
): { client: string; code: string } {
  const u = new URL(callbackPath, 'http://127.0.0.1');
  const q = u.searchParams;
  if (
    u.pathname !== '/auth/callback' ||
    u.origin !== 'http://127.0.0.1' ||
    q.getAll('state').length !== 1 ||
    q.get('state') !== expectedState
  ) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'Invalid OAuth callback state');
  }
  if (q.has('error')) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'OAuth authorization denied');
  }
  const client = q.get('client_id') || previousClient;
  const code = q.get('code');
  if (
    q.getAll('client_id').length > 1 ||
    q.getAll('code').length !== 1 ||
    !code ||
    !/^oaiapp_[A-Za-z0-9_-]+$/.test(client) ||
    (previousClient && client !== previousClient)
  ) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'Invalid OAuth client or code');
  }
  return { client, code };
}

export async function verifyIdToken(
  jwt: string,
  jwks: { keys?: JwkKey[] },
  clientId: string,
  nonce: string,
  expectedSubject = '',
  nowSec: number = Date.now() / 1000,
): Promise<Record<string, unknown>> {
  if (!jwt || jwt.length > 32_000) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'ID token missing or too large');
  }
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'ID token format invalid');
  }

  const header = JSON.parse(DEC.decode(fromBase64Url(parts[0]))) as Record<string, unknown>;
  const claims = JSON.parse(DEC.decode(fromBase64Url(parts[1]))) as Record<string, unknown>;

  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'ID token algorithm unsupported');
  }

  const jwk = jwks.keys?.find(
    (k) =>
      k.kid === header.kid &&
      k.kty === 'RSA' &&
      (!k.use || k.use === 'sig') &&
      (!k.alg || k.alg === 'RS256'),
  );
  if (!jwk) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'ID token signing key not found');
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const validSig = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    fromBase64Url(parts[2]),
    ENC.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!validSig) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'ID token signature invalid');
  }

  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    claims.iss !== SIWC_ISSUER ||
    !aud.includes(clientId) ||
    (aud.length > 1 && claims.azp !== clientId) ||
    typeof claims.exp !== 'number' ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= nowSec ||
    claims.nonce !== nonce ||
    typeof claims.sub !== 'string' ||
    !claims.sub ||
    (expectedSubject && claims.sub !== expectedSubject)
  ) {
    throw new ComicFlipError('AI_OAUTH_FAILED', 'ID token claims invalid');
  }

  return claims;
}

/** Extracts text from a completed OpenAI Responses API SSE stream. */
export function parseCompletedResponse(
  stream: string,
  httpStatus = 200,
): string {
  let finalResponse: Record<string, unknown> | null = null;

  for (const block of stream.replace(/\r\n?/g, '\n').split('\n\n')) {
    const raw = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!raw || raw === '[DONE]') continue;

    let event: Record<string, unknown>;
    try {
      event = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new ComicFlipError('AI_INVALID_RESPONSE', 'Malformed SSE event JSON');
    }

    const type = event.type;
    if (type === 'error' || type === 'response.failed' || type === 'response.incomplete') {
      if (httpStatus === 429) {
        throw new ComicFlipError('AI_RATE_LIMITED', 'ChatGPT rate limit exceeded');
      }
      throw new ComicFlipError('AI_INVALID_RESPONSE', `ChatGPT stream event: ${String(type)}`);
    }
    if (type === 'response.completed' && event.response && typeof event.response === 'object') {
      finalResponse = event.response as Record<string, unknown>;
    }
  }

  if (!finalResponse) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'SSE stream closed without response.completed');
  }
  if (finalResponse.status && finalResponse.status !== 'completed') {
    throw new ComicFlipError('AI_INVALID_RESPONSE', `Response status: ${String(finalResponse.status)}`);
  }

  const output = Array.isArray(finalResponse.output) ? finalResponse.output : [];
  const chunks: string[] = [];
  for (const msg of output) {
    if (!msg || typeof msg !== 'object') continue;
    const rec = msg as Record<string, unknown>;
    if (rec.type !== 'message' || !Array.isArray(rec.content)) continue;
    for (const part of rec.content) {
      if (!part || typeof part !== 'object') continue;
      const p = part as Record<string, unknown>;
      if (p.type === 'refusal') {
        throw new ComicFlipError('AI_INVALID_RESPONSE', 'Model refused the request');
      }
      if (p.type === 'output_text' && typeof p.text === 'string') {
        chunks.push(p.text);
      }
    }
  }
  return chunks.join('');
}

function generateHostId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `urn:uuid:${hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}`;
}

export interface ChatGptOAuthAdapter extends AIProviderAdapter {
  signIn(options?: { reauthClientId?: string; timeoutMs?: number }): Promise<ChatGptSessionRecord>;
  signOut(): Promise<void>;
  getActiveSession(): Promise<ChatGptSessionRecord | null>;
}

export interface ChatGptOAuthAdapterOptions {
  plugin: ChatGptOAuthPlugin | null;
  transport: HttpTransport;
}

export function createChatGptOAuthAdapter(
  options: ChatGptOAuthAdapterOptions,
): ChatGptOAuthAdapter {
  const { plugin, transport } = options;
  const capabilities = new Set<ProviderCapability>([
    'vision',
    'text',
    'json-schema',
    'streaming',
  ]);

  let records: ChatGptSessionRecord[] = [];
  let active = '';
  let hostId = '';
  let initialized = false;
  let refreshing: Promise<string> | null = null;

  function activeAccount(): ChatGptSessionRecord | null {
    return records.find((r) => r.client === active) ?? null;
  }

  async function wrappingKey(): Promise<CryptoKey> {
    if (!plugin) throw new ComicFlipError('AI_OAUTH_FAILED', 'Native ChatGptOAuth plugin unavailable');
    const { keyBase64Url } = await plugin.getOrCreateWrappingKey();
    return crypto.subtle.importKey('raw', fromBase64Url(keyBase64Url), 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
  }

  async function saveSession(): Promise<void> {
    if (!plugin) return;
    const key = await wrappingKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload: SealedSessionPayload = { records, active, host: hostId || generateHostId() };
    hostId = payload.host;
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: SEALED_AAD },
        key,
        ENC.encode(JSON.stringify(payload)),
      ),
    );
    await plugin.saveSealedSession({ payload: `${toBase64Url(iv)}.${toBase64Url(cipher)}` });
  }

  async function init(): Promise<void> {
    if (initialized) return;
    initialized = true;
    if (!plugin) return;
    try {
      const { payload } = await plugin.loadSealedSession();
      if (!payload) return;
      const dot = payload.indexOf('.');
      if (dot <= 0) return;
      const iv = fromBase64Url(payload.slice(0, dot));
      const data = fromBase64Url(payload.slice(dot + 1));
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: SEALED_AAD },
        await wrappingKey(),
        data,
      );
      const parsed = JSON.parse(DEC.decode(plain)) as Partial<SealedSessionPayload>;
      records = Array.isArray(parsed.records) ? parsed.records : [];
      active = typeof parsed.active === 'string' ? parsed.active : '';
      hostId =
        typeof parsed.host === 'string' && /^urn:uuid:[a-f0-9-]{36}$/.test(parsed.host)
          ? parsed.host
          : generateHostId();
    } catch {
      records = [];
      active = '';
    }
  }

  function applyTokenResponse(
    raw: string,
    previous?: Partial<ChatGptSessionRecord>,
  ): Pick<ChatGptSessionRecord, 'access' | 'refresh' | 'idToken' | 'scopes' | 'expires'> {
    const t = JSON.parse(raw) as Record<string, unknown>;
    const expiresIn = Number(t.expires_in);
    if (
      typeof t.access_token !== 'string' ||
      !t.access_token ||
      String(t.token_type).toLowerCase() !== 'bearer' ||
      !Number.isFinite(expiresIn) ||
      expiresIn <= 0
    ) {
      throw new ComicFlipError('AI_OAUTH_FAILED', 'Invalid OAuth token response');
    }
    const scopes =
      typeof t.scope === 'string'
        ? t.scope.split(/\s+/).filter(Boolean)
        : (previous?.scopes ?? []);
    if (!hasRequiredScopes(scopes)) {
      throw new ComicFlipError('AI_OAUTH_FAILED', 'Missing required ChatGPT OAuth scopes');
    }
    return {
      access: t.access_token,
      refresh: typeof t.refresh_token === 'string' ? t.refresh_token : (previous?.refresh ?? ''),
      idToken: typeof t.id_token === 'string' ? t.id_token : (previous?.idToken ?? ''),
      scopes,
      expires: Date.now() + expiresIn * 1000,
    };
  }

  async function ensureAccessToken(): Promise<string> {
    await init();
    const account = activeAccount();
    if (!account?.access || !hasRequiredScopes(account.scopes)) {
      throw new ComicFlipError('AI_NOT_CONFIGURED', 'ChatGPT OAuth session is not connected');
    }
    if (account.expires > Date.now() + 60_000) return account.access;
    if (!account.refresh || !plugin) {
      throw new ComicFlipError('AI_OAUTH_FAILED', 'ChatGPT OAuth session expired');
    }

    if (!refreshing) {
      refreshing = (async () => {
        const res = await plugin.tokenRequest({
          formBody: formEncode({
            grant_type: 'refresh_token',
            client_id: account.client,
            refresh_token: account.refresh,
            resource: SIWC_RESOURCE,
          }),
        });
        if (res.status < 200 || res.status >= 300) {
          throw new ComicFlipError('AI_OAUTH_FAILED', `Token refresh failed (${res.status})`);
        }
        const next = applyTokenResponse(res.body, account);
        next.idToken = account.idToken;
        Object.assign(account, next);
        await saveSession();
        return account.access;
      })().finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  async function callResponses(input: {
    modelId: string;
    system: string;
    content: Array<
      | { type: 'input_text'; text: string }
      | { type: 'input_image'; image_url: string; detail: 'high' }
    >;
    schema: Record<string, unknown>;
    schemaName: string;
    signal?: AbortSignal;
  }): Promise<string> {
    const token = await ensureAccessToken();
    const res = await transport.request({
      url: `${SIWC_RESOURCE}/responses`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        model: input.modelId,
        store: false,
        stream: true,
        instructions: input.system,
        input: [{ role: 'user', content: input.content }],
        text: {
          format: {
            type: 'json_schema',
            name: input.schemaName,
            strict: true,
            schema: input.schema,
          },
        },
      }),
      signal: input.signal,
    });
    assertHttpOk(res, 'chatgpt-oauth');
    return parseCompletedResponse(res.body, res.status);
  }

  return {
    id: 'chatgpt-oauth',
    kind: 'chatgpt-oauth',
    name: 'ChatGPT Plan (OAuth)',
    capabilities,

    async isConfigured(): Promise<boolean> {
      await init();
      const account = activeAccount();
      return Boolean(account?.access && hasRequiredScopes(account.scopes));
    },

    async getActiveSession(): Promise<ChatGptSessionRecord | null> {
      await init();
      return activeAccount();
    },

    async signIn(signInOpts = {}): Promise<ChatGptSessionRecord> {
      if (!plugin) {
        throw new ComicFlipError('AI_OAUTH_FAILED', 'ChatGPT OAuth is only available on Android');
      }
      await init();
      const old = signInOpts.reauthClientId
        ? records.find((r) => r.client === signInOpts.reauthClientId)
        : undefined;
      const verifier = randomB64Url(48);
      const state = randomB64Url(32);
      const nonce = randomB64Url(32);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ENC.encode(verifier)));
      const challenge = toBase64Url(digest);

      const { port } = await plugin.startLoopback({ state });
      try {
        const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
        if (!hostId) hostId = generateHostId();
        const params: Record<string, string> = {
          client_id: old?.client || 'dynamic_agent_client',
          ext_agent_host_id: hostId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: SIWC_SCOPE,
          resource: SIWC_RESOURCE,
          state,
          nonce,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          ...(old?.email ? { login_hint: old.email } : { agent_name_hint: 'ComicFlip' }),
        };

        await plugin.openAuthorizeUrl({
          url: `${SIWC_ISSUER}/api/accounts/authorize?${formEncode(params)}`,
        });
        const { callbackUrl } = await plugin.waitForCallback({
          timeoutMs: signInOpts.timeoutMs ?? 285_000,
        });
        const cb = parseCallbackUrl(callbackUrl, state, old?.client || '');

        const tokenRes = await plugin.tokenRequest({
          formBody: formEncode({
            grant_type: 'authorization_code',
            client_id: cb.client,
            code: cb.code,
            code_verifier: verifier,
            redirect_uri: redirectUri,
            resource: SIWC_RESOURCE,
          }),
        });
        if (tokenRes.status < 200 || tokenRes.status >= 300) {
          throw new ComicFlipError('AI_OAUTH_FAILED', `Token exchange failed (${tokenRes.status})`);
        }

        const jwksRes = await transport.request({
          url: `${SIWC_ISSUER}/.well-known/jwks.json`,
          method: 'GET',
        });
        assertHttpOk(jwksRes, 'chatgpt-oauth');
        const jwks = JSON.parse(jwksRes.body) as { keys?: JwkKey[] };
        const tokenObj = JSON.parse(tokenRes.body) as { id_token?: string };
        const claims = await verifyIdToken(
          tokenObj.id_token ?? '',
          jwks,
          cb.client,
          nonce,
          old?.subject ?? '',
        );

        const nextTokens = applyTokenResponse(tokenRes.body);
        const record: ChatGptSessionRecord = {
          ...nextTokens,
          client: cb.client,
          subject: String(claims.sub),
          email: typeof claims.email === 'string' ? claims.email : 'ChatGPT',
          model: old?.model,
        };
        records = records.filter((r) => r.client !== cb.client);
        records.push(record);
        active = cb.client;
        await saveSession();
        return record;
      } finally {
        await plugin.stopLoopback().catch(() => {});
      }
    },

    async signOut(): Promise<void> {
      await init();
      const account = activeAccount();
      if (!account) return;
      try {
        if (account.refresh) {
          const discRes = await transport.request({
            url: `${SIWC_ISSUER}/.well-known/openid-configuration`,
            method: 'GET',
          });
          if (discRes.status >= 200 && discRes.status < 300) {
            const disc = JSON.parse(discRes.body) as { revocation_endpoint?: string };
            if (disc.revocation_endpoint) {
              await transport.request({
                url: disc.revocation_endpoint,
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: formEncode({
                  token: account.refresh,
                  token_type_hint: 'refresh_token',
                  client_id: account.client,
                }),
              });
            }
          }
        }
      } catch {
        // Local sign-out proceeds even if revocation fails offline.
      }
      Object.assign(account, { access: '', refresh: '', idToken: '', scopes: [], expires: 0 });
      await saveSession();
    },

    async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
      const token = await ensureAccessToken();
      const res = await transport.request({
        url: `${SIWC_RESOURCE}/models`,
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
      assertHttpOk(res, 'chatgpt-oauth');
      const json = JSON.parse(res.body) as {
        models?: Array<{ visibility?: string; slug?: string; display_name?: string }>;
      };
      return (json.models ?? [])
        .filter((m) => m.visibility === 'list' && typeof m.slug === 'string')
        .map((m) => ({
          id: m.slug as string,
          name: typeof m.display_name === 'string' ? m.display_name : (m.slug as string),
          supportsVision: true,
        }));
    },

    async translatePageVision(input) {
      const prompt = buildVisionPagePrompt({
        boxes: input.boxes,
        context: input.context,
        retry: input.retry,
        known: input.known,
      });
      const content: Array<
        | { type: 'input_text'; text: string }
        | { type: 'input_image'; image_url: string; detail: 'high' }
      > = [
        { type: 'input_text', text: prompt.user },
        { type: 'input_image', image_url: input.image, detail: 'high' },
      ];
      for (const v of input.views ?? []) {
        content.push({
          type: 'input_text',
          text:
            v.kind === 'sheet'
              ? `Zoomed contact sheet for box IDs: ${JSON.stringify(v.ids)}`
              : `Zoomed tile rect: ${JSON.stringify(v.rect)}`,
        });
        content.push({ type: 'input_image', image_url: v.image, detail: 'high' });
      }
      const raw = await callResponses({
        modelId: input.modelId,
        system: prompt.system,
        content,
        schema: prompt.schema,
        schemaName: 'comic_page_translation',
        signal: input.signal,
      });
      return parsePageTranslationOutput(raw, {
        boxes: input.boxes,
        views: input.views,
        mangaAnchored: input.context.mangaAnchored,
        pipeline: '1-step-vision',
        providerId: 'chatgpt-oauth',
        modelId: input.modelId,
      });
    },

    async extractText(input) {
      const prompt = buildOcrPrompt({ boxes: input.boxes, direction: input.direction });
      const raw = await callResponses({
        modelId: input.modelId,
        system: prompt.system,
        content: [
          { type: 'input_text', text: prompt.user },
          { type: 'input_image', image_url: input.image, detail: 'high' },
        ],
        schema: prompt.schema,
        schemaName: 'comic_ocr',
        signal: input.signal,
      });
      return parseOcrOutput(raw, input.boxes);
    },

    async translateText(input) {
      const prompt = buildTextTranslatePrompt({ items: input.items, context: input.context });
      const raw = await callResponses({
        modelId: input.modelId,
        system: prompt.system,
        content: [{ type: 'input_text', text: prompt.user }],
        schema: prompt.schema,
        schemaName: 'comic_text_translation',
        signal: input.signal,
      });
      return parseTextTranslateOutput(raw, input.items, {
        mangaAnchored: input.context.mangaAnchored,
        providerId: 'chatgpt-oauth',
        modelId: input.modelId,
      });
    },

    async translateCrop(input) {
      const prompt = buildCropPrompt(input.context);
      const raw = await callResponses({
        modelId: input.modelId,
        system: prompt.system,
        content: [
          { type: 'input_text', text: prompt.user },
          { type: 'input_image', image_url: input.image, detail: 'high' },
        ],
        schema: prompt.schema,
        schemaName: 'comic_crop_translation',
        signal: input.signal,
      });
      return parseCropOutput(raw);
    },

    async ask(input) {
      const prompt = buildAssistantPrompt({
        question: input.question,
        history: input.history,
        context: input.context,
      });
      const content: Array<
        | { type: 'input_text'; text: string }
        | { type: 'input_image'; image_url: string; detail: 'high' }
      > = [{ type: 'input_text', text: prompt.user }];
      if (input.image) {
        content.push({ type: 'input_image', image_url: input.image, detail: 'high' });
      }
      const raw = await callResponses({
        modelId: input.modelId,
        system: prompt.system,
        content,
        schema: prompt.schema,
        schemaName: prompt.isMetadata ? 'comic_metadata' : 'comic_answer',
        signal: input.signal,
      });
      return parseAssistantOutput(raw, prompt.isMetadata);
    },
  };
}
