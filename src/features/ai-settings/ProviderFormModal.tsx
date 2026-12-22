import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PROVIDER_PRESETS } from '../../ai';
import type { AIModelInfo, ProviderConfig } from '../../core/types';
import { Button, Modal } from '../../design';
import { t } from '../../i18n';
import { isPresetProvider, useAiStore } from '../../state/aiStore';
import { useSettingsStore } from '../../state/settingsStore';

export interface ProviderFormModalProps {
  open: boolean;
  provider: ProviderConfig | null;
  onClose: () => void;
}

const PRESET_BY_ID = new Map(PROVIDER_PRESETS.map((p) => [p.id, p]));

function slugifyId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `custom-${base || 'provider'}-${Date.now().toString(36).slice(-4)}`;
}

function parseHeadersInput(
  raw: string,
): { ok: true; value: Record<string, string> | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: 'Headers must be a JSON object of string values' };
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== 'string') {
        return { ok: false, error: `Header "${k}" must be a string` };
      }
      out[k] = v;
    }
    return { ok: true, value: out };
  } catch {
    return { ok: false, error: 'Invalid JSON syntax' };
  }
}

export function ProviderFormModal({ open, provider, onClose }: ProviderFormModalProps) {
  const locale = useSettingsStore((s) => s.locale);
  const upsertProvider = useAiStore((s) => s.upsertProvider);
  const configuredIds = useAiStore((s) => s.configuredIds);
  const modelsByProvider = useAiStore((s) => s.modelsByProvider);
  const fetchProviderModels = useAiStore((s) => s.fetchProviderModels);

  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearSavedKey, setClearSavedKey] = useState(false);
  const [headersJson, setHeadersJson] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [freeOnly, setFreeOnly] = useState(false);
  const [visionModel, setVisionModel] = useState('');
  const [textModel, setTextModel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<AIModelInfo[]>([]);

  const isEdit = provider !== null;
  const isPreset = provider ? isPresetProvider(provider.id) : false;
  const preset = provider ? PRESET_BY_ID.get(provider.id) : undefined;
  const isOAuth = provider?.kind === 'chatgpt-oauth';
  const isOpenRouter = provider?.kind === 'openrouter';
  const isOllama = provider?.kind === 'ollama';
  const hasExistingKey = provider ? Boolean(configuredIds[provider.id]) : false;

  const suggestedVisionModels = Array.from(
    new Set([
      ...(preset?.suggestedVisionModels ?? []),
      ...(preset?.defaultVisionModel ? [preset.defaultVisionModel] : []),
    ]),
  );

  const suggestedTextModels = Array.from(
    new Set([
      ...(preset?.suggestedTextModels ?? []),
      ...(preset?.defaultTextModel ? [preset.defaultTextModel] : []),
    ]),
  );

  useEffect(() => {
    if (!open) return;
    setName(provider?.name ?? '');
    setBaseUrl(provider?.baseUrl ?? '');
    setApiKey('');
    setClearSavedKey(false);
    setHeadersJson(provider?.headers ? JSON.stringify(provider.headers, null, 2) : '');
    setEnabled(provider?.enabled ?? true);
    setFreeOnly(Boolean(provider?.freeOnly));
    setVisionModel(provider?.defaultVisionModel ?? preset?.defaultVisionModel ?? '');
    setTextModel(provider?.defaultTextModel ?? preset?.defaultTextModel ?? '');
    setError(null);
    setDiscoveredModels(provider ? (modelsByProvider[provider.id] ?? []) : []);
  }, [open, provider, preset, modelsByProvider]);

  async function handleSave() {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(locale === 'ru' ? 'Укажите название провайдера.' : 'Provider name is required.');
      return;
    }

    const headersResult = parseHeadersInput(headersJson);
    if (!headersResult.ok) {
      setError(headersResult.error);
      return;
    }

    const id = provider?.id ?? slugifyId(trimmedName);
    const next: ProviderConfig = {
      id,
      kind: provider?.kind ?? 'openai-compat',
      name: trimmedName,
      enabled,
      baseUrl: baseUrl.trim() || undefined,
      apiKeyRef: provider?.apiKeyRef,
      headers: headersResult.value,
      defaultVisionModel: visionModel.trim() || undefined,
      defaultTextModel: textModel.trim() || undefined,
      ...(isOpenRouter ? { freeOnly } : {}),
    };

    const keyUpdate = isOAuth
      ? undefined
      : apiKey.trim()
        ? apiKey.trim()
        : clearSavedKey
          ? ''
          : undefined;

    await upsertProvider(next, keyUpdate);
    onClose();
  }

  async function handleFetchModels() {
    if (!provider) {
      setError(
        locale === 'ru'
          ? 'Сначала сохраните провайдер, чтобы загрузить модели.'
          : 'Save the provider first to fetch its model list.',
      );
      return;
    }
    setError(null);
    setFetching(true);
    try {
      const headersResult = parseHeadersInput(headersJson);
      if (!headersResult.ok) {
        setError(headersResult.error);
        return;
      }
      await upsertProvider(
        {
          ...provider,
          name: name.trim() || provider.name,
          baseUrl: baseUrl.trim() || undefined,
          headers: headersResult.value,
          ...(isOpenRouter ? { freeOnly } : {}),
        },
        apiKey.trim() ? apiKey.trim() : clearSavedKey ? '' : undefined,
      );
      const models = await fetchProviderModels(provider.id);
      setDiscoveredModels(models);
      setApiKey('');
      setClearSavedKey(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch models');
    } finally {
      setFetching(false);
    }
  }

  const modelOptionsId = provider ? `cf-models-${provider.id}` : 'cf-models-custom';
  const visionModels = discoveredModels.filter((m) => m.supportsVision);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      closeLabel={t(locale, 'common.close')}
      title={isEdit ? provider.name : t(locale, 'ai.customEndpoint')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t(locale, 'common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void handleSave()}>
            {t(locale, 'common.save')}
          </Button>
        </>
      }
    >
      <div className="cf-modal-form">
        {!isPreset ? (
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-prov-name">
              {locale === 'ru' ? 'Название' : 'Name'}
            </label>
            <input
              id="cf-prov-name"
              className="cf-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My OpenAI-compatible API"
            />
          </div>
        ) : null}

        {!isOAuth && !isOllama ? (
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-prov-key">
              {t(locale, 'ai.apiKey')}
            </label>
            <input
              id="cf-prov-key"
              type="password"
              autoComplete="off"
              className="cf-input cf-input--mono"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (e.target.value) setClearSavedKey(false);
              }}
              placeholder={
                hasExistingKey && !clearSavedKey
                  ? locale === 'ru'
                    ? 'Сохранён — введите новый для замены'
                    : 'Saved — enter a new key to replace'
                  : 'sk-...'
              }
            />
            {hasExistingKey ? (
              <div className="cf-toggle-row">
                <span className="cf-field__hint">
                  {clearSavedKey
                    ? locale === 'ru'
                      ? 'Ключ будет удалён при сохранении'
                      : 'Key will be deleted on save'
                    : locale === 'ru'
                      ? 'Ключ зашифрован локально (AES-GCM)'
                      : 'Key is encrypted locally (AES-GCM)'}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setClearSavedKey((v) => !v)}>
                  {clearSavedKey ? t(locale, 'common.cancel') : t(locale, 'common.delete')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {!isOAuth ? (
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-prov-url">
              {t(locale, 'ai.baseUrl')}
            </label>
            <input
              id="cf-prov-url"
              className="cf-input cf-input--mono"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.example.com/v1"
            />
          </div>
        ) : null}

        {isOpenRouter ? (
          <label className="cf-checkbox-label">
            <input
              type="checkbox"
              className="cf-checkbox"
              checked={freeOnly}
              onChange={(e) => setFreeOnly(e.target.checked)}
            />
            <span>{t(locale, 'ai.freeOnly')}</span>
          </label>
        ) : null}

        <div className="cf-field">
          <div className="cf-field-head">
            <label className="cf-field__label" htmlFor="cf-prov-vision">
              {t(locale, 'ai.modelVision')}
            </label>
            <Button
              variant="secondary"
              size="sm"
              disabled={fetching || !provider}
              iconLeft={<RefreshCw size={13} aria-hidden="true" />}
              onClick={() => void handleFetchModels()}
            >
              {fetching
                ? t(locale, 'common.loading')
                : locale === 'ru'
                  ? 'Загрузить модели с API'
                  : 'Fetch models from API'}
            </Button>
          </div>

          {suggestedVisionModels.length > 0 ? (
            <div className="cf-chip-row">
              {suggestedVisionModels.map((modelId) => (
                <button
                  key={modelId}
                  type="button"
                  aria-pressed={visionModel === modelId}
                  className={`cf-model-chip${visionModel === modelId ? ' cf-model-chip--active' : ''}`}
                  onClick={() => setVisionModel(modelId)}
                >
                  {modelId}
                </button>
              ))}
            </div>
          ) : null}

          <input
            id="cf-prov-vision"
            list={`${modelOptionsId}-vision`}
            className="cf-input cf-input--mono"
            value={visionModel}
            onChange={(e) => setVisionModel(e.target.value)}
            placeholder={preset?.defaultVisionModel ?? 'gpt-5.4-mini'}
          />
          <datalist id={`${modelOptionsId}-vision`}>
            {(visionModels.length ? visionModels : discoveredModels).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </datalist>
        </div>

        <div className="cf-field">
          <label className="cf-field__label" htmlFor="cf-prov-text">
            {t(locale, 'ai.modelText')}
          </label>

          {suggestedTextModels.length > 0 ? (
            <div className="cf-chip-row">
              {suggestedTextModels.map((modelId) => (
                <button
                  key={modelId}
                  type="button"
                  aria-pressed={textModel === modelId}
                  className={`cf-model-chip${textModel === modelId ? ' cf-model-chip--active' : ''}`}
                  onClick={() => setTextModel(modelId)}
                >
                  {modelId}
                </button>
              ))}
            </div>
          ) : null}

          <input
            id="cf-prov-text"
            list={`${modelOptionsId}-text`}
            className="cf-input cf-input--mono"
            value={textModel}
            onChange={(e) => setTextModel(e.target.value)}
            placeholder={preset?.defaultTextModel ?? 'deepseek-chat'}
          />
          <datalist id={`${modelOptionsId}-text`}>
            {discoveredModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </datalist>
          {discoveredModels.length > 0 ? (
            <p className="cf-field__hint">
              {locale === 'ru'
                ? `Найдено моделей: ${discoveredModels.length}.`
                : `Discovered ${discoveredModels.length} models.`}
            </p>
          ) : null}
        </div>

        {!isOAuth ? (
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-prov-headers">
              {locale === 'ru' ? 'Доп. заголовки (JSON)' : 'Custom headers (JSON)'}
            </label>
            <textarea
              id="cf-prov-headers"
              className="cf-textarea cf-textarea--mono"
              value={headersJson}
              onChange={(e) => setHeadersJson(e.target.value)}
              placeholder={'{\n  "HTTP-Referer": "https://comicflip.app"\n}'}
            />
          </div>
        ) : null}

        <label className="cf-checkbox-label">
          <input
            type="checkbox"
            className="cf-checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>{locale === 'ru' ? 'Включён в списке провайдеров' : 'Enabled for routing'}</span>
        </label>

        {error ? (
          <p className="cf-field__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
