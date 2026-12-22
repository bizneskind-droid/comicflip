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

export interface AnthropicAdapterOptions {
  config: ProviderConfig;
  transport: HttpTransport;
  getApiKey: (apiKeyRef: string) => Promise<string | null>;
  useProxy?: boolean;
}

const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2023-06-01';

const FALLBACK_MODELS: AIModelInfo[] = [
  { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4', supportsVision: true },
  { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', supportsVision: true },
  { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku', supportsVision: true },
];

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

function dataUrlToImageBlock(dataUrl: string): AnthropicBlock {
  const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl);
  if (!match?.[1] || !match[2]) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Invalid image data URL for Anthropic');
  }
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: match[1],
      data: match[2],
    },
  };
}

function extractMessageText(body: string): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Anthropic returned invalid JSON');
  }
  const content = json.content;
  if (!Array.isArray(content)) {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'Anthropic response missing content array');
  }
  return content
    .map((block) =>
      block &&
      typeof block === 'object' &&
      (block as Record<string, unknown>).type === 'text' &&
      typeof (block as Record<string, unknown>).text === 'string'
        ? ((block as Record<string, unknown>).text as string)
        : '',
    )
    .join('');
}

export function createAnthropicAdapter(options: AnthropicAdapterOptions): AIProviderAdapter {
  const { config, transport, getApiKey, useProxy } = options;
  const baseUrl = (config.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const capabilities = new Set<ProviderCapability>(['vision', 'text']);

  async function resolveHeaders(): Promise<Record<string, string>> {
    const apiKey = config.apiKeyRef ? await getApiKey(config.apiKeyRef) : null;
    if (!apiKey) {
      throw new ComicFlipError('AI_NOT_CONFIGURED', `${config.name}: missing API key`);
    }
    return {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(config.headers ?? {}),
    };
  }

  async function sendMessage(input: {
    modelId: string;
    system: string;
    blocks: AnthropicBlock[];
    schema: Record<string, unknown>;
    maxTokens: number;
    signal?: AbortSignal;
  }): Promise<string> {
    const headers = await resolveHeaders();
    const res = await transport.request({
      url: `${baseUrl}/v1/messages`,
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.modelId,
        max_tokens: input.maxTokens,
        temperature: 0.2,
        system: `${input.system}\nJSON Schema:\n${JSON.stringify(input.schema)}`,
        messages: [{ role: 'user', content: input.blocks }],
      }),
      signal: input.signal,
      useProxy,
    });
    assertHttpOk(res, config.id);
    return extractMessageText(res.body);
  }

  return {
    id: config.id,
    kind: 'anthropic',
    name: config.name,
    capabilities,

    async isConfigured(): Promise<boolean> {
      if (!config.apiKeyRef) return false;
      const key = await getApiKey(config.apiKeyRef);
      return Boolean(key?.trim());
    },

    async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
      try {
        const headers = await resolveHeaders();
        const res = await transport.request({
          url: `${baseUrl}/v1/models`,
          method: 'GET',
          headers,
          signal,
          useProxy,
        });
        assertHttpOk(res, config.id);
        const json = JSON.parse(res.body) as { data?: Array<Record<string, unknown>> };
        const items = (json.data ?? [])
          .filter((m): m is Record<string, unknown> => typeof m?.id === 'string')
          .map((m) => ({
            id: m.id as string,
            name: typeof m.display_name === 'string' ? m.display_name : (m.id as string),
            supportsVision: true,
          }));
        return items.length ? items : FALLBACK_MODELS;
      } catch {
        return FALLBACK_MODELS;
      }
    },

    async translatePageVision(input) {
      const prompt = buildVisionPagePrompt({
        boxes: input.boxes,
        context: input.context,
        retry: input.retry,
        known: input.known,
      });
      const blocks: AnthropicBlock[] = [
        { type: 'text', text: prompt.user },
        dataUrlToImageBlock(input.image),
      ];
      for (const v of input.views ?? []) {
        blocks.push({
          type: 'text',
          text:
            v.kind === 'sheet'
              ? `Zoomed contact sheet for box IDs: ${JSON.stringify(v.ids)}`
              : `Zoomed tile rect: ${JSON.stringify(v.rect)}`,
        });
        blocks.push(dataUrlToImageBlock(v.image));
      }
      const raw = await sendMessage({
        modelId: input.modelId,
        system: prompt.system,
        blocks,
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
      const raw = await sendMessage({
        modelId: input.modelId,
        system: prompt.system,
        blocks: [{ type: 'text', text: prompt.user }, dataUrlToImageBlock(input.image)],
        schema: prompt.schema,
        maxTokens: 4000,
        signal: input.signal,
      });
      return parseOcrOutput(raw, input.boxes);
    },

    async translateText(input) {
      const prompt = buildTextTranslatePrompt({ items: input.items, context: input.context });
      const raw = await sendMessage({
        modelId: input.modelId,
        system: prompt.system,
        blocks: [{ type: 'text', text: prompt.user }],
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
      const raw = await sendMessage({
        modelId: input.modelId,
        system: prompt.system,
        blocks: [{ type: 'text', text: prompt.user }, dataUrlToImageBlock(input.image)],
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
      const blocks: AnthropicBlock[] = [{ type: 'text', text: prompt.user }];
      if (input.image) {
        blocks.push(dataUrlToImageBlock(input.image));
      }
      const raw = await sendMessage({
        modelId: input.modelId,
        system: prompt.system,
        blocks,
        schema: prompt.schema,
        maxTokens: prompt.isMetadata ? 1400 : 600,
        signal: input.signal,
      });
      return parseAssistantOutput(raw, prompt.isMetadata);
    },
  };
}
