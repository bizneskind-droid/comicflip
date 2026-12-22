import { useEffect, useState } from 'react';
import { ChevronDown, Plus, RefreshCw, Settings2, ShieldCheck, Trash2 } from 'lucide-react';
import { PROVIDER_PRESETS } from '../../ai';
import type { ProviderConfig, TranslationPipelineConfig } from '../../core/types';
import { Button } from '../../design';
import { t } from '../../i18n';
import { isPresetProvider, useAiStore } from '../../state/aiStore';
import { useSettingsStore } from '../../state/settingsStore';
import { ProviderFormModal } from './ProviderFormModal';
import './ai-settings.css';

const PRIMARY_PRESET_IDS = new Set([
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'xai',
  'deepseek',
  'chatgpt-oauth',
]);

const CONCURRENCY_STEPS = [1, 2, 3, 4, 6] as const;

const PIPELINE_MODES: Array<{
  id: TranslationPipelineConfig['mode'];
  ru: string;
  en: string;
}> = [
  { id: 'auto', ru: 'Авто', en: 'Auto' },
  { id: '1-step-vision', ru: '1 шаг', en: '1 step' },
  { id: '2-step-ocr-translate', ru: '2 шага', en: '2 steps' },
];

const PRESET_BY_ID = new Map(PROVIDER_PRESETS.map((p) => [p.id, p]));

