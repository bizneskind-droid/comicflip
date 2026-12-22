import { ComicFlipError } from '../../core/errors';
import type {
  AIModelInfo,
  AIProviderAdapter,
  HttpResponse,
  HttpTransport,
  ProviderCapability,
  ProviderConfig,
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

export interface OpenAICompatOptions {
  config: ProviderConfig;
  transport: HttpTransport;
  getApiKey?: (apiKeyRef: string) => Promise<string | null>;
  useProxy?: boolean;
}

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'high' | 'auto' } };

const VISION_NAME_RE = /(?:vision|vl|pixtral|gpt-4o|gpt-4\.1|gpt-5|gemini|claude-3|claude-4|llama-4|qvq|grok-2-vision|gemma-3|free)/i;

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function defaultBaseUrl(config: ProviderConfig): string {
  switch (config.kind) {
    case 'openrouter':
      return 'https://openrouter.ai/api/v1';
    case 'ollama':
      return 'http://127.0.0.1:11434/v1';
    default:
      return 'https://api.openai.com/v1';
  }
}

export function assertHttpOk(res: HttpResponse, providerId: string): void {
  if (res.status >= 200 && res.status < 300) return;
  if (res.status === 429) {
    throw new ComicFlipError('AI_RATE_LIMITED', `${providerId}: rate limited (429)`, {
      status: res.status,
      providerId,
    });
  }
  if (res.status === 401 || res.status === 403) {
    throw new ComicFlipError('AI_NOT_CONFIGURED', `${providerId}: unauthorized (${res.status})`, {
      status: res.status,
      providerId,
    });
  }
  throw new ComicFlipError('HTTP_STATUS_ERROR', `${providerId}: HTTP ${res.status}`, {
    status: res.status,
    providerId,
  });
}

function extractChatText(body: string): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Provider returned invalid JSON envelope');
  }

  const choices = json.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Provider returned no completion choices');
  }
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  const content = message?.content;

  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string'
          ? ((part as Record<string, unknown>).text as string)
          : '',
      )
      .join('');
  }
  throw new ComicFlipError('AI_INVALID_RESPONSE', 'Provider completion message has no text');
}

function isFreeOpenRouterModel(raw: Record<string, unknown>): boolean {
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (id === 'openrouter/free' || id.endsWith(':free')) return true;
  const pricing = raw.pricing as Record<string, unknown> | undefined;
  if (!pricing) return false;
  return (
    Number(pricing.prompt ?? 1) === 0 &&
    Number(pricing.completion ?? 1) === 0 &&
    Number(pricing.image ?? 0) === 0
  );
}

function modelSupportsVision(raw: Record<string, unknown>, id: string): boolean {
  const arch = raw.architecture as Record<string, unknown> | undefined;
  const inputs = arch?.input_modalities;
  if (Array.isArray(inputs)) {
    return inputs.includes('image') && inputs.includes('text');
  }
  const modality = typeof arch?.modality === 'string' ? arch.modality : '';
  if (modality.includes('image')) return true;
  return VISION_NAME_RE.test(id);
}

