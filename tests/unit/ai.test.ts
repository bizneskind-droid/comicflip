import { describe, expect, it, vi } from 'vitest';
import {
  bubbleCacheKey,
  createAnthropicAdapter,
  createGeminiAdapter,
  createOpenAICompatAdapter,
  extractJsonText,
  formatGlossaryForPrompt,
  hasRequiredScopes,
  LruCache,
  MAX_GLOSSARY_CHARS,
  mergeGlossaryEntries,
  pageCacheKey,
  parseCallbackUrl,
  parseCompletedResponse,
  parsePageTranslationOutput,
  ProviderRegistry,
  TranslationCache,
  TranslationPipeline,
} from '../../src/ai';
import { ComicFlipError } from '../../src/core/errors';
import type { HttpRequestOptions, HttpResponse, HttpTransport, TranslationContext } from '../../src/core/types';

const SAMPLE_IMAGE = 'data:image/jpeg;base64,aGVsbG8=';
const SAMPLE_BOXES = [{ id: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.2 }];
const SAMPLE_CONTEXT: TranslationContext = {
  series: 'Test Comic',
  page: 1,
  direction: 'ltr',
  targetLang: 'ru',
};

function mockTransport(handler: (opts: HttpRequestOptions) => HttpResponse | Promise<HttpResponse>): {
  transport: HttpTransport;
  calls: HttpRequestOptions[];
} {
  const calls: HttpRequestOptions[] = [];
  return {
    calls,
    transport: {
      async request(opts) {
        calls.push(opts);
        return handler(opts);
      },
    },
  };
}

describe('prompts & JSON parsing', () => {
  it('strips markdown code fences and outer prose', () => {
    const fenced = '```json\n{"uncertain":false,"answer":"ok"}\n```';
    expect(extractJsonText(fenced)).toBe('{"uncertain":false,"answer":"ok"}');
    const wrapped = 'Sure! Here is JSON: {"uncertain":false,"answer":"hi"} hope that helps.';
    expect(extractJsonText(wrapped)).toBe('{"uncertain":false,"answer":"hi"}');
  });

  it('anchors hint box coordinates on high IoU and marks review', () => {
    const raw = JSON.stringify({
      uncertain: false,
      items: [
        {
          id: 1,
          source: 'Hello!',
          translation: 'Привет!',
          x: 0.11,
          y: 0.11,
          w: 0.29,
          h: 0.19,
          kind: 'dialogue',
          uncertain: false,
          position_uncertain: false,
        },
      ],
      review: [
        { id: 1, status: 'translated' },
        { id: 99, status: 'no_text' },
      ],
    });
    const res = parsePageTranslationOutput(raw, {
      boxes: SAMPLE_BOXES,
      pipeline: '1-step-vision',
      providerId: 'openai',
      modelId: 'gpt-4.1-mini',
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.box).toEqual({ x: 0.1, y: 0.1, w: 0.3, h: 0.2 });
    expect(res.review).toEqual([{ id: 1, status: 'translated' }]);
    expect(res.uncertain).toBe(false);
  });

  it('throws AI_INVALID_RESPONSE on malformed JSON', () => {
    expect(() =>
      parsePageTranslationOutput('not json at all', {
        boxes: SAMPLE_BOXES,
        pipeline: '1-step-vision',
        providerId: 'openai',
        modelId: 'm',
      }),
    ).toThrowError(ComicFlipError);
  });
});

describe('glossary helpers', () => {
  it('formats glossary within max chars ceiling', () => {
    const entries = Array.from({ length: 100 }, (_, i) => ({
      source: `Character_${i}`,
      target: `Персонаж_${i}`,
      note: 'recurring hero',
    }));
    const text = formatGlossaryForPrompt({
      seriesKey: 's1',
      entries,
      updatedAt: 1,
    });
    expect(text.length).toBeLessThanOrEqual(MAX_GLOSSARY_CHARS);
    expect(text).toContain('Character_0 = Персонаж_0 (recurring hero)');
  });

  it('deduplicates case-insensitively and protects locked entries', () => {
    const merged = mergeGlossaryEntries(
      [{ source: 'Peter Parker', target: 'Питер Паркер', locked: true }],
      [
        { source: 'peter parker', target: 'Пётр Паркер' },
        { source: 'Mary Jane', target: 'Мэри Джейн' },
      ],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]?.target).toBe('Питер Паркер');
    expect(merged[0]?.locked).toBe(true);
    expect(merged[1]?.target).toBe('Мэри Джейн');
  });
});

