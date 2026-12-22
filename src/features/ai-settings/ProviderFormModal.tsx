import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AIModelInfo, ProviderConfig } from '../../core/types';
import { Button, Modal } from '../../design';
import { t } from '../../i18n';
import { isPresetProvider, useAiStore } from '../../state/aiStore';
import { useSettingsStore } from '../../state/settingsStore';

export interface ProviderFormModalProps {
  open: boolean;
  provider: ProviderConfig | null; // null => create custom OpenAI-compatible provider
  onClose: () => void;
}

function slugifyId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `custom-${base || 'provider'}-${Date.now().toString(36).slice(-4)}`;
}

function parseHeadersInput(raw: string): { ok: true; value: Record<string, string> | undefined } | { ok: false; error: string } {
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
  const isOAuth = provider?.kind === 'chatgpt-oauth';
  const isOpenRouter = provider?.kind === 'openrouter';
  const isOllama = provider?.kind === 'ollama';
  const hasExistingKey = provider ? Boolean(configuredIds[provider.id]) : false;

  useEffect(() => {
    if (!open) return;
    setName(provider?.name ?? '');
    setBaseUrl(provider?.baseUrl ?? '');
    setApiKey('');
    setClearSavedKey(false);
    setHeadersJson(provider?.headers ? JSON.stringify(provider.headers, null, 2) : '');
    setEnabled(provider?.enabled ?? true);
    setFreeOnly(Boolean(provider?.freeOnly));
    setVisionModel(provider?.defaultVisionModel ?? '');
    setTextModel(provider?.defaultTextModel ?? '');
    setError(null);
    setDiscoveredModels(provider ? (modelsByProvider[provider.id] ?? []) : []);
  }, [open, provider, modelsByProvider]);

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
          ? 'Сначала сохраните провайдер, чтобы загрузить список моделей.'
          : 'Save the provider first to fetch its model list.',
      );
      return;
    }
    setError(null);
    setFetching(true);
    try {
      // Save current key/URL edits before probing so discovery uses the latest config.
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
  const textModels = discoveredModels;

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
        <div className="cf-field">
          <label className="cf-field__label" htmlFor="cf-prov-name">
            {locale === 'ru' ? 'Название' : 'Name'}
          </label>
          <input
            id="cf-prov-name"
            className="cf-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isPreset ? provider?.name : 'My OpenAI-compatible API'}
          />
        </div>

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
                    ? '•••••••• (сохранён, введите новый для замены)'
                    : '•••••••• (saved, enter a new key to replace)'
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
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setClearSavedKey((v) => !v)}
                >
                  {clearSavedKey
                    ? t(locale, 'common.cancel')
                    : t(locale, 'common.delete')}
                </Button>
              </div>
            ) : null}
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

        <label className="cf-checkbox-label">
          <input
            type="checkbox"
            className="cf-checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>{locale === 'ru' ? 'Включён в списке роутинга' : 'Enabled for routing'}</span>
        </label>

        <div className="cf-modal-inline">
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-prov-vision">
              {t(locale, 'ai.modelVision')}
            </label>
            <input
              id="cf-prov-vision"
              list={`${modelOptionsId}-vision`}
              className="cf-input cf-input--mono"
              value={visionModel}
              onChange={(e) => setVisionModel(e.target.value)}
              placeholder="gpt-4.1-mini"
            />
            <datalist id={`${modelOptionsId}-vision`}>
              {(visionModels.length ? visionModels : discoveredModels).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </datalist>
          </div>

          <Button
            variant="secondary"
            disabled={fetching || !provider}
            iconLeft={<RefreshCw size={14} aria-hidden="true" />}
            onClick={() => void handleFetchModels()}
          >
            {fetching ? t(locale, 'common.loading') : locale === 'ru' ? 'Модели' : 'Fetch'}
          </Button>
        </div>

        <div className="cf-field">
          <label className="cf-field__label" htmlFor="cf-prov-text">
            {t(locale, 'ai.modelText')}
          </label>
          <input
            id="cf-prov-text"
            list={`${modelOptionsId}-text`}
            className="cf-input cf-input--mono"
            value={textModel}
            onChange={(e) => setTextModel(e.target.value)}
            placeholder="deepseek-chat"
          />
          <datalist id={`${modelOptionsId}-text`}>
            {textModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </datalist>
          {discoveredModels.length > 0 ? (
            <p className="cf-field__hint">
              {locale === 'ru'
                ? `Найдено моделей: ${discoveredModels.length} (можно выбрать или ввести ID вручную).`
                : `Discovered ${discoveredModels.length} models (pick from list or enter ID manually).`}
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

        {error ? (
          <p className="cf-field__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
