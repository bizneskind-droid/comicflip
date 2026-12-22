import { Capacitor, registerPlugin } from '@capacitor/core';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  createAnthropicAdapter,
  createChatGptOAuthAdapter,
  createGeminiAdapter,
  createOpenAICompatAdapter,
  PROVIDER_PRESETS,
  ProviderRegistry,
  TranslationPipeline,
} from '../ai';
import type {
  AIModelInfo,
  AIProviderAdapter,
  ChatGptOAuthPlugin,
  HttpTransport,
  ProviderConfig,
  TranslationPipelineConfig,
} from '../core/types';
import { createHttpTransport } from '../platform/http';
import { createSecretStore, type SecretStore } from '../platform/secrets';
import { useSettingsStore } from './settingsStore';

export const AI_STORAGE_KEY = 'cf2-ai-config';

export interface ProviderTestStatus {
  ok: boolean;
  modelCount?: number;
  message?: string;
  at: number;
}

export interface OAuthSessionInfo {
  available: boolean;
  connected: boolean;
  email?: string;
  pending: boolean;
  error?: string;
}

export interface AiState {
  providers: ProviderConfig[];
  pipeline: TranslationPipelineConfig;
  configuredIds: Record<string, boolean>;
  modelsByProvider: Record<string, AIModelInfo[]>;
  testingByProvider: Record<string, boolean>;
  testStatusByProvider: Record<string, ProviderTestStatus>;
  oauth: OAuthSessionInfo;
}

export interface AiActions {
  upsertProvider: (provider: ProviderConfig, apiKey?: string) => Promise<void>;
  removeProvider: (providerId: string) => Promise<void>;
  setProviderApiKey: (providerId: string, apiKey: string) => Promise<void>;
  refreshConfiguredStatuses: () => Promise<void>;
  fetchProviderModels: (
    providerId: string,
    httpTransport?: HttpTransport,
  ) => Promise<AIModelInfo[]>;
  testProviderConnection: (
    providerId: string,
    httpTransport?: HttpTransport,
  ) => Promise<ProviderTestStatus>;
  updatePipeline: (patch: Partial<TranslationPipelineConfig>) => void;
  buildRegistry: (httpTransport?: HttpTransport) => {
    registry: ProviderRegistry;
    pipeline: TranslationPipeline;
  };
  signInChatGptOAuth: () => Promise<void>;
  signOutChatGptOAuth: () => Promise<void>;
}

export type AiStore = AiState & AiActions;

const PRESET_IDS = new Set(PROVIDER_PRESETS.map((p) => p.id));

export function isPresetProvider(id: string): boolean {
  return PRESET_IDS.has(id);
}

function defaultProviders(): ProviderConfig[] {
  return PROVIDER_PRESETS.map((preset) => ({
    id: preset.id,
    kind: preset.kind,
    name: preset.name,
    enabled: true,
    baseUrl: preset.baseUrl,
    ...(preset.freeOnly !== undefined ? { freeOnly: preset.freeOnly } : {}),
  }));
}

const LEGACY_HARDCODED_MODELS = new Set([
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-5.4-mini',
  'gpt-5-nano',
  'claude-3-5-sonnet-20241022',
  'claude-3-5-haiku-20241022',
  'claude-sonnet-4-6',
  'claude-haiku-4-5-20251001',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'openrouter/free',
  'google/gemini-2.5-flash',
  'deepseek-chat',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.3-70b-versatile',
  'grok-2-vision-1212',
  'grok-3-mini',
  'grok-4',
  'grok-4-fast',
  'pixtral-12b-2409',
  'mistral-medium-latest',
  'mistral-small-latest',
  'meta-llama/Llama-Vision-Free',
  'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  'accounts/fireworks/models/llama-v3p2-11b-vision-instruct',
  'accounts/fireworks/models/llama-v3p3-70b-instruct',
  'llama3.2-vision',
  'qwen2.5:7b',
  'qwen2.5vl:7b',
  'qwen3:8b',
]);

function stripLegacyModel(id: string | undefined): string | undefined {
  return id && !LEGACY_HARDCODED_MODELS.has(id) ? id : undefined;
}