describe('cache helpers', () => {
  it('evicts least recently used entries', () => {
    const cache = new LruCache<string>(2);
    cache.set('a', '1');
    cache.set('b', '2');
    expect(cache.get('a')).toBe('1');
    cache.set('c', '3');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
  });

  it('builds deterministic keys and caches misses briefly', async () => {
    const storeGet = vi.fn(async () => undefined);
    const cache = new TranslationCache(
      { get: storeGet, set: vi.fn(), delete: vi.fn() },
      { missTtlMs: 5_000 },
    );
    const key = pageCacheKey('b1', 3, 'rtl');
    expect(await cache.get(key)).toBeUndefined();
    expect(await cache.get(key)).toBeUndefined();
    expect(storeGet).toHaveBeenCalledTimes(1);
    expect(bubbleCacheKey('b1', 1, { x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toBe(
      'trans|b1|1|0.10000:0.20000:0.30000:0.40000',
    );
  });
});

describe('OpenAI-compatible & OpenRouter adapter', () => {
  it('filters free models and sets max_price=0 for OpenRouter freeOnly', async () => {
    const { transport, calls } = mockTransport((opts) => {
      if (opts.method === 'GET') {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: [
              { id: 'paid/model', name: 'Paid', pricing: { prompt: '0.01', completion: '0.02' } },
              {
                id: 'google/gemma-3-27b-it:free',
                name: 'Gemma Free',
                architecture: { input_modalities: ['text', 'image'] },
              },
            ],
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        body: JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '```json\n{"uncertain":false,"items":[{"id":1,"source":"Hi","translation":"Привет","x":0.1,"y":0.1,"w":0.3,"h":0.2,"kind":"dialogue","uncertain":false,"position_uncertain":false}],"review":[{"id":1,"status":"translated"}]}\n```',
              },
            },
          ],
          usage: { cost: 0 },
        }),
      };
    });

    const adapter = createOpenAICompatAdapter({
      config: {
        id: 'openrouter',
        kind: 'openrouter',
        name: 'OpenRouter',
        enabled: true,
        apiKeyRef: 'or-key',
        freeOnly: true,
      },
      transport,
      getApiKey: async () => 'sk-or-test',
    });

    const models = await adapter.listModels();
    expect(models).toEqual([
      {
        id: 'google/gemma-3-27b-it:free',
        name: 'Gemma Free',
        supportsVision: true,
        isFree: true,
      },
    ]);

    const result = await adapter.translatePageVision!({
      image: SAMPLE_IMAGE,
      boxes: SAMPLE_BOXES,
      context: {
        ...SAMPLE_CONTEXT,
        glossary: {
          seriesKey: 's',
          entries: [{ source: 'Hi', target: 'Привет' }],
          updatedAt: 0,
        },
      },
      modelId: 'google/gemma-3-27b-it:free',
    });

    expect(result.items[0]?.translation).toBe('Привет');
    const reqBody = JSON.parse(calls[1]!.body!) as Record<string, unknown>;
    expect(reqBody.provider).toEqual({
      max_price: { prompt: 0, completion: 0, image: 0, request: 0 },
    });
    expect(calls[1]!.headers?.Authorization).toBe('Bearer sk-or-test');
    expect(JSON.stringify(reqBody.messages)).toContain('Hi = Привет');
  });

  it('rejects non-free model when OpenRouter freeOnly is enabled', async () => {
    const { transport } = mockTransport(() => ({ status: 200, body: '{}', headers: {} }));
    const adapter = createOpenAICompatAdapter({
      config: {
        id: 'or',
        kind: 'openrouter',
        name: 'OpenRouter',
        enabled: true,
        apiKeyRef: 'k',
        freeOnly: true,
      },
      transport,
      getApiKey: async () => 'sk-or-test',
    });
    await expect(
      adapter.ask({ question: 'hi', context: {}, modelId: 'openai/gpt-4o' }),
    ).rejects.toThrowError(ComicFlipError);
  });

  it('forwards custom headers and baseUrl for custom endpoints', async () => {
    const { transport, calls } = mockTransport(() => ({
      status: 200,
      headers: {},
      body: JSON.stringify({
        choices: [{ message: { content: '{"answer":"Custom OK","uncertain":false}' } }],
      }),
    }));
    const adapter = createOpenAICompatAdapter({
      config: {
        id: 'custom-vllm',
        kind: 'openai-compat',
        name: 'Custom vLLM',
        enabled: true,
        baseUrl: 'https://my-gpu.example.com/v1/',
        headers: { 'X-Custom': 'abc' },
        apiKeyRef: 'k',
      },
      transport,
      getApiKey: async () => 'token-123',
    });
    const res = await adapter.ask({ question: 'Test', context: {}, modelId: 'qwen-vl' });
    expect(res.answer).toBe('Custom OK');
    expect(calls[0]!.url).toBe('https://my-gpu.example.com/v1/chat/completions');
    expect(calls[0]!.headers?.['X-Custom']).toBe('abc');
  });
});

