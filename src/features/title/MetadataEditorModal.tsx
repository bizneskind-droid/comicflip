import { useEffect, useState, type FormEvent } from 'react';
import { normalizeSeriesKey } from '../../core/collection';
import type { BookRecord, LocaleId, ReadingDirection } from '../../core/types';
import { Button, Modal } from '../../design';
import { comicFlipDb } from '../../platform/db';
import { useLibraryStore } from '../../state/libraryStore';
import './title.css';

export type PublicationKind = 'comic' | 'manga' | 'manhwa' | 'manhua';

const KIND_TOKEN_RE = /^(?:comic|manga|manhwa|manhua|комикс|манга|манхва|маньхуа)$/i;

const KIND_LABEL: Record<PublicationKind, string> = {
  comic: 'Comic',
  manga: 'Manga',
  manhwa: 'Manhwa',
  manhua: 'Manhua',
};

export function inferPublicationKind(book: BookRecord): PublicationKind {
  const haystack = [book.metadata.genre, book.metadata.storyArc, book.metadata.publisher]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();

  if (/\b(?:manhwa|манхва)\b/.test(haystack)) return 'manhwa';
  if (/\b(?:manhua|маньхуа)\b/.test(haystack)) return 'manhua';
  if (/\b(?:manga|манга)\b/.test(haystack)) return 'manga';
  if (/\b(?:comic|комикс)\b/.test(haystack)) return 'comic';
  if (book.metadata.manga) return 'manga';
  if (book.direction === 'rtl') return 'manga';
  return 'comic';
}

function mergeKindIntoGenre(existingGenre: string | undefined, kind: PublicationKind): string {
  const extras = (existingGenre ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !KIND_TOKEN_RE.test(part));
  return [KIND_LABEL[kind], ...extras].join(', ');
}

export interface MetadataEditorModalProps {
  open: boolean;
  book: BookRecord;
  locale: LocaleId;
  clarifyHint: string;
  onClarifyHintChange: (hint: string) => void;
  onClose: () => void;
}