export function AiSettingsPage() {
  const locale = useSettingsStore((s) => s.locale);
  const providers = useAiStore((s) => s.providers);
  const pipeline = useAiStore((s) => s.pipeline);
  const configuredIds = useAiStore((s) => s.configuredIds);
  const modelsByProvider = useAiStore((s) => s.modelsByProvider);
  const testingByProvider = useAiStore((s) => s.testingByProvider);
  const testStatusByProvider = useAiStore((s) => s.testStatusByProvider);
  const oauth = useAiStore((s) => s.oauth);

  const refreshConfiguredStatuses = useAiStore((s) => s.refreshConfiguredStatuses);
  const testProviderConnection = useAiStore((s) => s.testProviderConnection);
  const removeProvider = useAiStore((s) => s.removeProvider);
  const updatePipeline = useAiStore((s) => s.updatePipeline);
  const signInChatGptOAuth = useAiStore((s) => s.signInChatGptOAuth);
  const signOutChatGptOAuth = useAiStore((s) => s.signOutChatGptOAuth);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProviderConfig | null>(null);
  const [showMore, setShowMore] = useState(false);

  useEffect(() => {
    void refreshConfiguredStatuses();
  }, [refreshConfiguredStatuses]);

  const activeProvider =
    providers.find((p) => p.id === pipeline.visionProviderId) ?? providers[0];
  const activePreset = activeProvider ? PRESET_BY_ID.get(activeProvider.id) : undefined;
  const activeConfigured = activeProvider ? Boolean(configuredIds[activeProvider.id]) : false;
  const activeTesting = activeProvider ? Boolean(testingByProvider[activeProvider.id]) : false;
  const activeTestStatus = activeProvider ? testStatusByProvider[activeProvider.id] : undefined;
  const activeFetchedModels = activeProvider ? (modelsByProvider[activeProvider.id] ?? []) : [];

  const suggestedVisionModels: string[] = Array.from(
    new Set([
      ...(activePreset?.suggestedVisionModels ?? []),
      ...(activeProvider?.defaultVisionModel ? [activeProvider.defaultVisionModel] : []),
    ]),
  );

  const textProviderId = pipeline.textProviderId || '';
  const textProvider = textProviderId
    ? providers.find((p) => p.id === textProviderId)
    : activeProvider;
  const textPreset = textProvider ? PRESET_BY_ID.get(textProvider.id) : undefined;
  const textFetchedModels = textProvider ? (modelsByProvider[textProvider.id] ?? []) : [];
  const suggestedTextModels: string[] = Array.from(
    new Set([
      ...(textPreset?.suggestedTextModels ?? []),
      ...(textProvider?.defaultTextModel ? [textProvider.defaultTextModel] : []),
    ]),
  );

  const primaryProviders = providers.filter((p) => {
    if (p.id === 'chatgpt-oauth') return oauth.available;
    return !isPresetProvider(p.id) || PRIMARY_PRESET_IDS.has(p.id);
  });

  const secondaryProviders = providers.filter(
    (p) => isPresetProvider(p.id) && !PRIMARY_PRESET_IDS.has(p.id),
  );

  function openAddModal() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEditModal(provider: ProviderConfig) {
    setEditing(provider);
    setModalOpen(true);
  }

  function selectProvider(provider: ProviderConfig) {
    const preset = PRESET_BY_ID.get(provider.id);
    updatePipeline({
      visionProviderId: provider.id,
      visionModelId:
        provider.defaultVisionModel ?? preset?.defaultVisionModel ?? pipeline.visionModelId,
    });
  }

  function renderProviderRow(provider: ProviderConfig) {
    const isPreset = isPresetProvider(provider.id);
    const isOAuth = provider.kind === 'chatgpt-oauth';
    const configured = Boolean(configuredIds[provider.id]);
    const isActive = provider.id === pipeline.visionProviderId;

    return (
      <div
        key={provider.id}
        className={`cf-prov-row${isActive ? ' cf-prov-row--active' : ''}`}
      >
        <div className="cf-prov-row__info">
          <span
            className={`cf-status-dot${configured ? ' cf-status-dot--ok' : ''}`}
            aria-hidden="true"
          />
          <span className="cf-prov-row__name">{provider.name}</span>
          {!isPreset ? (
            <span className="cf-tag">{locale === 'ru' ? 'Свой' : 'Custom'}</span>
          ) : null}
        </div>

        <div className="cf-prov-row__actions">
          {configured && !isActive ? (
            <Button variant="secondary" size="sm" onClick={() => selectProvider(provider)}>
              {locale === 'ru' ? 'Выбрать' : 'Select'}
            </Button>
          ) : null}

          {isActive ? (
            <span className="cf-pill cf-pill--active">
              {locale === 'ru' ? 'Активен' : 'Active'}
            </span>
          ) : null}

          {isOAuth ? (
            oauth.connected ? (
              <Button variant="ghost" size="sm" onClick={() => void signOutChatGptOAuth()}>
                {locale === 'ru' ? 'Выйти' : 'Sign out'}
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={oauth.pending}
                iconLeft={<ShieldCheck size={14} aria-hidden="true" />}
                onClick={() => void signInChatGptOAuth()}
              >
                {oauth.pending
                  ? '...'
                  : locale === 'ru'
                    ? 'Войти'
                    : 'Sign in'}
              </Button>
            )
          ) : configured ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={locale === 'ru' ? `Настроить ${provider.name}` : `Configure ${provider.name}`}
              onClick={() => openEditModal(provider)}
            >
              <Settings2 size={14} aria-hidden="true" />
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => openEditModal(provider)}>
              {locale === 'ru' ? 'Настроить' : 'Configure'}
            </Button>
          )}

          {!isPreset ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t(locale, 'common.delete')}
              onClick={() => void removeProvider(provider.id)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="cf-container cf-ai-page">
      <header className="cf-ai-header">
        <h1 className="cf-ai-title">{t(locale, 'ai.title')}</h1>
        <Button
          variant="primary"
          size="sm"
          iconLeft={<Plus size={15} aria-hidden="true" />}
          onClick={openAddModal}
        >
          {locale === 'ru' ? 'Свой провайдер' : 'Custom provider'}
        </Button>
      </header>

      {/* Active Setup Card */}
      {activeProvider ? (
        <section className="cf-active-card" aria-label={locale === 'ru' ? 'Активный провайдер' : 'Active setup'}>
          <div className="cf-active-card__top">
            <div className="cf-active-card__identity">
              <div className="cf-active-card__name-row">
                <h2 className="cf-active-card__name">{activeProvider.name}</h2>
                <span className={`cf-pill${activeConfigured ? ' cf-pill--ok' : ' cf-pill--warn'}`}>
                  {activeConfigured
                    ? locale === 'ru'
                      ? 'Готов'
                      : 'Ready'
                    : locale === 'ru'
                      ? 'Нужен ключ'
                      : 'Key needed'}
                </span>
              </div>
              <p className="cf-active-card__model">{pipeline.visionModelId || '—'}</p>
            </div>

            <div className="cf-active-card__actions">
              {activeProvider.kind === 'chatgpt-oauth' ? (
                oauth.connected ? (
                  <Button variant="secondary" size="sm" onClick={() => void signOutChatGptOAuth()}>
                    {t(locale, 'ai.oauthSignOut')}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={oauth.pending || !oauth.available}
                    iconLeft={<ShieldCheck size={14} aria-hidden="true" />}
                    onClick={() => void signInChatGptOAuth()}
                  >
                    {oauth.pending ? t(locale, 'ai.oauthPending') : t(locale, 'ai.oauthSignIn')}
                  </Button>
                )
              ) : (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    iconLeft={<Settings2 size={14} aria-hidden="true" />}
                    onClick={() => openEditModal(activeProvider)}
                  >
                    {activeConfigured
                      ? locale === 'ru'
                        ? 'Ключ'
                        : 'Key'
                      : locale === 'ru'
                        ? 'Добавить ключ'
                        : 'Add key'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={activeTesting}
                    iconLeft={<RefreshCw size={14} aria-hidden="true" />}
                    onClick={() => void testProviderConnection(activeProvider.id)}
                  >
                    {activeTesting
                      ? '...'
                      : locale === 'ru'
                        ? 'Тест'
                        : 'Test'}
                  </Button>
                </>
              )}
            </div>
          </div>

          {activeTestStatus ? (
            <p
              className={`cf-active-card__status${activeTestStatus.ok ? ' cf-active-card__status--ok' : ' cf-active-card__status--err'}`}
              role="status"
            >
              {activeTestStatus.ok
                ? locale === 'ru'
                  ? `Соединение успешно · найдено моделей: ${activeFetchedModels.length || activeTestStatus.modelCount || 0}`
                  : `Connected · ${activeFetchedModels.length || activeTestStatus.modelCount || 0} models found`
                : activeTestStatus.message || (locale === 'ru' ? 'Ошибка соединения' : 'Connection failed')}
            </p>
          ) : null}

          <div className="cf-model-picker">
            <span className="cf-field__label">
              {locale === 'ru' ? 'Модель' : 'Model'}
            </span>

            {suggestedVisionModels.length > 0 ? (
              <div className="cf-chip-row" role="group" aria-label={locale === 'ru' ? 'Рекомендуемые модели' : 'Suggested models'}>
                {suggestedVisionModels.map((modelId) => (
                  <button
                    key={modelId}
                    type="button"
                    aria-pressed={pipeline.visionModelId === modelId}
                    className={`cf-model-chip${pipeline.visionModelId === modelId ? ' cf-model-chip--active' : ''}`}
                    onClick={() => updatePipeline({ visionModelId: modelId })}
                  >
                    {modelId}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="cf-model-controls">
              {activeFetchedModels.length > 0 ? (
                <select
                  aria-label={locale === 'ru' ? 'Загруженные модели' : 'Fetched models'}
                  className="cf-select cf-select--mono"
                  value={
                    activeFetchedModels.some((m) => m.id === pipeline.visionModelId)
                      ? pipeline.visionModelId
                      : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) updatePipeline({ visionModelId: e.target.value });
                  }}
                >
                  <option value="">
                    {locale === 'ru'
                      ? `Выбрать из API (${activeFetchedModels.length})`
                      : `Pick from API (${activeFetchedModels.length})`}
                  </option>
                  {activeFetchedModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>
              ) : null}

              <input
                type="text"
                className="cf-input cf-input--mono"
                aria-label={locale === 'ru' ? 'Своя модель' : 'Custom model ID'}
                value={pipeline.visionModelId}
                onChange={(e) => updatePipeline({ visionModelId: e.target.value })}
                placeholder={activePreset?.defaultVisionModel ?? 'model-id'}
              />
            </div>
          </div>
        </section>
      ) : null}

      {/* Minimalist Provider Selector */}
      <section className="cf-prov-section" aria-labelledby="cf-providers-heading">
        <h2 id="cf-providers-heading" className="cf-section-title">
          {locale === 'ru' ? 'Основные провайдеры' : 'Providers'}
        </h2>

        <div className="cf-prov-list">
          {primaryProviders.map(renderProviderRow)}
        </div>

        {secondaryProviders.length > 0 ? (
          <div className="cf-more-wrap">
            <button
              type="button"
              className="cf-more-toggle"
              aria-expanded={showMore}
              onClick={() => setShowMore((v) => !v)}
            >
              <span>
                {locale === 'ru'
                  ? `Ещё провайдеры (${secondaryProviders.map((p) => p.name.replace(' (Local)', '')).join(', ')})`
                  : `More providers (${secondaryProviders.map((p) => p.name.replace(' (Local)', '')).join(', ')})`}
              </span>
              <ChevronDown
                size={15}
                aria-hidden="true"
                className={`cf-more-chevron${showMore ? ' cf-more-chevron--open' : ''}`}
              />
            </button>

            {showMore ? (
              <div className="cf-prov-list cf-prov-list--secondary">
                {secondaryProviders.map(renderProviderRow)}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Collapsible Advanced Pipeline */}
      <details className="cf-advanced">
        <summary className="cf-advanced__summary">
          <span>{locale === 'ru' ? 'Продвинутый пайплайн' : 'Advanced pipeline'}</span>
          <span className="cf-advanced__meta">
            {PIPELINE_MODES.find((m) => m.id === pipeline.mode)?.[locale] ?? pipeline.mode} ·{' '}
            {pipeline.maxConcurrency}×
          </span>
        </summary>

        <div className="cf-advanced__body">
          <div className="cf-field">
            <span className="cf-field__label">
              {locale === 'ru' ? 'Режим перевода' : 'Translation mode'}
            </span>
            <div className="cf-mode-grid" role="group" aria-label={t(locale, 'ai.pipeline')}>
              {PIPELINE_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={pipeline.mode === m.id}
                  className={`cf-mode-btn${pipeline.mode === m.id ? ' cf-mode-btn--active' : ''}`}
                  onClick={() => updatePipeline({ mode: m.id })}
                >
                  {m[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="cf-advanced__grid">
            <div className="cf-field">
              <label className="cf-field__label" htmlFor="cf-pipe-text-prov">
                {locale === 'ru' ? 'Провайдер шага 2 (текст)' : 'Step 2 text provider'}
              </label>
              <select
                id="cf-pipe-text-prov"
                className="cf-select"
                value={textProviderId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const next = providers.find((p) => p.id === nextId);
                  updatePipeline({
                    textProviderId: nextId,
                    textModelId: next?.defaultTextModel ?? '',
                  });
                }}
              >
                <option value="">
                  {locale === 'ru' ? 'Тот же, что Vision' : 'Same as Vision provider'}
                </option>
                {providers
                  .filter((p) => p.enabled)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {configuredIds[p.id] ? ' ●' : ''}
                    </option>
                  ))}
              </select>
            </div>

            <div className="cf-field">
              <label className="cf-field__label" htmlFor="cf-pipe-text-model">
                {t(locale, 'ai.modelText')}
              </label>
              <input
                id="cf-pipe-text-model"
                list="cf-pipe-text-list"
                className="cf-input cf-input--mono"
                value={pipeline.textModelId ?? ''}
                onChange={(e) => updatePipeline({ textModelId: e.target.value })}
                placeholder={textProvider?.defaultTextModel ?? 'deepseek-chat'}
              />
              <datalist id="cf-pipe-text-list">
                {textFetchedModels.map((m) => (
                  <option key={m.id} value={m.id} />
                ))}
              </datalist>
            </div>
          </div>

          {suggestedTextModels.length > 0 ? (
            <div className="cf-chip-row" role="group" aria-label={locale === 'ru' ? 'Текстовые модели' : 'Suggested text models'}>
              {suggestedTextModels.map((modelId) => (
                <button
                  key={modelId}
                  type="button"
                  aria-pressed={(pipeline.textModelId ?? '') === modelId}
                  className={`cf-model-chip${(pipeline.textModelId ?? '') === modelId ? ' cf-model-chip--active' : ''}`}
                  onClick={() => updatePipeline({ textModelId: modelId })}
                >
                  {modelId}
                </button>
              ))}
            </div>
          ) : null}

          <div className="cf-field">
            <span className="cf-field__label">{t(locale, 'ai.concurrency')}</span>
            <div className="cf-step-row" role="group" aria-label={t(locale, 'ai.concurrency')}>
              {CONCURRENCY_STEPS.map((step) => (
                <button
                  key={step}
                  type="button"
                  aria-pressed={pipeline.maxConcurrency === step}
                  className={`cf-step-btn${pipeline.maxConcurrency === step ? ' cf-step-btn--active' : ''}`}
                  onClick={() => updatePipeline({ maxConcurrency: step })}
                >
                  {step}
                </button>
              ))}
            </div>
          </div>
        </div>
      </details>

      <ProviderFormModal
        open={modalOpen}
        provider={editing}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}