function mergeWithPresets(saved: ProviderConfig[] | undefined): ProviderConfig[] {
  const defaults = defaultProviders();
  if (!saved?.length) return defaults;
  const savedById = new Map(saved.map((p) => [p.id, p]));
  const merged = defaults.map((def) => {
    const existing = savedById.get(def.id);
    return existing ? { ...def, ...existing } : def;
  });
  for (const custom of saved) {
    if (!PRESET_IDS.has(custom.id)) {
      merged.push(custom);
    }
  }
  return merged;
}

const DEFAULT_PIPELINE: TranslationPipelineConfig = {
  mode: 'auto',
  visionProviderId: 'gemini',
  visionModelId: '',
  textProviderId: '',
  textModelId: '',
  maxConcurrency: 2,
};

let cachedOAuthPlugin: ChatGptOAuthPlugin | null | undefined;

export function getNativeOAuthPlugin(): ChatGptOAuthPlugin | null {
  if (!Capacitor.isNativePlatform()) return null;
  if (cachedOAuthPlugin !== undefined) return cachedOAuthPlugin;
  try {
    cachedOAuthPlugin = registerPlugin<ChatGptOAuthPlugin>('ChatGptOAuth');
  } catch {
    cachedOAuthPlugin = null;
  }
  return cachedOAuthPlugin;
}

let cachedSecretStore: SecretStore | null = null;

function getSecretStore(): SecretStore {
  if (!cachedSecretStore) {
    cachedSecretStore = createSecretStore({ oauthPlugin: getNativeOAuthPlugin });
  }
  return cachedSecretStore;
}

function defaultHttpTransport(): HttpTransport {
  return createHttpTransport({
    getCorsProxyUrl: () => {
      const s = useSettingsStore.getState();
      return s.useCorsProxy ? s.corsProxyUrl : undefined;
    },
    getProxyToken: () => {
      const s = useSettingsStore.getState();
      return s.useCorsProxy ? s.corsProxyToken : undefined;
    },
  });
}

function secretRefFor(providerId: string): string {
  return `provider:${providerId}`;
}

function createAdapterForConfig(
  config: ProviderConfig,
  transport: HttpTransport,
): AIProviderAdapter {
  const secrets = getSecretStore();
  const useProxy = config.kind !== 'ollama' && config.kind !== 'chatgpt-oauth';
  const getApiKey = (ref: string) => secrets.get(ref);

  switch (config.kind) {
    case 'anthropic':
      return createAnthropicAdapter({ config, transport, getApiKey, useProxy });
    case 'gemini':
      return createGeminiAdapter({ config, transport, getApiKey, useProxy });
    case 'chatgpt-oauth':
      return createChatGptOAuthAdapter({ plugin: getNativeOAuthPlugin(), transport });
    default:
      return createOpenAICompatAdapter({ config, transport, getApiKey, useProxy });
  }
}

function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return 2;
  return Math.max(1, Math.min(6, Math.round(value)));
}

