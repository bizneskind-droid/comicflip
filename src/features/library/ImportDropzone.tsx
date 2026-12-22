import { useRef, useState, type DragEvent } from 'react';
import { Upload, X } from 'lucide-react';
import type { LocaleId } from '../../core/types';
import { errorMessage, t } from '../../i18n';
import { Button } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';

export interface ImportDropzoneProps {
  locale?: LocaleId;
  prominent?: boolean;
  className?: string;
}

const ACCEPTED_EXTENSIONS = '.cbz,.cbr,.zip,.rar,.pdf';

export function ImportDropzone({
  locale = 'ru',
  prominent = false,
  className,
}: ImportDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const importing = useLibraryStore((s) => s.importing);
  const importProgress = useLibraryStore((s) => s.importProgress);
  const importErrors = useLibraryStore((s) => s.importErrors);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const clearImportErrors = useLibraryStore((s) => s.clearImportErrors);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || importing) return;
    void importFiles(files);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    handleFiles(event.dataTransfer.files);
  };

  const progressPct =
    importProgress && importProgress.totalPages > 0
      ? Math.round((importProgress.page / importProgress.totalPages) * 100)
      : 0;

  return (
    <div
      className={[
        'cf-dropzone',
        dragging && 'cf-dropzone--active',
        prominent && 'cf-dropzone--prominent',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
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

      <div className="cf-dropzone__row">
        <div className="cf-dropzone__lead">
          <Upload size={18} aria-hidden="true" />
          <span>{t(locale, 'library.dropzoneHint')}</span>
        </div>
        <Button
          variant={prominent ? 'primary' : 'secondary'}
          size={prominent ? 'lg' : 'sm'}
          disabled={importing}
          onClick={() => inputRef.current?.click()}
        >
          {t(locale, 'library.importCta')}
        </Button>
      </div>

      {importProgress ? (
        <div className="cf-dropzone__progress" aria-live="polite">
          <div className="cf-dropzone__progress-label">
            <span>
              [{importProgress.fileIndex}/{importProgress.totalFiles}] {importProgress.currentFile}
            </span>
            <span>
              {importProgress.totalPages > 0
                ? `${importProgress.page} / ${importProgress.totalPages}`
                : t(locale, 'common.loading')}
            </span>
          </div>
          <div className="cf-dropzone__bar" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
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
  );
}
