import { useEffect, useRef, useState } from 'react';
import { BookOpen, Plus, Sparkles, X } from 'lucide-react';
import type { LocaleId } from '../../core/types';
import { createDemoComicFile } from '../../engines/archives/demo-comic';
import { errorMessage, t } from '../../i18n';
import { Button, EmptyState } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';

export interface ImportDropzoneProps {
  locale?: LocaleId;
  prominent?: boolean;
  variant?: 'empty' | 'button' | 'status';
  className?: string;
}

const ACCEPTED_EXTENSIONS = '.cbz,.cbr,.zip,.rar,.pdf';

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

export function ImportDropzone({
  locale = 'ru',
  prominent = false,
  variant,
  className,
}: ImportDropzoneProps) {
  const mode = variant ?? (prominent ? 'empty' : 'button');
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);

  const importing = useLibraryStore((s) => s.importing);
  const importProgress = useLibraryStore((s) => s.importProgress);
  const importErrors = useLibraryStore((s) => s.importErrors);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const clearImportErrors = useLibraryStore((s) => s.clearImportErrors);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || importing) return;
    void importFiles(files);
  };

  const handleLoadDemo = async () => {
    if (importing || loadingDemo) return;
    setLoadingDemo(true);
    try {
      const demo = await createDemoComicFile(locale);
      await importFiles([demo]);
    } finally {
      setLoadingDemo(false);
    }
  };

  useEffect(() => {
    if (mode === 'status') return;
    const isDesktop =
      typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches;
    if (!isDesktop) return;

    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDragging(true);
    };

    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
    };

    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragging(false);
    };

    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setDragging(false);
      handleFiles(event.dataTransfer?.files ?? null);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  });

  const progressPct =
    importProgress && importProgress.totalPages > 0
      ? Math.round((importProgress.page / importProgress.totalPages) * 100)
      : 0;

  const statusBlock =
    importProgress || importErrors.length > 0 ? (
      <div className={['cf-import-status', className].filter(Boolean).join(' ')}>
        {importProgress ? (
          <div className="cf-dropzone__progress" aria-live="polite">
            <div className="cf-dropzone__progress-label">
              <span>
                [{importProgress.fileIndex}/{importProgress.totalFiles}]{' '}
                {importProgress.currentFile}
              </span>
              <span>
                {importProgress.totalPages > 0
                  ? `${importProgress.page} / ${importProgress.totalPages}`
                  : t(locale, 'common.loading')}
              </span>
            </div>
            <div
              className="cf-dropzone__bar"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="cf-dropzone__bar-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        ) : null}

        {importErrors.length > 0 ? (
          <div className="cf-dropzone__errors" role="alert">
            {importErrors.map((err) => (
              <div
                key={err.id}
                className={[
                  'cf-dropzone__error-item',
                  err.duplicate && 'cf-dropzone__error-item--dup',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <span>
                  <strong>{err.filename}</strong>:{' '}
                  {err.duplicate
                    ? locale === 'ru'
                      ? 'Файл уже есть в библиотеке (дубликат пропущен).'
                      : 'Already in library (duplicate skipped).'
                    : errorMessage(locale, err.code)}
                </span>
              </div>
            ))}
            <div>
              <Button
                variant="ghost"
                size="sm"
                iconLeft={<X size={14} aria-hidden="true" />}
                onClick={clearImportErrors}
              >
                {t(locale, 'common.dismiss')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    ) : null;

  if (mode === 'status') {
    return statusBlock;
  }

  const dropVeil = dragging ? (
    <div className="cf-drop-veil" aria-hidden="true">
      <div className="cf-drop-veil__label">{t(locale, 'library.dropzoneHint')}</div>
    </div>
  ) : null;

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      multiple
      accept={ACCEPTED_EXTENSIONS}
      className="sr-only"
      onChange={(event) => {
        handleFiles(event.target.files);
        event.target.value = '';
      }}
    />
  );

  if (mode === 'button') {
    return (
      <>
        {fileInput}
        <Button
          variant="secondary"
          size="sm"
          disabled={importing}
          iconLeft={<Plus size={15} aria-hidden="true" />}
          className={className}
          onClick={() => inputRef.current?.click()}
        >
          {locale === 'ru' ? 'Добавить' : 'Add'}
        </Button>
        {dropVeil}
      </>
    );
  }

  return (
    <>
      {fileInput}
      <EmptyState
        icon={<BookOpen size={30} />}
        title={t(locale, 'library.emptyTitle')}
        description={t(locale, 'library.emptyDescription')}
        className={className}
        action={
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.625rem' }}>
            <Button
              variant="primary"
              size="lg"
              disabled={importing || loadingDemo}
              iconLeft={<Plus size={17} aria-hidden="true" />}
              onClick={() => inputRef.current?.click()}
            >
              {locale === 'ru'
                ? 'Открыть файл — CBZ, CBR, PDF'
                : 'Open file — CBZ, CBR, PDF'}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              disabled={importing || loadingDemo}
              iconLeft={<Sparkles size={16} aria-hidden="true" />}
              onClick={() => void handleLoadDemo()}
            >
              {loadingDemo
                ? t(locale, 'common.loading')
                : locale === 'ru'
                  ? 'Демо-комикс (4 стр.)'
                  : 'Demo Comic (4p)'}
            </Button>
          </div>
        }
      />
      {statusBlock}
      {dropVeil}
    </>
  );
}
