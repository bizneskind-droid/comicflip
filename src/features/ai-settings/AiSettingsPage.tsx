import { useEffect, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck, Smartphone, Trash2, Wrench } from 'lucide-react';
import type { ProviderConfig, TranslationPipelineConfig } from '../../core/types';
import { Button } from '../../design';
import { t } from '../../i18n';
import { isPresetProvider, useAiStore } from '../../state/aiStore';
import { useSettingsStore } from '../../state/settingsStore';
import { ProviderFormModal } from './ProviderFormModal';
import './ai-settings.css';

const PIPELINE_MODES: Array<{
  id: TranslationPipelineConfig['mode'];
  labelKey: 'ai.pipelineAuto' | 'ai.pipelineOneStep' | 'ai.pipelineTwoStep';
}> = [
  { id: 'auto', labelKey: 'ai.pipelineAuto' },
  { id: '1-step-vision', labelKey: 'ai.pipelineOneStep' },
  { id: '2-step-ocr-translate', labelKey: 'ai.pipelineTwoStep' },
];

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

  useEffect(() => {
    void refreshConfiguredStatuses();
  }, [refreshConfiguredStatuses]);

  const visionProvider = providers.find((p) => p.id === pipeline.visionProviderId);
  const textProvider = providers.find((p) => p.id === pipeline.textProviderId);
  const visionModels = modelsByProvider[pipeline.visionProviderId] ?? [];
  const textModels = pipeline.textProviderId
    ? (modelsByProvider[pipeline.textProviderId] ?? [])
    : [];

  function openAddModal() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEditModal(provider: ProviderConfig) {
    setEditing(provider);
    setModalOpen(true);
  }

  return (
    <div className="cf-container cf-ai-page">
      <header className="cf-page-header">
        <div>
          <p className="cf-page-eyebrow">
            {locale === 'ru' ? 'Перевод и модели' : 'Translation & Routing'}
          </p>
          <h1 className="cf-page-title">{t(locale, 'ai.title')}</h1>
        </div>
        <Button
          variant="primary"
          iconLeft={<Plus size={16} aria-hidden="true" />}
          onClick={openAddModal}
        >
          {t(locale, 'ai.addProvider')}
        </Button>
      </header>

      {/* Pipeline Routing Card */}
      <section className="cf-ai-card" aria-labelledby="cf-pipeline-heading">
        <div className="cf-ai-card__header">
          <h2 id="cf-pipeline-heading" className="cf-ai-card__title">
            {t(locale, 'ai.pipeline')}
          </h2>
          <span className="cf-ai-card__meta">
            {pipeline.mode} · {pipeline.maxConcurrency}x
          </span>
        </div>

        <div className="cf-segmented" role="group" aria-label={t(locale, 'ai.pipeline')}>
          {PIPELINE_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={pipeline.mode === m.id}
              className={`cf-segmented__btn${pipeline.mode === m.id ? ' cf-segmented__btn--active' : ''}`}
              onClick={() => updatePipeline({ mode: m.id })}
            >
              {t(locale, m.labelKey)}
            </button>
          ))}
        </div>

        <div className="cf-ai-grid">
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-pipe-vision-prov">
              {locale === 'ru' ? 'Vision-провайдер' : 'Vision provider'}
            </label>
            <select
              id="cf-pipe-vision-prov"
              className="cf-select"
              value={pipeline.visionProviderId}
              onChange={(e) => {
                const next = providers.find((p) => p.id === e.target.value);
                updatePipeline({
                  visionProviderId: e.target.value,
                  visionModelId: next?.defaultVisionModel ?? pipeline.visionModelId,
                });
              }}
            >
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
            <label className="cf-field__label" htmlFor="cf-pipe-vision-model">
              {t(locale, 'ai.modelVision')}
            </label>
            <input
              id="cf-pipe-vision-model"
              list="cf-pipe-vision-list"
              className="cf-input cf-input--mono"
              value={pipeline.visionModelId}
              onChange={(e) => updatePipeline({ visionModelId: e.target.value })}
              placeholder={visionProvider?.defaultVisionModel ?? 'gemini-2.0-flash'}
            />
            <datalist id="cf-pipe-vision-list">
              {(visionModels.filter((m) => m.supportsVision).length
                ? visionModels.filter((m) => m.supportsVision)
                : visionModels
              ).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </datalist>
          </div>

          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-pipe-text-prov">
              {locale === 'ru'
                ? 'Текстовый провайдер (опционально, шаг 2)'
                : 'Text translation provider (optional, step 2)'}
            </label>
            <select
              id="cf-pipe-text-prov"
              className="cf-select"
              value={pipeline.textProviderId ?? ''}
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
              {textModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </datalist>
          </div>
        </div>

        <div className="cf-field">
          <label className="cf-field__label" htmlFor="cf-pipe-concurrency">
            {t(locale, 'ai.concurrency')}
          </label>
          <div className="cf-range-row">
            <input
              id="cf-pipe-concurrency"
              type="range"
              min={1}
              max={6}
              step={1}
              className="cf-range"
              value={pipeline.maxConcurrency}
              onChange={(e) => updatePipeline({ maxConcurrency: Number(e.target.value) })}
            />
            <span className="cf-range-value">{pipeline.maxConcurrency}</span>
          </div>
        </div>
      </section>

      {/* Android ChatGPT OAuth section */}
      <section className="cf-oauth-card" aria-labelledby="cf-oauth-heading">
        <div className="cf-oauth-card__info">
          <h2 id="cf-oauth-heading" className="cf-oauth-card__title">
            <Smartphone size={18} aria-hidden="true" />
            <span>ChatGPT Plan (Android OAuth)</span>
          </h2>
          <p className="cf-oauth-card__desc">
            {oauth.available
              ? oauth.connected
                ? locale === 'ru'
                  ? `Подключён аккаунт: ${oauth.email ?? 'ChatGPT'}`
                  : `Signed in as: ${oauth.email ?? 'ChatGPT'}`
                : locale === 'ru'
                  ? 'Официальный вход OpenAI SIWC через системный браузер Android.'
                  : 'Official OpenAI SIWC OAuth flow via the Android system browser.'
              : locale === 'ru'
                ? 'Доступно только в нативном приложении Android (Capacitor plugin). В браузере используйте API-провайдеров ниже.'
                : 'Available only in the native Android app (Capacitor plugin). On Web, use any BYOK provider below.'}
          </p>
          {oauth.error ? (
            <p className="cf-field__error" role="alert">
              {oauth.error}
            </p>
          ) : null}
        </div>
        <div>
          {oauth.available ? (
            oauth.connected ? (
              <Button variant="secondary" onClick={() => void signOutChatGptOAuth()}>
                {t(locale, 'ai.oauthSignOut')}
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={oauth.pending}
                iconLeft={<ShieldCheck size={16} aria-hidden="true" />}
                onClick={() => void signInChatGptOAuth()}
              >
                {oauth.pending ? t(locale, 'ai.oauthPending') : t(locale, 'ai.oauthSignIn')}
              </Button>
            )
          ) : (
            <span className="cf-chip">{locale === 'ru' ? 'Только Android' : 'Android only'}</span>
          )}
        </div>
      </section>

      {/* Providers List */}
      <section className="cf-provider-section" aria-labelledby="cf-providers-heading">
        <div className="cf-ai-card__header">
          <h2 id="cf-providers-heading" className="cf-ai-card__title">
            {t(locale, 'ai.providers')}
          </h2>
          <span className="cf-ai-card__meta">
            {providers.length} {locale === 'ru' ? 'всего' : 'total'}
          </span>
        </div>

        <div className="cf-provider-list">
          {providers.map((provider) => {
            const isPreset = isPresetProvider(provider.id);
            const configured = Boolean(configuredIds[provider.id]);
            const testing = Boolean(testingByProvider[provider.id]);
            const testStatus = testStatusByProvider[provider.id];
            const modelCount = modelsByProvider[provider.id]?.length;

            return (
              <div key={provider.id} className="cf-provider-row">
                <div className="cf-provider-row__main">
                  <div className="cf-provider-row__name-line">
                    <span className="cf-provider-row__name">{provider.name}</span>
                    {!isPreset ? (
                      <span className="cf-chip">{locale === 'ru' ? 'Свой' : 'Custom'}</span>
                    ) : null}
                    {provider.freeOnly ? (
                      <span className="cf-chip cf-chip--accent">Free only</span>
                    ) : null}
                  </div>
                  <span className="cf-provider-row__sub">
                    {provider.baseUrl || provider.kind}
                    {provider.defaultVisionModel ? ` · ${provider.defaultVisionModel}` : ''}
                  </span>
                </div>

                <div className="cf-provider-row__status">
                  <span className={`cf-chip${configured ? ' cf-chip--ok' : ''}`}>
                    {configured ? t(locale, 'ai.connected') : t(locale, 'ai.notConfigured')}
                  </span>
                  {testStatus ? (
                    <span
                      className={`cf-chip${testStatus.ok ? ' cf-chip--ok' : ' cf-chip--err'}`}
                      title={testStatus.message}
                    >
                      {testStatus.ok
                        ? `${modelCount ?? testStatus.modelCount ?? 0} ${locale === 'ru' ? 'мод.' : 'models'}`
                        : locale === 'ru'
                          ? 'Ошибка'
                          : 'Error'}
                    </span>
                  ) : null}
                </div>

                <div className="cf-provider-row__actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={testing}
                    iconLeft={<RefreshCw size={13} aria-hidden="true" />}
                    onClick={() => void testProviderConnection(provider.id)}
                  >
                    {testing
                      ? '...'
                      : locale === 'ru'
                        ? 'Тест / Модели'
                        : 'Test / Models'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconLeft={<Wrench size={13} aria-hidden="true" />}
                    onClick={() => openEditModal(provider)}
                  >
                    {t(locale, 'common.edit')}
                  </Button>
                  {!isPreset ? (
                    <Button
                      variant="danger"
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
          })}
        </div>
      </section>

      <ProviderFormModal
        open={modalOpen}
        provider={editing}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}
