import type { ProviderKind } from '../../core/types';

export interface ProviderPreset {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  requiresApiKey: boolean;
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
  },
  {
    id: 'anthropic',
    kind: 'anthropic',
    name: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    requiresApiKey: true,
  },
  {
    id: 'gemini',
    kind: 'gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    kind: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    freeOnly: false,
  },
  {
    id: 'deepseek',
    kind: 'openai-compat',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    notes: 'Text-only translation (great as Step B in 2-step mode)',
  },
  {
    id: 'groq',
    kind: 'openai-compat',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
  },
  {
    id: 'xai',
    kind: 'openai-compat',
    name: 'xAI (Grok)',
    baseUrl: 'https://api.x.ai/v1',
    requiresApiKey: true,
  },
  {
    id: 'mistral',
    kind: 'openai-compat',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
  },
  {
    id: 'together',
    kind: 'openai-compat',
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    requiresApiKey: true,
  },
  {
    id: 'fireworks',
    kind: 'openai-compat',
    name: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    requiresApiKey: true,
  },
  {
    id: 'ollama',
    kind: 'ollama',
    name: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    requiresApiKey: false,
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
