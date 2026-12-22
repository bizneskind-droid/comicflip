import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, RefreshCw, Trash2, Upload } from 'lucide-react';
import type {
  LocaleId,
  ReaderMode,
  ReadingDirection,
  ThemeId,
  UpscaleCacheStats,
  UpscaleQuality,
} from '../../core/types';
import { Button } from '../../design';
import { CACHE_LIMITS_MIB, MIB, UpscaleDiskCache } from '../../engines/upscale/upscale-cache';
import { t } from '../../i18n';
import { openComicFlipDB } from '../../platform/db';
import {
  exportBackupJson,
  importBackupJson,
  useSettingsStore,
  type UpscaleDiskLimitMb,
} from '../../state/settingsStore';
import './settings.css';

const THIRD_PARTY_NOTICES: ReadonlyArray<[string, string]> = [
  ['ComicFlip', 'MIT'],
  ['JSZip & pako', 'MIT'],
  ['node-unrar-js + UnRAR', 'MIT / RARLAB'],
  ['pdf.js', 'Apache-2.0'],
  ['Real-ESRGAN', 'BSD-3-Clause'],
  ['Fonts (Oswald / Onest / IBM Plex Mono / Lora)', 'SIL OFL 1.1'],
];

const CUSTOM_WEIGHTS_CACHE = 'comicflip-custom-weights-v1';

interface StatusMessage {
  tone: 'ok' | 'err' | 'info';
  text: string;
}

async function clearAiCacheStore(): Promise<void> {
  const db = await openComicFlipDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('ai_cache', 'readwrite');
    tx.objectStore('ai_cache').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear ai_cache'));
  });
}

function formatMb(bytes: number): string {
  return (bytes / MIB).toFixed(bytes >= MIB ? 1 : 2);
}