describe('Anthropic adapter', () => {
  it('sends required headers and base64 image block', async () => {
    const { transport, calls } = mockTransport(() => ({
      status: 200,
      headers: {},
      body: JSON.stringify({
        content: [{ type: 'text', text: '{"source":"Boom","translation":"Бум","uncertain":false}' }],
      }),
    }));
    const adapter = createAnthropicAdapter({
      config: { id: 'anthropic', kind: 'anthropic', name: 'Claude', enabled: true, apiKeyRef: 'a' },
      transport,
      getApiKey: async () => 'sk-ant-test',
    });
    const res = await adapter.translateCrop!({
      image: SAMPLE_IMAGE,
      context: SAMPLE_CONTEXT,
      modelId: 'claude-3-5-sonnet-20241022',
    });
    expect(res).toEqual({ source: 'Boom', translation: 'Бум', uncertain: false });
    expect(calls[0]!.headers?.['x-api-key']).toBe('sk-ant-test');
    expect(calls[0]!.headers?.['anthropic-version']).toBe('2023-06-01');
    expect(calls[0]!.headers?.['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(calls[0]!.body!) as { messages: Array<{ content: unknown[] }> };
    expect(body.messages[0]?.content[1]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'aGVsbG8=' },
    });
  });
});

describe('Gemini adapter', () => {
  it('uses inline_data, responseMimeType json, and filters generateContent models', async () => {
    const { transport, calls } = mockTransport((opts) => {
      if (opts.method === 'GET') {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            models: [
              {
                name: 'models/gemini-2.0-flash',
                displayName: 'Gemini 2.0 Flash',
                supportedGenerationMethods: ['generateContent'],
                inputTokenLimit: 1000000,
              },
              {
                name: 'models/text-embedding-004',
                displayName: 'Embedding',
                supportedGenerationMethods: ['embedContent'],
              },
            ],
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        body: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"source":"Wait","translation":"Постой","uncertain":false}' }],
              },
            },
          ],
        }),
      };
    });
    const adapter = createGeminiAdapter({
      config: { id: 'gemini', kind: 'gemini', name: 'Gemini', enabled: true, apiKeyRef: 'g' },
      transport,
      getApiKey: async () => 'AIza-test',
    });

    const models = await adapter.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]?.id).toBe('gemini-2.0-flash');

    const res = await adapter.translateCrop!({
      image: SAMPLE_IMAGE,
      context: SAMPLE_CONTEXT,
      modelId: 'gemini-2.0-flash',
    });
    expect(res.translation).toBe('Постой');
    const body = JSON.parse(calls[1]!.body!) as {
      generationConfig: { responseMimeType: string };
      contents: Array<{ parts: unknown[] }>;
    };
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.contents[0]?.parts[1]).toEqual({
      inline_data: { mime_type: 'image/jpeg', data: 'aGVsbG8=' },
    });
  });
});

