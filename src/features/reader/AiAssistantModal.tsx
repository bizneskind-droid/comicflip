import { Loader2, Send, Sparkles, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { LocaleId } from '../../core/types';

export interface AiAssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
}

export interface AiAssistantModalProps {
  open: boolean;
  bookId: string;
  bookTitle: string;
  page: number;
  locale: LocaleId;
  onAskAssistant?: (bookId: string, page: number, question: string) => Promise<string>;
  onClose: () => void;
}

const QUICK_PROMPTS_RU = [
  'Кто на странице?',
  'Объясни сцену',
  'Краткий контекст',
] as const;

const QUICK_PROMPTS_EN = [
  'Who is on this page?',
  'Explain this scene',
  'Brief context',
] as const;

export function AiAssistantModal({
  open,
  bookId,
  bookTitle,
  page,
  locale,
  onAskAssistant,
  onClose,
}: AiAssistantModalProps) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<AiAssistantMessage[]>([]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isRu = locale === 'ru';
  const quickPrompts = isRu ? QUICK_PROMPTS_RU : QUICK_PROMPTS_EN;

  const submitQuestion = async (raw: string): Promise<void> => {
    const trimmed = raw.trim();
    if (!trimmed || busy) return;

    const userMsg: AiAssistantMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');

    if (!onAskAssistant) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now() + 1}`,
          role: 'assistant',
          text: isRu
            ? 'ИИ-ассистент пока не подключён. Настройте провайдера и ключ в разделе /ai.'
            : 'AI assistant is not configured yet. Set up a provider and API key in /ai.',
          error: true,
        },
      ]);
      return;
    }

    setBusy(true);
    try {
      const answer = await onAskAssistant(bookId, page, trimmed);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now() + 1}`,
          role: 'assistant',
          text: answer.trim() || (isRu ? 'Пустой ответ от модели.' : 'Empty response from model.'),
        },
      ]);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : isRu
            ? 'Не удалось получить ответ. Проверьте настройки провайдера в /ai.'
            : 'Failed to get a response. Check your provider settings in /ai.';
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now() + 1}`,
          role: 'assistant',
          text: message,
          error: true,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div
      className="cf-nav-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isRu ? 'ИИ-ассистент страницы' : 'Page AI Assistant'}
      onClick={onClose}
    >
      <div className="cf-ai-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cf-nav-modal-head">
          <div className="cf-ai-modal-heading">
            <Sparkles size={16} className="cf-ai-modal-icon" />
            <div>
              <h2 className="cf-nav-modal-title">
                {isRu ? 'ИИ-ассистент' : 'AI Assistant'}
              </h2>
              <span className="cf-hud-meta">
                {bookTitle} · {isRu ? 'Стр.' : 'Page'} {page + 1}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={isRu ? 'Закрыть' : 'Close'}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="cf-ai-modal-body">
          {messages.length === 0 ? (
            <p className="cf-ai-empty">
              {isRu
                ? 'Задайте вопрос по текущей странице или выберите быстрый запрос:'
                : 'Ask a question about the current page or pick a quick prompt:'}
            </p>
          ) : (
            <div className="cf-ai-messages">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`cf-ai-msg cf-ai-msg--${m.role}${m.error ? ' cf-ai-msg--error' : ''}`}
                >
                  {m.text}
                </div>
              ))}
              {busy && (
                <div className="cf-ai-msg cf-ai-msg--assistant cf-ai-msg--loading">
                  <Loader2 size={14} className="cf-hud-spin" />
                  <span>{isRu ? 'Думаю...' : 'Thinking...'}</span>
                </div>
              )}
            </div>
          )}

          <div className="cf-ai-prompts">
            {quickPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="cf-ai-prompt-chip"
                disabled={busy}
                onClick={() => void submitQuestion(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        <form className="cf-ai-modal-foot" onSubmit={handleSubmit}>
          <input
            type="text"
            className="cf-ai-input"
            value={question}
            placeholder={
              isRu ? 'Спросите про диалог, персонажа или сюжет...' : 'Ask about dialogue, character, or plot...'
            }
            disabled={busy}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button
            type="submit"
            className="cf-hud-btn cf-hud-btn--active"
            disabled={busy || !question.trim()}
            aria-label={isRu ? 'Отправить' : 'Send'}
          >
            {busy ? <Loader2 size={14} className="cf-hud-spin" /> : <Send size={14} />}
          </button>
        </form>
      </div>
    </div>
  );
}
