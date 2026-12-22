import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Heart, Pencil, Sparkles, Star, Trash2 } from 'lucide-react';
import {
  READING_STATUSES,
  computeProgress,
  parseIssueNumber,
} from '../../core/collection';
import type { AIProviderAdapter, BookRecord, LocaleId } from '../../core/types';
import { formatStatus, t } from '../../i18n';
import {
  Button,
  CoverPlate,
  EmptyState,
  IndexRow,
  Modal,
  StatusPill,
  animateCoverUnfold,
  animateScreenEnter,
} from '../../design';
import { comicFlipDb } from '../../platform/db';
import { useAiStore } from '../../state/aiStore';
import { useLibraryStore } from '../../state/libraryStore';
import { GlossaryEditor } from './GlossaryEditor';
import { MetadataEditorModal } from './MetadataEditorModal';
import './title.css';

export interface TitleDetailPageProps {
  locale?: LocaleId;
}

function resolveSynopsisPrompt(
  book: BookRecord,
  locale: LocaleId,
  clarifyHint?: string,
): string {
  const details = [
    `Title: ${book.title}`,
    book.series ? `Series: ${book.series}` : '',
    book.issue ? `Issue: #${book.issue}` : '',
    book.metadata.writer ? `Writer: ${book.metadata.writer}` : '',
    book.metadata.publisher ? `Publisher: ${book.metadata.publisher}` : '',
    book.metadata.year ? `Year: ${book.metadata.year}` : '',
    book.metadata.genre ? `Genre: ${book.metadata.genre}` : '',
    book.metadata.summary ? `Existing summary: ${book.metadata.summary}` : '',
    clarifyHint ? `Extra clarification: ${clarifyHint}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (locale === 'ru') {
    return `Напиши краткое описание (синопсис) без спойлеров на русском языке (2–3 предложения) для этого комикса/манги на основе метаданных:\n${details}`;
  }
  return `Write a concise, spoiler-free synopsis in English (2-3 sentences) for this comic/manga based on its metadata:\n${details}`;
}

export function TitleDetailPage({ locale = 'ru' }: TitleDetailPageProps) {
  const { bookId } = useParams<{ bookId: string }>();
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);

  const books = useLibraryStore((s) => s.books);
  const loaded = useLibraryStore((s) => s.loaded);
  const coverUrls = useLibraryStore((s) => s.coverUrls);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const setStatus = useLibraryStore((s) => s.setStatus);
  const setRating = useLibraryStore((s) => s.setRating);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const deleteBook = useLibraryStore((s) => s.deleteBook);

  const aiProviders = useAiStore((s) => s.providers);
  const aiConfiguredIds = useAiStore((s) => s.configuredIds);
  const aiPipeline = useAiStore((s) => s.pipeline);
  const modelsByProvider = useAiStore((s) => s.modelsByProvider);
  const refreshConfiguredStatuses = useAiStore((s) => s.refreshConfiguredStatuses);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [clarifyHint, setClarifyHint] = useState('');
  const [generatingSynopsis, setGeneratingSynopsis] = useState(false);
  const [synopsisError, setSynopsisError] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) {
      void loadLibrary();
    }
  }, [loaded, loadLibrary]);

  useEffect(() => {
    void refreshConfiguredStatuses();
  }, [refreshConfiguredStatuses]);

  useEffect(() => {
    if (!rootRef.current) return;
    return animateScreenEnter(rootRef.current, rootRef.current);
  }, [bookId]);

  useEffect(() => {
    if (!coverRef.current) return;
    return animateCoverUnfold(coverRef.current, coverRef.current);
  }, [bookId]);

  const book = useMemo(() => books.find((b) => b.id === bookId), [books, bookId]);

  const hasConfiguredAi = useMemo(
    () => aiProviders.some((p) => p.enabled && aiConfiguredIds[p.id]),
    [aiProviders, aiConfiguredIds],
  );

  const seriesIssues = useMemo(() => {
    if (!book) return [];
    const sameSeries = books.filter((b) => b.seriesKey === book.seriesKey);
    return sameSeries.sort((a, b) => {
      const na = parseIssueNumber(a.issue);
      const nb = parseIssueNumber(b.issue);
      if (na !== null && nb !== null && na !== nb) return na - nb;
      return a.title.localeCompare(b.title, locale, { numeric: true });
    });
  }, [books, book, locale]);

  if (!loaded) {
    return (
      <div className="cf-title-inner">
        <p className="cf-page__meta">{t(locale, 'common.loading')}</p>
      </div>
    );
  }

  if (!book) {
    return (
      <div className="cf-title-inner">
        <EmptyState
          title={t(locale, 'common.none')}
          action={
            <Button variant="secondary" onClick={() => navigate('/library')}>
              {t(locale, 'nav.library')}
            </Button>
          }
        />
      </div>
    );
  }

  const coverUrl = book.coverKey ? coverUrls[book.coverKey] : undefined;
  const progress = computeProgress(book);
  const hasProgress = Boolean(book.lastReadAt) && book.currentPage > 0;

  const handleDelete = async () => {
    await deleteBook(book.id);
    setDeleteModalOpen(false);
    navigate('/library');
  };

  const handleGenerateSynopsis = async () => {
    setGeneratingSynopsis(true);
    setSynopsisError(null);
    try {
      const { registry } = useAiStore.getState().buildRegistry();
      let provider: AIProviderAdapter | undefined;

      if (aiPipeline.textProviderId) {
        const candidate = registry.get(aiPipeline.textProviderId);
        if (candidate && (await candidate.isConfigured())) {
          provider = candidate;
        }
      }
      if (!provider && aiPipeline.visionProviderId) {
        const candidate = registry.get(aiPipeline.visionProviderId);
        if (candidate && (await candidate.isConfigured())) {
          provider = candidate;
        }
      }
      if (!provider) {
        const configured = await registry.configured();
        provider = configured[0];
      }

      if (!provider) {
        setSynopsisError(
          locale === 'ru'
            ? 'Нет настроенного ИИ-провайдера.'
            : 'No configured AI provider found.',
        );
        return;
      }

      const providerConfig = aiProviders.find((p) => p.id === provider?.id);
      const cachedModels = modelsByProvider[provider.id] ?? [];
      const modelId =
        (provider.id === aiPipeline.textProviderId ? aiPipeline.textModelId : '') ||
        (provider.id === aiPipeline.visionProviderId ? aiPipeline.visionModelId : '') ||
        providerConfig?.defaultTextModel ||
        providerConfig?.defaultVisionModel ||
        cachedModels[0]?.id ||
        '';

      if (!modelId) {
        setSynopsisError(
          locale === 'ru'
            ? 'Выберите модель в разделе ИИ.'
            : 'Select a model in AI settings.',
        );
        return;
      }

      const result = await provider.ask({
        question: resolveSynopsisPrompt(book, locale, clarifyHint),
        context: {
          title: book.title,
          series: book.series,
          issue: book.issue,
          metadata: book.metadata,
          locale,
        },
        modelId,
      });

      const summary = result.answer.trim();
      if (!summary) {
        throw new Error(locale === 'ru' ? 'Пустой ответ от ИИ.' : 'Empty AI response.');
      }

      await comicFlipDb.putBook({
        ...book,
        metadata: {
          ...book.metadata,
          summary,
        },
      });
      await useLibraryStore.getState().loadLibrary();
    } catch (err) {
      setSynopsisError(
        err instanceof Error
          ? err.message
          : locale === 'ru'
            ? 'Не удалось сгенерировать описание.'
            : 'Failed to generate synopsis.',
      );
    } finally {
      setGeneratingSynopsis(false);
    }
  };

  return (
    <div ref={rootRef} className="cf-title-page">
      {coverUrl ? (
        <div className="cf-title-atmosphere" aria-hidden="true">
          <img src={coverUrl} alt="" className="cf-title-atmosphere__img" />
          <div className="cf-title-atmosphere__scrim" />
        </div>
      ) : null}

      <div className="cf-title-inner">
        <div className="cf-title-back">
          <Button
            variant="ghost"
            size="sm"
            iconLeft={<ArrowLeft size={15} aria-hidden="true" />}
            onClick={() => navigate(-1)}
          >
            {t(locale, 'common.back')}
          </Button>
          <div className="cf-title-back__actions">
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<Pencil size={14} aria-hidden="true" />}
              onClick={() => setEditModalOpen(true)}
            >
              {locale === 'ru' ? 'Изменить' : 'Edit'}
            </Button>
            <Button
              variant="danger"
              size="sm"
              iconLeft={<Trash2 size={14} aria-hidden="true" />}
              onClick={() => setDeleteModalOpen(true)}
            >
              {t(locale, 'common.delete')}
            </Button>
          </div>
        </div>

        <section className="cf-title-hero">
          <div ref={coverRef} className="cf-title-hero__cover">
            <CoverPlate
              src={coverUrl}
              alt={book.title}
              format={book.format}
              progress={progress / 100}
              featured
              fallbackTitle={book.title}
              onClick={() => navigate(`/read/${book.id}?page=${book.currentPage}`)}
            />
          </div>

          <div className="cf-title-hero__info">
            {book.series ? (
              <span className="cf-title-hero__series">
                {book.series}
                {book.issue ? ` · #${book.issue}` : ''}
              </span>
            ) : null}

            <h1 className="cf-title-hero__heading">{book.title}</h1>

            <div className="cf-title-meta-strip">
              {book.metadata.writer ? (
                <span>
                  {t(locale, 'title.writer')}: {book.metadata.writer}
                </span>
              ) : null}
              {book.metadata.publisher ? (
                <span>
                  {t(locale, 'title.publisher')}: {book.metadata.publisher}
                </span>
              ) : null}
              {book.metadata.year ? (
                <span>
                  {t(locale, 'title.year')}: {book.metadata.year}
                </span>
              ) : null}
              {book.metadata.genre ? (
                <span>
                  {t(locale, 'title.genre')}: {book.metadata.genre}
                </span>
              ) : null}
              <span>
                {t(locale, 'title.pages')}: {book.pageCount}
              </span>
            </div>

            {book.metadata.summary ? (
              <p className="cf-title-summary">{book.metadata.summary}</p>
            ) : null}

            {synopsisError ? (
              <p className="cf-title-ai-error" role="alert">
                {synopsisError}
              </p>
            ) : null}

            <div className="cf-title-status-rail" role="group" aria-label={t(locale, 'status.reading')}>
              {READING_STATUSES.map((status) => (
                <StatusPill
                  key={status}
                  status={status}
                  label={formatStatus(locale, status)}
                  active={book.status === status}
                  onClick={() => void setStatus(book.id, status)}
                />
              ))}
            </div>

            <div className="cf-rating-row">
              <div className="cf-stars" role="group" aria-label={t(locale, 'title.rating')}>
                {[1, 2, 3, 4, 5].map((value) => {
                  const filled = (book.rating ?? 0) >= value;
                  return (
                    <button
                      key={value}
                      type="button"
                      className={['cf-star-btn', filled && 'cf-star-btn--filled']
                        .filter(Boolean)
                        .join(' ')}
                      aria-label={`${t(locale, 'title.rating')}: ${value}`}
                      aria-pressed={book.rating === value}
                      onClick={() =>
                        void setRating(book.id, book.rating === value ? undefined : value)
                      }
                    >
                      <Star size={18} fill={filled ? 'currentColor' : 'none'} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>

              <Button
                variant={book.favorite ? 'secondary' : 'ghost'}
                size="sm"
                iconLeft={
                  <Heart
                    size={15}
                    fill={book.favorite ? 'var(--accent)' : 'none'}
                    color={book.favorite ? 'var(--accent)' : undefined}
                    aria-hidden="true"
                  />
                }
                aria-pressed={book.favorite}
                onClick={() => void toggleFavorite(book.id)}
              >
                {book.favorite ? t(locale, 'title.unfavorite') : t(locale, 'title.favorite')}
              </Button>
            </div>

            <div className="cf-title-controls">
              <Button
                variant="primary"
                size="lg"
                iconRight={<ArrowRight size={17} aria-hidden="true" />}
                onClick={() => navigate(`/read/${book.id}?page=${book.currentPage}`)}
              >
                {hasProgress
                  ? t(locale, 'title.resumeAt', { page: book.currentPage + 1 })
                  : t(locale, 'title.readNow')}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                iconLeft={<Sparkles size={16} aria-hidden="true" />}
                disabled={!hasConfiguredAi || generatingSynopsis}
                onClick={() => void handleGenerateSynopsis()}
              >
                {generatingSynopsis
                  ? locale === 'ru'
                    ? 'Генерация...'
                    : 'Generating...'
                  : locale === 'ru'
                    ? 'Описание ИИ'
                    : 'AI Synopsis'}
              </Button>
              {!hasConfiguredAi ? (
                <Link to="/ai" className="cf-title-ai-link">
                  {locale === 'ru' ? 'Настроить ИИ →' : 'Configure AI →'}
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        <section className="cf-title-section">
          <div className="cf-title-section__head">
            <h2 className="cf-title-section__title">{t(locale, 'title.chapters')}</h2>
            <span className="cf-title-section__count">
              {String(seriesIssues.length).padStart(3, '0')}
            </span>
          </div>

          <div className="cf-issues-list">
            {seriesIssues.map((issue, idx) => (
              <div
                key={issue.id}
                className={[
                  'cf-issue-row-wrap',
                  issue.id === book.id && 'cf-issue-row-wrap--current',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <IndexRow
                  indexLabel={issue.issue ? `#${issue.issue}` : String(idx + 1).padStart(3, '0')}
                  title={issue.title}
                  subtitle={`${issue.pageCount} ${locale === 'ru' ? 'стр.' : 'p.'}`}
                  format={issue.format}
                  status={issue.status}
                  statusLabel={formatStatus(locale, issue.status)}
                  progress={computeProgress(issue) / 100}
                  onClick={() => navigate(`/read/${issue.id}?page=${issue.currentPage}`)}
                />
              </div>
            ))}
          </div>
        </section>

        <section className="cf-title-section">
          <div className="cf-title-section__head">
            <h2 className="cf-title-section__title">{t(locale, 'title.glossary')}</h2>
            <span className="cf-title-section__count">{book.seriesKey}</span>
          </div>
          <GlossaryEditor seriesKey={book.seriesKey} locale={locale} />
        </section>
      </div>

      <MetadataEditorModal
        open={editModalOpen}
        book={book}
        locale={locale}
        clarifyHint={clarifyHint}
        onClarifyHintChange={setClarifyHint}
        onClose={() => setEditModalOpen(false)}
      />

      <Modal
        open={deleteModalOpen}
        title={t(locale, 'common.delete')}
        size="sm"
        closeLabel={t(locale, 'common.close')}
        onClose={() => setDeleteModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteModalOpen(false)}>
              {t(locale, 'common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void handleDelete()}>
              {t(locale, 'common.delete')}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          {locale === 'ru'
            ? `Удалить «${book.title}» и все его локальные страницы?`
            : `Delete "${book.title}" and all locally stored pages?`}
        </p>
      </Modal>
    </div>
  );
}