export function createOpenAICompatAdapter(options: OpenAICompatOptions): AIProviderAdapter {
  const { config, transport, getApiKey, useProxy } = options;
  const baseUrl = trimSlash(config.baseUrl || defaultBaseUrl(config));
  const requiresKey = config.kind !== 'ollama' && Boolean(config.apiKeyRef);

  const capabilities = new Set<ProviderCapability>(['vision', 'text']);
  if (config.kind === 'openai' || config.kind === 'openrouter') {
    capabilities.add('json-schema');
  }
  if (config.kind === 'openrouter' && config.freeOnly) {
    capabilities.add('free-tier');
  }

  async function resolveHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(config.headers ?? {}),
    };
    if (config.apiKeyRef && getApiKey) {
      const apiKey = await getApiKey(config.apiKeyRef);
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      } else if (requiresKey) {
        throw new ComicFlipError('AI_NOT_CONFIGURED', `${config.name}: missing API key`);
      }
    }
    return headers;
  }

  async function chatCompletion(input: {
    modelId: string;
    system: string;
    userParts: ContentPart[];
    schema: Record<string, unknown>;
    schemaName: string;
    signal?: AbortSignal;
    maxTokens?: number;
  }): Promise<string> {
    if (config.kind === 'openrouter' && config.freeOnly) {
      const ok = input.modelId === 'openrouter/free' || input.modelId.endsWith(':free');
      if (!ok) {
        throw new ComicFlipError(
          'AI_NOT_CONFIGURED',
          `OpenRouter freeOnly is enabled; model "${input.modelId}" is not a :free model`,
        );
      }
    }

    const headers = await resolveHeaders();
    const body: Record<string, unknown> = {
      model: input.modelId,
      messages: [
        {
          role: 'system',
          content: `${input.system}\nJSON Schema:\n${JSON.stringify(input.schema)}`,
        },
        {
          role: 'user',
          content:
            input.userParts.length === 1 && input.userParts[0]?.type === 'text'
              ? input.userParts[0].text
              : input.userParts,
        },
      ],
      temperature: 0.2,
      stream: false,
    };

    if (input.maxTokens) {
      body.max_tokens = input.maxTokens;
    }
    if (config.kind === 'openrouter' && config.freeOnly) {
      body.provider = {
        max_price: { prompt: 0, completion: 0, image: 0, request: 0 },
      };
    } else if (config.kind === 'openai') {
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: input.schemaName, strict: true, schema: input.schema },
      };
    }

    const res = await transport.request({
      url: `${baseUrl}/chat/completions`,
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: input.signal,
      useProxy,
    });
    assertHttpOk(res, config.id);

    if (config.kind === 'openrouter' && config.freeOnly) {
      try {
        const parsed = JSON.parse(res.body) as { usage?: { cost?: number } };
        if (typeof parsed.usage?.cost === 'number' && parsed.usage.cost > 0) {
          throw new ComicFlipError('AI_INVALID_RESPONSE', 'OpenRouter returned non-zero cost in freeOnly mode');
        }
      } catch (err) {
        if (err instanceof ComicFlipError) throw err;
      }
    }

    return extractChatText(res.body);
  }

  return {
    id: config.id,
    kind: config.kind,
    name: config.name,
    capabilities,

    async isConfigured(): Promise<boolean> {
      if (config.kind === 'ollama') return true;
      if (!config.apiKeyRef || !getApiKey) return false;
      const key = await getApiKey(config.apiKeyRef);
      return Boolean(key?.trim());
    },

    async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
      const headers = await resolveHeaders().catch(() => ({} as Record<string, string>));
      const res = await transport.request({
        url: `${baseUrl}/models`,
        method: 'GET',
        headers,
        signal,
        useProxy,
      });
      assertHttpOk(res, config.id);

      let json: Record<string, unknown>;
      try {
        json = JSON.parse(res.body) as Record<string, unknown>;
      } catch {
        throw new ComicFlipError('AI_INVALID_RESPONSE', `${config.id}: invalid /models JSON`);
      }

      const data = Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>) : [];
      const models: AIModelInfo[] = [];

      for (const raw of data) {
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!id) continue;
        const isFree = config.kind === 'openrouter' ? isFreeOpenRouterModel(raw) : undefined;
        if (config.kind === 'openrouter' && config.freeOnly && !isFree) continue;
        models.push({
          id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : id,
          supportsVision: modelSupportsVision(raw, id),
          ...(typeof raw.context_length === 'number' ? { contextLength: raw.context_length } : {}),
          ...(isFree !== undefined ? { isFree } : {}),
        });
      }

      return models;
    },

    async translatePageVision(input) {
      const prompt = buildVisionPagePrompt({
        boxes: input.boxes,
        context: input.context,
        retry: input.retry,
        known: input.known,
      });
      const userParts: ContentPart[] = [
        { type: 'text', text: prompt.user },
        { type: 'image_url', image_url: { url: input.image, detail: 'high' } },
      ];
      for (const v of input.views ?? []) {
        userParts.push({
          type: 'text',
          text:
            v.kind === 'sheet'
              ? `Zoomed contact sheet for box IDs: ${JSON.stringify(v.ids)}`
              : `Zoomed tile rect: ${JSON.stringify(v.rect)}`,
        });
        userParts.push({ type: 'image_url', image_url: { url: v.image, detail: 'high' } });
      }

      const raw = await chatCompletion({
        modelId: input.modelId,
        system: prompt.system,
        userParts,
        schema: prompt.schema,
        schemaName: 'comic_page_translation',
        signal: input.signal,
        maxTokens: 6500,
      });

      return parsePageTranslationOutput(raw, {
        boxes: input.boxes,
        views: input.views,
        mangaAnchored: input.context.mangaAnchored,
        pipeline: '1-step-vision',
        providerId: config.id,
        modelId: input.modelId,
      });
    },

    async extractText(input) {
      const prompt = buildOcrPrompt({ boxes: input.boxes, direction: input.direction });
      const raw = await chatCompletion({
        modelId: input.modelId,
        system: prompt.system,
        userParts: [
          { type: 'text', text: prompt.user },
          { type: 'image_url', image_url: { url: input.image, detail: 'high' } },
        ],
        schema: prompt.schema,
        schemaName: 'comic_ocr',
        signal: input.signal,
        maxTokens: 4000,
      });
      return parseOcrOutput(raw, input.boxes);
    },

    async translateText(input) {
      const prompt = buildTextTranslatePrompt({ items: input.items, context: input.context });
      const raw = await chatCompletion({
        modelId: input.modelId,
        system: prompt.system,
        userParts: [{ type: 'text', text: prompt.user }],
        schema: prompt.schema,
        schemaName: 'comic_text_translation',
        signal: input.signal,
        maxTokens: 4000,
      });
      return parseTextTranslateOutput(raw, input.items, {
        mangaAnchored: input.context.mangaAnchored,
        providerId: config.id,
        modelId: input.modelId,
      });
    },

    async translateCrop(input) {
      const prompt = buildCropPrompt(input.context);
      const raw = await chatCompletion({
        modelId: input.modelId,
        system: prompt.system,
        userParts: [
          { type: 'text', text: prompt.user },
          { type: 'image_url', image_url: { url: input.image, detail: 'high' } },
        ],
        schema: prompt.schema,
        schemaName: 'comic_crop_translation',
        signal: input.signal,
        maxTokens: 500,
      });
      return parseCropOutput(raw);
    },

    async ask(input) {
      const prompt = buildAssistantPrompt({
        question: input.question,
        history: input.history,
        context: input.context,
      });
      const userParts: ContentPart[] = [{ type: 'text', text: prompt.user }];
      if (input.image) {
        userParts.push({ type: 'image_url', image_url: { url: input.image, detail: 'high' } });
      }
      const raw = await chatCompletion({
        modelId: input.modelId,
        system: prompt.system,
        userParts,
        schema: prompt.schema,
        schemaName: prompt.isMetadata ? 'comic_metadata' : 'comic_answer',
        signal: input.signal,
        maxTokens: prompt.isMetadata ? 1400 : 600,
      });
      return parseAssistantOutput(raw, prompt.isMetadata);
    },
  };
}