describe('ChatGPT OAuth pure helpers', () => {
  it('validates callback URL, state, client_id, and scopes', () => {
    expect(hasRequiredScopes(['openid', 'chatgpt.tokens.use.direct', 'resource.invoke'])).toBe(true);
    expect(hasRequiredScopes(['openid', 'profile'])).toBe(false);

    const cb = parseCallbackUrl(
      '/auth/callback?state=st1&code=c1&client_id=oaiapp_abc123',
      'st1',
    );
    expect(cb).toEqual({ client: 'oaiapp_abc123', code: 'c1' });
    expect(() =>
      parseCallbackUrl('/auth/callback?state=wrong&code=c1&client_id=oaiapp_abc123', 'st1'),
    ).toThrowError(ComicFlipError);
  });

  it('extracts text from completed SSE stream and throws on error event', () => {
    const sse = [
      'data: {"type":"response.created","response":{"status":"in_progress"}}',
      'data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"{\\"answer\\":\\"ok\\",\\"uncertain\\":false}"}]}]}}',
      'data: [DONE]',
    ].join('\n\n');
    expect(parseCompletedResponse(sse)).toBe('{"answer":"ok","uncertain":false}');

    const failedSse = 'data: {"type":"response.failed","response":{"status":"failed"}}';
    expect(() => parseCompletedResponse(failedSse, 429)).toThrowError(ComicFlipError);
  });
});

describe('TranslationPipeline', () => {
  it('routes 1-step, 2-step, and enforces maxConcurrency', async () => {
    let active = 0;
    let peak = 0;
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const visionAdapter = createOpenAICompatAdapter({
      config: { id: 'vision', kind: 'ollama', name: 'Vision', enabled: true },
      transport: {
        async request(opts) {
          active++;
          peak = Math.max(peak, active);
          await delay(25);
          active--;
          const body = JSON.parse(opts.body!) as { messages: Array<{ content: unknown }> };
          const text = JSON.stringify(body.messages);
          if (text.includes('OCR extractor')) {
            return {
              status: 200,
              headers: {},
              body: JSON.stringify({
                choices: [
                  {
                    message: {
                      content:
                        '{"items":[{"id":1,"x":0.1,"y":0.1,"w":0.3,"h":0.2,"source":"Run!","kind":"dialogue","uncertain":false}]}',
                    },
                  },
                ],
              }),
            };
          }
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      '{"uncertain":false,"items":[{"id":1,"source":"Run!","translation":"Беги!","x":0.1,"y":0.1,"w":0.3,"h":0.2,"kind":"dialogue","uncertain":false,"position_uncertain":false}],"review":[{"id":1,"status":"translated"}]}',
                  },
                },
              ],
            }),
          };
        },
      },
    });

    const textAdapter = createOpenAICompatAdapter({
      config: { id: 'text', kind: 'ollama', name: 'Text', enabled: true },
      transport: {
        async request() {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      '{"uncertain":false,"items":[{"id":1,"source":"Run!","translation":"Скорее беги!","uncertain":false}]}',
                  },
                },
              ],
            }),
          };
        },
      },
    });

    const registry = new ProviderRegistry();
    registry.register(visionAdapter);
    registry.register(textAdapter);

    const pipeline = new TranslationPipeline(registry, {
      mode: '1-step-vision',
      visionProviderId: 'vision',
      visionModelId: 'v1',
      maxConcurrency: 2,
    });

    const results = await Promise.all(
      [1, 2, 3, 4].map((p) =>
        pipeline.translatePage({
          image: SAMPLE_IMAGE,
          boxes: SAMPLE_BOXES,
          context: { ...SAMPLE_CONTEXT, page: p },
        }),
      ),
    );
    expect(peak).toBeLessThanOrEqual(2);
    expect(results[0]?.pipeline).toBe('1-step-vision');
    expect(results[0]?.items[0]?.translation).toBe('Беги!');

    pipeline.updateConfig({
      mode: 'auto',
      visionProviderId: 'vision',
      visionModelId: 'v1',
      textProviderId: 'text',
      textModelId: 't1',
      maxConcurrency: 2,
    });
    const twoStep = await pipeline.translatePage({
      image: SAMPLE_IMAGE,
      boxes: SAMPLE_BOXES,
      context: SAMPLE_CONTEXT,
    });
    expect(twoStep.pipeline).toBe('2-step-ocr-translate');
    expect(twoStep.providerId).toBe('text');
    expect(twoStep.items[0]?.translation).toBe('Скорее беги!');

    const ac = new AbortController();
    ac.abort();
    await expect(
      pipeline.translatePage({
        image: SAMPLE_IMAGE,
        boxes: SAMPLE_BOXES,
        context: SAMPLE_CONTEXT,
        signal: ac.signal,
      }),
    ).rejects.toThrowError(ComicFlipError);
  });
});
