import { useEffect, useState, type FormEvent } from 'react';
import { Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { removeGlossaryEntry, upsertGlossaryEntry } from '../../ai/glossary';
import type { LocaleId, SeriesGlossary, SeriesGlossaryEntry } from '../../core/types';
import { t } from '../../i18n';
import { Button } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';

export interface GlossaryEditorProps {
  seriesKey: string;
  locale?: LocaleId;
}

export function GlossaryEditor({ seriesKey, locale = 'ru' }: GlossaryEditorProps) {
  const loadGlossary = useLibraryStore((s) => s.loadGlossary);
  const saveGlossary = useLibraryStore((s) => s.saveGlossary);
  const stored = useLibraryStore((s) => s.glossaries[seriesKey]);

  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void loadGlossary(seriesKey);
  }, [seriesKey, loadGlossary]);

  const glossary: SeriesGlossary = stored ?? {
    seriesKey,
    entries: [],
    updatedAt: 0,
  };

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    const s = source.trim();
    const tgt = target.trim();
    if (!s || !tgt || saving) return;

    setSaving(true);
    try {
      const next = upsertGlossaryEntry(glossary, {
        source: s,
        target: tgt,
        ...(note.trim() ? { note: note.trim() } : {}),
        locked: false,
      });
      await saveGlossary(next);
      setSource('');
      setTarget('');
      setNote('');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleLock = async (entry: SeriesGlossaryEntry) => {
    const next = upsertGlossaryEntry(glossary, {
      ...entry,
      locked: !entry.locked,
    });
    await saveGlossary(next);
  };

  const handleRemove = async (entrySource: string) => {
    const next = removeGlossaryEntry(glossary, entrySource);
    await saveGlossary(next);
  };

  return (
    <div className="cf-glossary">
      <form className="cf-glossary__form" onSubmit={(e) => void handleAdd(e)}>
        <input
          type="text"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder={t(locale, 'ai.glossarySource')}
          aria-label={t(locale, 'ai.glossarySource')}
          className="cf-glossary__input"
        />
        <input
          type="text"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder={t(locale, 'ai.glossaryTarget')}
          aria-label={t(locale, 'ai.glossaryTarget')}
          className="cf-glossary__input"
        />
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t(locale, 'ai.glossaryNote')}
          aria-label={t(locale, 'ai.glossaryNote')}
          className="cf-glossary__input"
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={saving || !source.trim() || !target.trim()}
          iconLeft={<Plus size={15} aria-hidden="true" />}
        >
          {t(locale, 'ai.glossaryAdd')}
        </Button>
      </form>

      {glossary.entries.length === 0 ? (
        <p className="cf-page__meta">{t(locale, 'ai.glossaryEmpty')}</p>
      ) : (
        <div className="cf-glossary__list">
          {glossary.entries.map((entry) => (
            <div key={entry.source} className="cf-glossary__row">
              <div className="cf-glossary__term">
                <span className="cf-glossary__source">{entry.source}</span>
                {entry.note ? <span className="cf-glossary__note">{entry.note}</span> : null}
              </div>
              <span className="cf-glossary__arrow" aria-hidden="true">
                -&gt;
              </span>
              <span className="cf-glossary__term">{entry.target}</span>
              <div className="cf-glossary__actions">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t(locale, 'ai.glossaryLocked')}
                  aria-pressed={Boolean(entry.locked)}
                  onClick={() => void handleToggleLock(entry)}
                >
                  {entry.locked ? (
                    <Lock size={14} aria-hidden="true" />
                  ) : (
                    <Unlock size={14} aria-hidden="true" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t(locale, 'common.delete')}
                  onClick={() => void handleRemove(entry.source)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
