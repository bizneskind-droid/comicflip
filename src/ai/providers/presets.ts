import type { ProviderKind } from '../../core/types';

export interface ProviderPreset {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  requiresApiKey: boolean;
  defaultVisionModel?: string;
  defaultTextModel?: string;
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
    defaultVisionModel: 'gpt-4.1-mini',
    defaultTextModel: 'gpt-4.1-nano',
  },
  {
    id: 'anthropic',
    kind: 'anthropic',
    name: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    requiresApiKey: true,
    defaultVisionModel: 'claude-3-5-sonnet-20241022',
    defaultTextModel: 'claude-3-5-haiku-20241022',
  },
  {
    id: 'gemini',
    kind: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    requiresApiKey: true,
    defaultVisionModel: 'gemini-2.0-flash',
    defaultTextModel: 'gemini-2.0-flash-lite',
  },
  {
    id: 'openrouter',
    kind: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    defaultVisionModel: 'openrouter/free',
    defaultTextModel: 'openrouter/free',
    freeOnly: false,
  },
  {
    id: 'deepseek',
    kind: 'openai-compat',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    defaultTextModel: 'deepseek-chat',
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
    defaultVisionModel: 'grok-2-vision-1212',
    defaultTextModel: 'grok-3-mini',
  },
  {
    id: 'mistral',
    kind: 'openai-compat',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
    defaultVisionModel: 'pixtral-12b-2409',
    defaultTextModel: 'mistral-small-latest',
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
    defaultVisionModel: 'llama3.2-vision',
    defaultTextModel: 'qwen2.5:7b',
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
    notes: 'Official OpenAI SIWC OAuth flow on Android',
  },
];
