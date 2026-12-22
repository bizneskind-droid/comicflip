import type { ProviderKind } from '../../core/types';

export interface ProviderPreset {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  requiresApiKey: boolean;
  defaultVisionModel?: string;
  defaultTextModel?: string;
  suggestedVisionModels?: ReadonlyArray<string>;
  suggestedTextModels?: ReadonlyArray<string>;
  freeOnly?: boolean;
  notes?: string;
}

export const PROVIDER_PRESETS: ReadonlyArray<ProviderPreset> = [
  {
    id: 'openai',
    kind: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    defaultVisionModel: 'gpt-5.4-mini',
    defaultTextModel: 'gpt-5-nano',
    suggestedVisionModels: ['gpt-5.4-mini', 'gpt-5.4', 'gpt-4.1-mini'],
    suggestedTextModels: ['gpt-5-nano', 'gpt-5.4-mini', 'gpt-4.1-nano'],
  },
  {
    id: 'anthropic',
    kind: 'anthropic',
    name: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    requiresApiKey: true,
    defaultVisionModel: 'claude-sonnet-4-6',
    defaultTextModel: 'claude-haiku-4-5-20251001',
    suggestedVisionModels: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5-20251001'],
    suggestedTextModels: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6'],
  },
  {
    id: 'gemini',
    kind: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    requiresApiKey: true,
    defaultVisionModel: 'gemini-2.5-flash',
    defaultTextModel: 'gemini-2.5-flash-lite',
    suggestedVisionModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'],
    suggestedTextModels: ['gemini-2.5-flash-lite', 'gemini-2.5-flash'],
  },
  {
    id: 'openrouter',
    kind: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    defaultVisionModel: 'google/gemini-2.5-flash',
    defaultTextModel: 'openrouter/free',
    suggestedVisionModels: [
      'google/gemini-2.5-flash',
      'anthropic/claude-sonnet-4.6',
      'openai/gpt-5.4-mini',
      'openrouter/free',
    ],
    suggestedTextModels: [
      'openrouter/free',
      'deepseek/deepseek-chat-v3-0324',
      'google/gemini-2.5-flash-lite',
    ],
    freeOnly: false,
  },
  {
    id: 'deepseek',
    kind: 'openai-compat',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    defaultTextModel: 'deepseek-chat',
    suggestedTextModels: ['deepseek-chat', 'deepseek-reasoner'],
    notes: 'Text-only translation (great as Step B in 2-step mode)',
  },
  {
    id: 'groq',
    kind: 'openai-compat',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
    defaultVisionModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
    defaultTextModel: 'llama-3.3-70b-versatile',
  },
  {
    id: 'xai',
    kind: 'openai-compat',
    name: 'xAI (Grok)',
    baseUrl: 'https://api.x.ai/v1',
    requiresApiKey: true,
    defaultVisionModel: 'grok-4',
    defaultTextModel: 'grok-4-fast',
    suggestedVisionModels: ['grok-4', 'grok-4-fast'],
    suggestedTextModels: ['grok-4-fast', 'grok-3-mini'],
  },
  {
    id: 'mistral',
    kind: 'openai-compat',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
    defaultVisionModel: 'mistral-medium-latest',
    defaultTextModel: 'mistral-small-latest',
    suggestedVisionModels: ['mistral-medium-latest', 'pixtral-large-latest'],
  },
  {
    id: 'together',
    kind: 'openai-compat',
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    requiresApiKey: true,
    defaultVisionModel: 'meta-llama/Llama-Vision-Free',
    defaultTextModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  },
  {
    id: 'fireworks',
    kind: 'openai-compat',
    name: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    requiresApiKey: true,
    defaultVisionModel: 'accounts/fireworks/models/llama-v3p2-11b-vision-instruct',
    defaultTextModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
  },
  {
    id: 'ollama',
    kind: 'ollama',
    name: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    requiresApiKey: false,
    defaultVisionModel: 'qwen2.5vl:7b',
    defaultTextModel: 'qwen3:8b',
    suggestedVisionModels: ['qwen2.5vl:7b', 'gemma3:12b'],
    suggestedTextModels: ['qwen3:8b', 'gemma3:4b'],
  },
  {
    id: 'lm-studio',
    kind: 'ollama',
    name: 'LM Studio (Local)',
    baseUrl: 'http://127.0.0.1:1234/v1',
    requiresApiKey: false,
  },
  {
    id: 'chatgpt-oauth',
    kind: 'chatgpt-oauth',
    name: 'ChatGPT Plan (Android OAuth)',
    requiresApiKey: false,
    defaultVisionModel: 'gpt-5.4-mini',
    defaultTextModel: 'gpt-5.4-mini',
    notes: 'Official OpenAI SIWC OAuth flow on Android',
  },
];