export function SettingsPage() {
  const theme = useSettingsStore((s) => s.theme);
  const locale = useSettingsStore((s) => s.locale);
  const defaultReaderMode = useSettingsStore((s) => s.defaultReaderMode);
  const defaultDirection = useSettingsStore((s) => s.defaultDirection);
  const upscaleQuality = useSettingsStore((s) => s.upscaleQuality);
  const upscaleDiskLimitMb = useSettingsStore((s) => s.upscaleDiskLimitMb);
  const corsProxyUrl = useSettingsStore((s) => s.corsProxyUrl);
  const corsProxyToken = useSettingsStore((s) => s.corsProxyToken);
  const useCorsProxy = useSettingsStore((s) => s.useCorsProxy);

  const setTheme = useSettingsStore((s) => s.setTheme);
  const setLocale = useSettingsStore((s) => s.setLocale);
  const setDefaultReaderMode = useSettingsStore((s) => s.setDefaultReaderMode);
  const setDefaultDirection = useSettingsStore((s) => s.setDefaultDirection);
  const setUpscaleQuality = useSettingsStore((s) => s.setUpscaleQuality);
  const setUpscaleDiskLimitMb = useSettingsStore((s) => s.setUpscaleDiskLimitMb);
  const setCorsProxyUrl = useSettingsStore((s) => s.setCorsProxyUrl);
  const setCorsProxyToken = useSettingsStore((s) => s.setCorsProxyToken);
  const setUseCorsProxy = useSettingsStore((s) => s.setUseCorsProxy);

  const [cacheStats, setCacheStats] = useState<UpscaleCacheStats | null>(null);
  const [proxyStatus, setProxyStatus] = useState<StatusMessage | null>(null);
  const [proxyTesting, setProxyTesting] = useState(false);
  const [cacheStatus, setCacheStatus] = useState<StatusMessage | null>(null);
  const [weightsStatus, setWeightsStatus] = useState<StatusMessage | null>(null);
  const [backupStatus, setBackupStatus] = useState<StatusMessage | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const weightsInputRef = useRef<HTMLInputElement>(null);

  const loadCacheStats = useCallback(async () => {
    try {
      const cache = new UpscaleDiskCache({ limitMib: upscaleDiskLimitMb });
      const stats = await cache.stats();
      cache.close();
      setCacheStats(stats);
    } catch {
      setCacheStats(null);
    }
  }, [upscaleDiskLimitMb]);

  useEffect(() => {
    void loadCacheStats();
  }, [loadCacheStats]);

  async function handleTestProxy() {
    const url = corsProxyUrl.trim();
    if (!url) {
      setProxyStatus({
        tone: 'err',
        text: locale === 'ru' ? 'Укажите URL прокси.' : 'Enter a proxy URL first.',
      });
      return;
    }
    setProxyTesting(true);
    setProxyStatus(null);
    const start = performance.now();
    try {
      const headers: Record<string, string> = {};
      if (corsProxyToken.trim()) {
        headers['X-Proxy-Token'] = corsProxyToken.trim();
      }
      const res = await fetch(url, { method: 'GET', headers });
      const ms = Math.round(performance.now() - start);
      setProxyStatus({
        tone: res.ok || res.status === 400 || res.status === 404 ? 'ok' : 'err',
        text: `HTTP ${res.status} · ${ms} ms`,
      });
    } catch (err) {
      setProxyStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Connection failed',
      });
    } finally {
      setProxyTesting(false);
    }
  }

  async function handleClearUpscaleCache() {
    try {
      const cache = new UpscaleDiskCache({ limitMib: upscaleDiskLimitMb });
      await cache.clear();
      cache.close();
      await loadCacheStats();
      setCacheStatus({
        tone: 'ok',
        text: locale === 'ru' ? 'Кэш апскейла очищен.' : 'Upscale cache cleared.',
      });
    } catch (err) {
      setCacheStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear upscale cache',
      });
    }
  }

  async function handleClearAiCache() {
    try {
      await clearAiCacheStore();
      setCacheStatus({
        tone: 'ok',
        text: locale === 'ru' ? 'Кэш ИИ-переводов очищен.' : 'AI translation cache cleared.',
      });
    } catch (err) {
      setCacheStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear AI cache',
      });
    }
  }

  async function handleWeightsSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.bin')) {
      setWeightsStatus({
        tone: 'err',
        text: locale === 'ru' ? 'Ожидается файл весов .bin.' : 'Expected a .bin weights file.',
      });
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(CUSTOM_WEIGHTS_CACHE);
        await cache.put(
          '/weights/custom-animevideov3.bin',
          new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } }),
        );
      }
      setWeightsStatus({
        tone: 'ok',
        text:
          locale === 'ru'
            ? `Загружено: ${file.name} (${formatMb(buf.byteLength)} МБ)`
            : `Loaded: ${file.name} (${formatMb(buf.byteLength)} MB)`,
      });
    } catch (err) {
      setWeightsStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Failed to load weights',
      });
    }
  }

  async function handleExportBackup() {
    try {
      const json = await exportBackupJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `comicflip-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupStatus({
        tone: 'ok',
        text: locale === 'ru' ? 'Бэкап экспортирован.' : 'Backup exported.',
      });
    } catch (err) {
      setBackupStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Export failed',
      });
    }
  }

  async function handleImportBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = await importBackupJson(text);
      setBackupStatus({
        tone: 'ok',
        text:
          locale === 'ru'
            ? `Импортировано книг: ${result.books}, глоссариев: ${result.glossaries}.`
            : `Imported ${result.books} books and ${result.glossaries} glossaries.`,
      });
    } catch (err) {
      setBackupStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Import failed',
      });
    }
  }

  const usedBytes = cacheStats?.bytes ?? 0;
  const limitBytes = cacheStats?.limitBytes ?? upscaleDiskLimitMb * MIB;
  const usagePct = limitBytes > 0 ? Math.min(100, (usedBytes / limitBytes) * 100) : 0;

  return (
    <div className="cf-container cf-settings-page">
      <header className="cf-settings-header">
        <h1 className="cf-settings-title">{t(locale, 'settings.title')}</h1>
      </header>

      {/* Appearance & Language */}
      <section className="cf-settings-card" aria-labelledby="cf-set-appearance">
        <h2 id="cf-set-appearance" className="cf-settings-card__title">
          {t(locale, 'settings.appearance')}
        </h2>

        <div className="cf-theme-grid" role="group" aria-label={t(locale, 'settings.theme')}>
          {(
            [
              {
                id: 'obsidian-archive' as ThemeId,
                label: 'Obsidian',
                swatch: 'obsidian',
              },
              {
                id: 'archival-paper' as ThemeId,
                label: 'Paper',
                swatch: 'paper',
              },
            ] as const
          ).map((item) => {
            const active = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                className={`cf-theme-card${active ? ' cf-theme-card--active' : ''}`}
                onClick={() => setTheme(item.id)}
              >
                <div className={`cf-theme-swatch cf-theme-swatch--${item.swatch}`} aria-hidden="true">
                  <span className="cf-theme-swatch__a" />
                  <span className="cf-theme-swatch__b" />
                  <span className="cf-theme-swatch__c" />
                </div>
                <span className="cf-theme-card__label">
                  <span>{item.label}</span>
                  {active ? <span className="cf-theme-card__dot" aria-hidden="true" /> : null}
                </span>
              </button>
            );
          })}
        </div>

        <div className="cf-settings-grid">
          <div className="cf-field">
            <span className="cf-field__label">{t(locale, 'settings.language')}</span>
            <div className="cf-segmented" role="group" aria-label={t(locale, 'settings.language')}>
              {(['ru', 'en'] as LocaleId[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  aria-pressed={locale === lang}
                  className={`cf-segmented__btn${locale === lang ? ' cf-segmented__btn--active' : ''}`}
                  onClick={() => setLocale(lang)}
                >
                  {lang === 'ru'
                    ? t(locale, 'settings.languageRu')
                    : t(locale, 'settings.languageEn')}
                </button>
              ))}
            </div>
          </div>

          <div className="cf-field">
            <span className="cf-field__label">
              {locale === 'ru' ? 'Направление чтения' : 'Default direction'}
            </span>
            <div className="cf-segmented" role="group" aria-label="Reading direction">
              {(['ltr', 'rtl'] as ReadingDirection[]).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  aria-pressed={defaultDirection === dir}
                  className={`cf-segmented__btn${defaultDirection === dir ? ' cf-segmented__btn--active' : ''}`}
                  onClick={() => setDefaultDirection(dir)}
                >
                  {dir.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-set-reader-mode">
              {locale === 'ru' ? 'Режим ридера по умолчанию' : 'Default reader mode'}
            </label>
            <select
              id="cf-set-reader-mode"
              className="cf-select"
              value={defaultReaderMode}
              onChange={(e) => setDefaultReaderMode(e.target.value as ReaderMode)}
            >
              <option value="single">{t(locale, 'reader.modeSingle')}</option>
              <option value="spread">{t(locale, 'reader.modeSpread')}</option>
              <option value="webtoon">{t(locale, 'reader.modeWebtoon')}</option>
              <option value="curl">{t(locale, 'reader.modeCurl')}</option>
            </select>
          </div>
        </div>
      </section>

      {/* CORS Proxy */}
      <section className="cf-settings-card" aria-labelledby="cf-set-network">
        <details className="cf-settings-details" open={useCorsProxy}>
          <summary className="cf-settings-summary">
            <h2 id="cf-set-network" className="cf-settings-card__title">
              {t(locale, 'settings.network')}
            </h2>
            <span className="cf-settings-card__meta">
              {useCorsProxy ? t(locale, 'common.on') : t(locale, 'common.off')}
            </span>
          </summary>

          <div className="cf-settings-details__body">
            <label className="cf-checkbox-label">
              <input
                type="checkbox"
                className="cf-checkbox"
                checked={useCorsProxy}
                onChange={(e) => setUseCorsProxy(e.target.checked)}
              />
              <span>
                {locale === 'ru' ? 'Использовать CORS-прокси в браузере' : 'Enable CORS proxy on Web'}
              </span>
            </label>

            <div className="cf-settings-grid">
              <div className="cf-field">
                <label className="cf-field__label" htmlFor="cf-set-proxy-url">
                  {t(locale, 'settings.corsProxy')}
                </label>
                <input
                  id="cf-set-proxy-url"
                  className="cf-input cf-input--mono"
                  value={corsProxyUrl}
                  onChange={(e) => setCorsProxyUrl(e.target.value)}
                  placeholder="https://proxy.example.workers.dev"
                />
              </div>

              <div className="cf-field">
                <label className="cf-field__label" htmlFor="cf-set-proxy-token">
                  X-Proxy-Token ({locale === 'ru' ? 'опционально' : 'optional'})
                </label>
                <input
                  id="cf-set-proxy-token"
                  type="password"
                  autoComplete="off"
                  className="cf-input cf-input--mono"
                  value={corsProxyToken}
                  onChange={(e) => setCorsProxyToken(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
            </div>

            <div className="cf-settings-actions">
              <Button
                variant="secondary"
                size="sm"
                disabled={proxyTesting}
                iconLeft={<RefreshCw size={13} aria-hidden="true" />}
                onClick={() => void handleTestProxy()}
              >
                {proxyTesting ? t(locale, 'common.loading') : t(locale, 'ai.testConnection')}
              </Button>
              {proxyStatus ? (
                <span
                  className={`cf-notice-msg cf-notice-msg--${proxyStatus.tone}`}
                  role="status"
                >
                  {proxyStatus.text}
                </span>
              ) : null}
            </div>

            <p className="cf-field__hint">
              {t(locale, 'settings.corsProxyHint')}{' '}
              <code>packages/cors-proxy</code>
            </p>
          </div>
        </details>
      </section>

      {/* Upscaler & Cache */}
      <section className="cf-settings-card" aria-labelledby="cf-set-upscale">
        <div className="cf-settings-card__header">
          <h2 id="cf-set-upscale" className="cf-settings-card__title">
            {locale === 'ru' ? 'Апскейл и кэш' : 'Upscale & Cache'}
          </h2>
          <span className="cf-settings-card__meta">
            {t(locale, 'upscale.cacheEntries', { count: cacheStats?.entries ?? 0 })}
          </span>
        </div>

        <div className="cf-settings-grid">
          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-set-upscale-q">
              {t(locale, 'upscale.quality')}
            </label>
            <select
              id="cf-set-upscale-q"
              className="cf-select"
              value={upscaleQuality}
              onChange={(e) => setUpscaleQuality(e.target.value as UpscaleQuality)}
            >
              <option value="off">{t(locale, 'upscale.off')}</option>
              <option value="quick">{t(locale, 'upscale.quick')}</option>
              <option value="hd">{t(locale, 'upscale.hd')}</option>
              <option value="neural">{t(locale, 'upscale.neural')}</option>
            </select>
          </div>

          <div className="cf-field">
            <label className="cf-field__label" htmlFor="cf-set-cache-limit">
              {locale === 'ru' ? 'Лимит кэша на диске' : 'Disk cache limit'}
            </label>
            <select
              id="cf-set-cache-limit"
              className="cf-select"
              value={upscaleDiskLimitMb}
              onChange={(e) =>
                setUpscaleDiskLimitMb(Number(e.target.value) as UpscaleDiskLimitMb)
              }
            >
              {CACHE_LIMITS_MIB.map((mb) => (
                <option key={mb} value={mb}>
                  {mb} MB
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="cf-cache-meter">
          <div className="cf-cache-meter__bar" aria-hidden="true">
            <div className="cf-cache-meter__fill" style={{ width: `${usagePct}%` }} />
          </div>
          <div className="cf-cache-meter__row">
            <span>
              {t(locale, 'upscale.cacheUsage', {
                used: formatMb(usedBytes),
                limit: upscaleDiskLimitMb,
              })}
            </span>
            <span>{Math.round(usagePct)}%</span>
          </div>
        </div>

        <div className="cf-settings-actions">
          <Button
            variant="danger"
            size="sm"
            iconLeft={<Trash2 size={13} aria-hidden="true" />}
            onClick={() => void handleClearUpscaleCache()}
          >
            {locale === 'ru' ? 'Очистить кэш апскейла' : 'Clear Upscale Cache'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<Trash2 size={13} aria-hidden="true" />}
            onClick={() => void handleClearAiCache()}
          >
            {locale === 'ru' ? 'Очистить кэш ИИ' : 'Clear AI Cache'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<Upload size={13} aria-hidden="true" />}
            onClick={() => weightsInputRef.current?.click()}
          >
            {locale === 'ru' ? 'Загрузить веса .bin' : 'Load .bin weights'}
          </Button>
          <input
            ref={weightsInputRef}
            type="file"
            accept=".bin"
            className="sr-only"
            onChange={(e) => void handleWeightsSelected(e)}
          />
        </div>

        {cacheStatus ? (
          <p className={`cf-notice-msg cf-notice-msg--${cacheStatus.tone}`} role="status">
            {cacheStatus.text}
          </p>
        ) : null}
        {weightsStatus ? (
          <p className={`cf-notice-msg cf-notice-msg--${weightsStatus.tone}`} role="status">
            {weightsStatus.text}
          </p>
        ) : null}
      </section>

      {/* Backup & Open-Source Info */}
      <section className="cf-settings-card" aria-labelledby="cf-set-backup">
        <div className="cf-settings-card__header">
          <h2 id="cf-set-backup" className="cf-settings-card__title">
            {t(locale, 'settings.storage')}
          </h2>
          <span className="cf-settings-card__meta">JSON v2</span>
        </div>

        <p className="cf-field__hint">
          {locale === 'ru'
            ? 'Экспорт и импорт метаданных библиотеки, статусов чтения, закладок и глоссариев серий (без токенов и файлов архивов).'
            : 'Export and import library metadata, reading statuses, bookmarks, and series glossaries (excludes tokens and archive files).'}
        </p>

        <div className="cf-settings-actions">
          <Button
            variant="primary"
            size="sm"
            iconLeft={<Download size={14} aria-hidden="true" />}
            onClick={() => void handleExportBackup()}
          >
            {t(locale, 'settings.exportBackup')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<Upload size={14} aria-hidden="true" />}
            onClick={() => importInputRef.current?.click()}
          >
            {t(locale, 'settings.importBackup')}
          </Button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => void handleImportBackup(e)}
          />
          {backupStatus ? (
            <span className={`cf-notice-msg cf-notice-msg--${backupStatus.tone}`} role="status">
              {backupStatus.text}
            </span>
          ) : null}
        </div>
      </section>

      <section className="cf-settings-card" aria-labelledby="cf-set-about">
        <details className="cf-settings-details">
          <summary className="cf-settings-summary">
            <h2 id="cf-set-about" className="cf-settings-card__title">
              {t(locale, 'settings.about')}
            </h2>
            <span className="cf-settings-card__meta">2.0.0-alpha.1</span>
          </summary>

          <div className="cf-settings-details__body">
            <ul className="cf-licenses-list">
              {THIRD_PARTY_NOTICES.map(([name, license]) => (
                <li key={name}>
                  <strong>{name}</strong>
                  <span>{license}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      </section>
    </div>
  );
}