export const useAiStore = create<AiStore>()(
  persist(
    (set, get) => ({
      providers: defaultProviders(),
      pipeline: { ...DEFAULT_PIPELINE },
      configuredIds: {},
      modelsByProvider: {},
      testingByProvider: {},
      testStatusByProvider: {},
      oauth: {
        available: Capacitor.isNativePlatform(),
        connected: false,
        pending: false,
      },

      async upsertProvider(provider, apiKey) {
        const secrets = getSecretStore();
        const next: ProviderConfig = { ...provider };
        if (apiKey !== undefined) {
          const ref = secretRefFor(provider.id);
          if (apiKey.trim()) {
            await secrets.set(ref, apiKey.trim());
            next.apiKeyRef = ref;
          } else {
            await secrets.delete(ref);
            next.apiKeyRef = undefined;
          }
        }

        set((state) => {
          const idx = state.providers.findIndex((p) => p.id === next.id);
          const providers =
            idx >= 0
              ? state.providers.map((p, i) => (i === idx ? next : p))
              : [...state.providers, next];
          return { providers };
        });

        await get().refreshConfiguredStatuses();
      },

      async removeProvider(providerId) {
        if (isPresetProvider(providerId)) return;
        const target = get().providers.find((p) => p.id === providerId);
        if (target?.apiKeyRef) {
          await getSecretStore().delete(target.apiKeyRef);
        }

        set((state) => {
          const providers = state.providers.filter((p) => p.id !== providerId);
          const nextPipeline = { ...state.pipeline };
          if (nextPipeline.visionProviderId === providerId) {
            nextPipeline.visionProviderId = 'gemini';
            nextPipeline.visionModelId = '';
          }
          if (nextPipeline.textProviderId === providerId) {
            nextPipeline.textProviderId = '';
            nextPipeline.textModelId = '';
          }
          const configuredIds = { ...state.configuredIds };
          delete configuredIds[providerId];
          const modelsByProvider = { ...state.modelsByProvider };
          delete modelsByProvider[providerId];
          const testStatusByProvider = { ...state.testStatusByProvider };
          delete testStatusByProvider[providerId];
          return {
            providers,
            pipeline: nextPipeline,
            configuredIds,
            modelsByProvider,
            testStatusByProvider,
          };
        });
      },

      async setProviderApiKey(providerId, apiKey) {
        const secrets = getSecretStore();
        const ref = secretRefFor(providerId);
        const trimmed = apiKey.trim();

        if (trimmed) {
          await secrets.set(ref, trimmed);
        } else {
          await secrets.delete(ref);
        }

        set((state) => ({
          providers: state.providers.map((p) =>
            p.id === providerId ? { ...p, apiKeyRef: trimmed ? ref : undefined } : p,
          ),
          configuredIds: {
            ...state.configuredIds,
            [providerId]: Boolean(trimmed),
          },
        }));
      },

      async refreshConfiguredStatuses() {
        const secrets = getSecretStore();
        const { providers } = get();
        const next: Record<string, boolean> = {};

        for (const p of providers) {
          if (p.kind === 'ollama') {
            next[p.id] = Boolean(p.baseUrl?.trim());
          } else if (p.kind === 'chatgpt-oauth') {
            next[p.id] = false;
          } else if (p.apiKeyRef) {
            next[p.id] = await secrets.has(p.apiKeyRef);
          } else {
            next[p.id] = false;
          }
        }

        const plugin = getNativeOAuthPlugin();
        if (plugin) {
          try {
            const oauthAdapter = createChatGptOAuthAdapter({
              plugin,
              transport: defaultHttpTransport(),
            });
            const session = await oauthAdapter.getActiveSession();
            const connected = await oauthAdapter.isConfigured();
            next['chatgpt-oauth'] = connected;
            set({
              configuredIds: next,
              oauth: {
                available: true,
                connected,
                email: session?.email,
                pending: false,
              },
            });
            return;
          } catch {
            // Leave OAuth disconnected on read failure.
          }
        }

        set((state) => ({
          configuredIds: next,
          oauth: { ...state.oauth, available: Boolean(plugin), pending: false },
        }));
      },

      async fetchProviderModels(providerId, httpTransport) {
        const config = get().providers.find((p) => p.id === providerId);
        if (!config) {
          throw new Error(`Provider "${providerId}" not found`);
        }

        set((state) => ({
          testingByProvider: { ...state.testingByProvider, [providerId]: true },
        }));

        try {
          const adapter = createAdapterForConfig(config, httpTransport ?? defaultHttpTransport());
          const models = await adapter.listModels();
          const firstPreferred =
            models.find((m) => m.supportsVision)?.id ?? models[0]?.id ?? '';
          set((state) => ({
            modelsByProvider: { ...state.modelsByProvider, [providerId]: models },
            pipeline:
              state.pipeline.visionProviderId === providerId &&
              !state.pipeline.visionModelId &&
              firstPreferred
                ? { ...state.pipeline, visionModelId: firstPreferred }
                : state.pipeline,
            testingByProvider: { ...state.testingByProvider, [providerId]: false },
            testStatusByProvider: {
              ...state.testStatusByProvider,
              [providerId]: { ok: true, modelCount: models.length, at: Date.now() },
            },
          }));
          return models;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to fetch models';
          set((state) => ({
            testingByProvider: { ...state.testingByProvider, [providerId]: false },
            testStatusByProvider: {
              ...state.testStatusByProvider,
              [providerId]: { ok: false, message, at: Date.now() },
            },
          }));
          throw err;
        }
      },

      async testProviderConnection(providerId, httpTransport) {
        try {
          const models = await get().fetchProviderModels(providerId, httpTransport);
          return { ok: true, modelCount: models.length, at: Date.now() };
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Connection failed';
          return { ok: false, message, at: Date.now() };
        }
      },

      updatePipeline(patch) {
        set((state) => ({
          pipeline: {
            ...state.pipeline,
            ...patch,
            maxConcurrency:
              patch.maxConcurrency !== undefined
                ? clampConcurrency(patch.maxConcurrency)
                : state.pipeline.maxConcurrency,
          },
        }));
      },

      buildRegistry(httpTransport) {
        const transport = httpTransport ?? defaultHttpTransport();
        const { providers, pipeline: pipelineConfig } = get();
        const registry = new ProviderRegistry();
        for (const p of providers) {
          if (!p.enabled) continue;
          registry.register(createAdapterForConfig(p, transport));
        }
        const pipeline = new TranslationPipeline(registry, pipelineConfig);
        return { registry, pipeline };
      },

      async signInChatGptOAuth() {
        const plugin = getNativeOAuthPlugin();
        if (!plugin) {
          set((state) => ({
            oauth: {
              ...state.oauth,
              available: false,
              pending: false,
              error: 'ChatGPT OAuth is only available in the Android app.',
            },
          }));
          return;
        }
        set((state) => ({
          oauth: { ...state.oauth, pending: true, error: undefined },
        }));
        try {
          const adapter = createChatGptOAuthAdapter({
            plugin,
            transport: defaultHttpTransport(),
          });
          const session = await adapter.signIn();
          set((state) => ({
            configuredIds: { ...state.configuredIds, 'chatgpt-oauth': true },
            oauth: {
              available: true,
              connected: true,
              email: session.email,
              pending: false,
            },
          }));
        } catch (err) {
          set((state) => ({
            oauth: {
              ...state.oauth,
              pending: false,
              error: err instanceof Error ? err.message : 'OAuth sign-in failed',
            },
          }));
        }
      },

      async signOutChatGptOAuth() {
        const plugin = getNativeOAuthPlugin();
        if (!plugin) return;
        try {
          const adapter = createChatGptOAuthAdapter({
            plugin,
            transport: defaultHttpTransport(),
          });
          await adapter.signOut();
        } finally {
          set((state) => ({
            configuredIds: { ...state.configuredIds, 'chatgpt-oauth': false },
            oauth: {
              available: true,
              connected: false,
              pending: false,
            },
          }));
        }
      },
    }),
    {
      name: AI_STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        providers: state.providers,
        pipeline: state.pipeline,
      }),
      migrate: (persisted, version) => {
        const data = persisted as Partial<Pick<AiState, 'providers' | 'pipeline'>> | undefined;
        if (!data || version >= 2) return data ?? {};
        return {
          ...data,
          providers: data.providers?.map((p) =>
            PRESET_IDS.has(p.id)
              ? {
                  ...p,
                  defaultVisionModel: stripLegacyModel(p.defaultVisionModel),
                  defaultTextModel: stripLegacyModel(p.defaultTextModel),
                }
              : p,
          ),
          pipeline: data.pipeline
            ? {
                ...data.pipeline,
                visionModelId: stripLegacyModel(data.pipeline.visionModelId) ?? '',
                textModelId: stripLegacyModel(data.pipeline.textModelId) ?? '',
              }
            : undefined,
        };
      },
      merge: (persisted, current) => {
        const data = persisted as Partial<Pick<AiState, 'providers' | 'pipeline'>> | undefined;
        return {
          ...current,
          providers: mergeWithPresets(data?.providers),
          pipeline: data?.pipeline
            ? {
                ...DEFAULT_PIPELINE,
                ...data.pipeline,
                maxConcurrency: clampConcurrency(data.pipeline.maxConcurrency),
              }
            : current.pipeline,
        };
      },
    },
  ),
);