export function MetadataEditorModal({
  open,
  book,
  locale,
  clarifyHint,
  onClarifyHintChange,
  onClose,
}: MetadataEditorModalProps) {
  const isRu = locale === 'ru';

  const [title, setTitle] = useState(book.title);
  const [series, setSeries] = useState(book.series);
  const [issue, setIssue] = useState(book.issue ?? '');
  const [volume, setVolume] = useState(book.volume ?? '');
  const [publicationKind, setPublicationKind] = useState<PublicationKind>(() =>
    inferPublicationKind(book),
  );
  const [direction, setDirection] = useState<ReadingDirection>(book.direction);
  const [publisher, setPublisher] = useState(book.metadata.publisher ?? '');
  const [writer, setWriter] = useState(book.metadata.writer ?? '');
  const [year, setYear] = useState(book.metadata.year ? String(book.metadata.year) : '');
  const [storyArc, setStoryArc] = useState(book.metadata.storyArc ?? '');
  const [summary, setSummary] = useState(book.metadata.summary ?? '');
  const [hintDraft, setHintDraft] = useState(clarifyHint);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(book.title);
    setSeries(book.series);
    setIssue(book.issue ?? '');
    setVolume(book.volume ?? '');
    setPublicationKind(inferPublicationKind(book));
    setDirection(book.direction);
    setPublisher(book.metadata.publisher ?? '');
    setWriter(book.metadata.writer ?? '');
    setYear(book.metadata.year ? String(book.metadata.year) : '');
    setStoryArc(book.metadata.storyArc ?? '');
    setSummary(book.metadata.summary ?? '');
    setHintDraft(clarifyHint);
    setError(null);
  }, [open, book, clarifyHint]);

  const handleKindChange = (nextKind: PublicationKind) => {
    setPublicationKind(nextKind);
    setDirection(nextKind === 'manga' ? 'rtl' : 'ltr');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextTitle = title.trim() || book.title;
    const nextSeries = series.trim() || nextTitle;
    const nextIssue = issue.trim() || undefined;
    const nextVolume = volume.trim() || undefined;
    const nextPublisher = publisher.trim() || undefined;
    const nextWriter = writer.trim() || undefined;
    const nextStoryArc = storyArc.trim() || undefined;
    const nextSummary = summary.trim() || undefined;
    const parsedYear = year.trim() ? Number(year.trim()) : undefined;
    const nextYear =
      parsedYear !== undefined && Number.isInteger(parsedYear) && parsedYear >= 1800 && parsedYear <= 2200
        ? parsedYear
        : undefined;

    if (year.trim() && nextYear === undefined) {
      setError(isRu ? 'Укажите корректный год (1800–2200).' : 'Enter a valid year (1800–2200).');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await comicFlipDb.putBook({
        ...book,
        title: nextTitle,
        series: nextSeries,
        seriesKey: normalizeSeriesKey(nextSeries),
        issue: nextIssue,
        volume: nextVolume,
        direction,
        metadata: {
          ...book.metadata,
          title: nextTitle,
          series: nextSeries,
          issue: nextIssue,
          volume: nextVolume,
          publisher: nextPublisher,
          writer: nextWriter,
          year: nextYear,
          storyArc: nextStoryArc,
          summary: nextSummary,
          manga: publicationKind !== 'comic',
          genre: mergeKindIntoGenre(book.metadata.genre, publicationKind),
        },
      });
      await useLibraryStore.getState().loadLibrary();
      onClarifyHintChange(hintDraft.trim());
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isRu
            ? 'Не удалось сохранить метаданные.'
            : 'Failed to save metadata.',
      );
    } finally {
      setSaving(false);
    }
  };

  const formId = `cf-meta-editor-${book.id}`;

  return (
    <Modal
      open={open}
      title={isRu ? 'Редактировать метаданные' : 'Edit Metadata'}
      size="lg"
      closeLabel={isRu ? 'Закрыть' : 'Close'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            {isRu ? 'Отмена' : 'Cancel'}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={saving}>
            {saving ? (isRu ? 'Сохранение...' : 'Saving...') : isRu ? 'Сохранить' : 'Save'}
          </Button>
        </>
      }
    >
      <form id={formId} className="cf-meta-form" onSubmit={(e) => void handleSubmit(e)}>
        {error ? (
          <p className="cf-title-ai-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="cf-meta-grid">
          <label className="cf-meta-field cf-meta-field--wide">
            <span className="cf-meta-label">{isRu ? 'Название' : 'Title'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </label>

          <label className="cf-meta-field cf-meta-field--wide">
            <span className="cf-meta-label">{isRu ? 'Серия' : 'Series'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={series}
              onChange={(e) => setSeries(e.target.value)}
            />
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Выпуск / глава' : 'Issue'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={issue}
              onChange={(e) => setIssue(e.target.value)}
              placeholder="001"
            />
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Том' : 'Volume'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={volume}
              onChange={(e) => setVolume(e.target.value)}
              placeholder="1"
            />
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Формат издания' : 'Publication kind'}</span>
            <select
              className="cf-meta-input"
              value={publicationKind}
              onChange={(e) => handleKindChange(e.target.value as PublicationKind)}
            >
              <option value="comic">{isRu ? 'Комикс' : 'Comic'}</option>
              <option value="manga">{isRu ? 'Манга' : 'Manga'}</option>
              <option value="manhwa">{isRu ? 'Манхва' : 'Manhwa'}</option>
              <option value="manhua">{isRu ? 'Маньхуа' : 'Manhua'}</option>
            </select>
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Направление чтения' : 'Reading direction'}</span>
            <select
              className="cf-meta-input"
              value={direction}
              onChange={(e) => setDirection(e.target.value as ReadingDirection)}
            >
              <option value="ltr">{isRu ? 'Слева направо (LTR)' : 'Left to right (LTR)'}</option>
              <option value="rtl">{isRu ? 'Справа налево (RTL)' : 'Right to left (RTL)'}</option>
            </select>
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Издатель' : 'Publisher'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={publisher}
              onChange={(e) => setPublisher(e.target.value)}
            />
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Автор' : 'Writer'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={writer}
              onChange={(e) => setWriter(e.target.value)}
            />
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Год' : 'Year'}</span>
            <input
              type="number"
              inputMode="numeric"
              min={1800}
              max={2200}
              className="cf-meta-input"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="2024"
            />
          </label>

          <label className="cf-meta-field">
            <span className="cf-meta-label">{isRu ? 'Сюжетная арка' : 'Story arc'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={storyArc}
              onChange={(e) => setStoryArc(e.target.value)}
            />
          </label>

          <label className="cf-meta-field cf-meta-field--wide">
            <span className="cf-meta-label">{isRu ? 'Описание' : 'Summary'}</span>
            <textarea
              className="cf-meta-textarea"
              rows={4}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>

          <label className="cf-meta-field cf-meta-field--wide">
            <span className="cf-meta-label">{isRu ? 'Уточнение для ИИ' : 'AI clarify hint'}</span>
            <input
              type="text"
              className="cf-meta-input"
              value={hintDraft}
              onChange={(e) => setHintDraft(e.target.value)}
              placeholder={
                isRu
                  ? 'Например: японская манга 2019 года, без спойлеров'
                  : 'e.g., 2019 Japanese manga, spoiler-free tone'
              }
            />
            <span className="cf-meta-hint">
              {isRu
                ? 'Учитывается при генерации описания ИИ на странице тайтла.'
                : 'Used when generating the AI synopsis on this title page.'}
            </span>
          </label>
        </div>
      </form>
    </Modal>
  );
}
