import { ComicFlipError } from '../../core/errors';
import type {
  AIModelInfo,
  AIProviderAdapter,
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
import { assertHttpOk } from './openai-compat';

export interface GeminiAdapterOptions {
  config: ProviderConfig;
  transport: HttpTransport;
  getApiKey: (apiKeyRef: string) => Promise<string | null>;
  useProxy?: boolean;
}

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';

type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

function dataUrlToInlineData(dataUrl: string): GeminiPart {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl);
  if (!match?.[1] || !match[2]) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Invalid image data URL for Gemini');
  }
  return {
    inline_data: {
      mime_type: match[1],
      data: match[2],
    },
  };
}

function extractGeminiText(body: string): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Gemini returned invalid JSON');
  }
  const candidates = json.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Gemini returned no candidates');
  }
  const content = (candidates[0] as Record<string, unknown> | undefined)?.content as
    | Record<string, unknown>
    | undefined;
  const parts = content?.parts;
  if (!Array.isArray(parts)) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Gemini candidate missing parts');
  }
  return parts
    .map((p) =>
      p && typeof p === 'object' && typeof (p as Record<string, unknown>).text === 'string'
        ? ((p as Record<string, unknown>).text as string)
        : '',
    )
    .join('');
}

export function createGeminiAdapter(options: GeminiAdapterOptions): AIProviderAdapter {
  const { config, transport, getApiKey, useProxy } = options;
  const baseUrl = (config.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const capabilities = new Set<ProviderCapability>(['vision', 'text', 'json-schema']);

  async function requireKey(): Promise<string> {
    const apiKey = config.apiKeyRef ? await getApiKey(config.apiKeyRef) : null;
    if (!apiKey) {
      throw new ComicFlipError('AI_NOT_CONFIGURED', `${config.name}: missing API key`);
    }
    return apiKey;
  }

  async function generateContent(input: {
    modelId: string;
    system: string;
    parts: GeminiPart[];
    schema: Record<string, unknown>;
    maxTokens: number;
    signal?: AbortSignal;
  }): Promise<string> {
    const apiKey = await requireKey();
    const cleanModel = input.modelId.replace(/^models\//, '');
    const res = await transport.request({
      url: `${baseUrl}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.headers ?? {}),
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: `${input.system}\nJSON Schema:\n${JSON.stringify(input.schema)}` }],
        },
        contents: [{ role: 'user', parts: input.parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
          maxOutputTokens: input.maxTokens,
        },
      }),
      signal: input.signal,
      useProxy,
    });
    assertHttpOk(res, config.id);
    return extractGeminiText(res.body);
  }

  return {
    id: config.id,
    kind: 'gemini',
    name: config.name,
    capabilities,

    async isConfigured(): Promise<boolean> {
      if (!config.apiKeyRef) return false;
      const key = await getApiKey(config.apiKeyRef);
      return Boolean(key?.trim());
    },

    async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
      const apiKey = await requireKey();
      const res = await transport.request({
        url: `${baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}`,
        method: 'GET',
        headers: { ...(config.headers ?? {}) },
        signal,
        useProxy,
      });
      assertHttpOk(res, config.id);

      let json: { models?: Array<Record<string, unknown>> };
      try {
        json = JSON.parse(res.body) as { models?: Array<Record<string, unknown>> };
      } catch {
        throw new ComicFlipError('AI_INVALID_RESPONSE', 'Gemini returned invalid /models JSON');
      }

      return (json.models ?? [])
        .filter((m) => {
          const methods = m.supportedGenerationMethods;
          return Array.isArray(methods) && methods.includes('generateContent');
        })
        .map((m) => {
          const rawName = typeof m.name === 'string' ? m.name : '';
          const id = rawName.replace(/^models\//, '');
          return {
            id,
            name: typeof m.displayName === 'string' ? m.displayName : id,
            supportsVision: true,
            ...(typeof m.inputTokenLimit === 'number' ? { contextLength: m.inputTokenLimit } : {}),
          };
        })
        .filter((m) => Boolean(m.id));
    },

    async translatePageVision(input) {
      const prompt = buildVisionPagePrompt({
        boxes: input.boxes,
        context: input.context,
        retry: input.retry,
        known: input.known,
      });
      const parts: GeminiPart[] = [
        { text: prompt.user },
        dataUrlToInlineData(input.image),
      ];
      for (const v of input.views ?? []) {
        parts.push({
          text:
            v.kind === 'sheet'
              ? `Zoomed contact sheet for box IDs: ${JSON.stringify(v.ids)}`
              : `Zoomed tile rect: ${JSON.stringify(v.rect)}`,
        });
        parts.push(dataUrlToInlineData(v.image));
      }
      const raw = await generateContent({
        modelId: input.modelId,
        system: prompt.system,
        parts,
        schema: prompt.schema,
        maxTokens: 6500,
        signal: input.signal,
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
      const raw = await generateContent({
        modelId: input.modelId,
        system: prompt.system,
        parts: [{ text: prompt.user }, dataUrlToInlineData(input.image)],
        schema: prompt.schema,
        maxTokens: 4000,
        signal: input.signal,
      });
      return parseOcrOutput(raw, input.boxes);
    },

    async translateText(input) {
      const prompt = buildTextTranslatePrompt({ items: input.items, context: input.context });
      const raw = await generateContent({
        modelId: input.modelId,
        system: prompt.system,
        parts: [{ text: prompt.user }],
        schema: prompt.schema,
        maxTokens: 4000,
        signal: input.signal,
      });
      return parseTextTranslateOutput(raw, input.items, {
        mangaAnchored: input.context.mangaAnchored,
        providerId: config.id,
        modelId: input.modelId,
      });
    },

    async translateCrop(input) {
      const prompt = buildCropPrompt(input.context);
      const raw = await generateContent({
        modelId: input.modelId,
        system: prompt.system,
        parts: [{ text: prompt.user }, dataUrlToInlineData(input.image)],
        schema: prompt.schema,
        maxTokens: 500,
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
      const parts: GeminiPart[] = [{ text: prompt.user }];
      if (input.image) {
        parts.push(dataUrlToInlineData(input.image));
      }
      const raw = await generateContent({
        modelId: input.modelId,
        system: prompt.system,
        parts,
        schema: prompt.schema,
        maxTokens: prompt.isMetadata ? 1400 : 600,
        signal: input.signal,
      });
      return parseAssistantOutput(raw, prompt.isMetadata);
    },
  };
}
