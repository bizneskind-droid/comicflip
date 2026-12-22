import { useState } from 'react';
import { BookOpen, Heart, Info, Trash2 } from 'lucide-react';
import { READING_STATUSES } from '../../core/collection';
import type { BookRecord, LocaleId } from '../../core/types';
import { formatStatus, t } from '../../i18n';
import { Button, Modal, StatusPill } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';

export interface BookActionModalProps {
  book: BookRecord | null;
  locale: LocaleId;
  onClose: () => void;
  onRead: (book: BookRecord) => void;
  onDetails: (book: BookRecord) => void;
}

export function BookActionModal({
  book,
  locale,
  onClose,
  onRead,
  onDetails,
}: BookActionModalProps) {
  const setStatus = useLibraryStore((s) => s.setStatus);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const deleteBook = useLibraryStore((s) => s.deleteBook);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleClose = () => {
    setConfirmDelete(false);
    onClose();
  };

  const handleDelete = async () => {
    if (!book || deleting) return;
    setDeleting(true);
    try {
      await deleteBook(book.id);
      setConfirmDelete(false);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      open={book !== null}
      title={book?.title ?? ''}
      onClose={handleClose}
      size="sm"
      closeLabel={t(locale, 'common.close')}
    >
      {book ? (
        <div className="cf-book-actions">
          <div className="cf-book-actions__primary">
            <Button
              variant="primary"
              onClick={() => {
                handleClose();
                onRead(book);
              }}
            >
              <BookOpen size={16} aria-hidden="true" />
              <span>{t(locale, 'title.readNow')}</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                handleClose();
                onDetails(book);
              }}
            >
              <Info size={16} aria-hidden="true" />
              <span>{locale === 'ru' ? 'Подробнее' : 'Details'}</span>
            </Button>
          </div>

          <div className="cf-book-actions__section">
            <span className="cf-book-actions__label">{locale === 'ru' ? 'Статус' : 'Status'}</span>
            <div className="cf-book-actions__statuses">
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
          </div>

          <div className="cf-book-actions__footer">
            <Button
              variant="secondary"
              onClick={() => void toggleFavorite(book.id)}
            >
              <Heart
                size={15}
                fill={book.favorite ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              <span>
                {book.favorite
                  ? locale === 'ru'
                    ? 'В избранном'
                    : 'Favorited'
                  : t(locale, 'title.favorite')}
              </span>
            </Button>

            {confirmDelete ? (
              <div className="cf-book-actions__confirm">
                <Button
                  variant="danger"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  <span>{locale === 'ru' ? 'Точно удалить?' : 'Confirm delete'}</span>
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                  {t(locale, 'common.cancel')}
                </Button>
              </div>
            ) : (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={15} aria-hidden="true" />
                <span>{t(locale, 'common.delete')}</span>
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
