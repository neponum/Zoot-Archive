import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, AlertTriangle, MessageSquare, Send } from 'lucide-react';

interface BugReportModalProps {
  show: boolean;
  onClose: () => void;
  context: {
    chapter: string;
    line: number;
    history: { speaker: string | null; text: string }[];
    translator?: string | null;
  };
  /** Русский интерфейс; иначе — английский. */
  isRu?: boolean;
}

export const BugReportModal: React.FC<BugReportModalProps> = ({
  show,
  onClose,
  context,
  isRu = true,
}) => {
  const tr = (ru: string, en: string) => (isRu ? ru : en);
  const [type, setType] = useState<'player' | 'translation'>('translation');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (show) {
      setError(null);
      setSuccess(false);
      setDescription('');
    }
  }, [show]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) return;

    setIsSubmitting(true);
    setError(null);
    try {
      // В истории хранятся тяжёлые stateSnapshot для прыжков по логу —
      // в отчёт отправляем только последние реплики и только текст.
      const compactHistory = context.history
        .slice(-30)
        .map((entry) => ({ speaker: entry.speaker, text: entry.text }));
      const res = await fetch('/api/bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          description,
          context: { ...context, history: compactHistory },
        }),
      });
      const raw = await res.text();
      let data: { error?: string } | null = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        // Сервер мог вернуть HTML (413/404/прокси) — не роняем форму
        // сообщением JSON.parse, показываем понятную ошибку по статусу.
      }
      if (res.ok) {
        setSuccess(true);
      } else {
        const fallback = res.status === 413
          ? tr('Слишком большой отчёт — попробуйте короче.', 'The report is too large — try making it shorter.')
          : tr(`Не удалось отправить отчёт (код ${res.status})`, `Failed to submit the report (HTTP ${res.status})`);
        setError(data?.error || fallback);
      }
    } catch (e: any) {
      setError(e?.message || tr('Не удалось отправить отчёт', 'Failed to submit the report'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 z-[100] bg-black/80 flex items-center justify-center p-4"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            className="bg-[#1a1a1a] border border-white/20 rounded-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="flex items-center justify-between p-6 border-b border-white/10">
              <h2 className="text-xl font-medium text-white flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-yellow-500" />
                {tr('Сообщить об ошибке', 'Report an issue')}
              </h2>
              <button 
                onClick={onClose}
                className="text-white/60 hover:text-white transition-colors p-2"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto">
              {success ? (
                <div className="text-center py-12">
                  <div className="w-16 h-16 bg-green-500/20 text-green-500 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Send className="w-8 h-8" />
                  </div>
                  <h3 className="text-xl font-medium text-white mb-2">{tr('Отправлено!', 'Submitted!')}</h3>
                  <p className="text-white/60 mb-8">{tr('Спасибо, ваш репорт успешно отправлен команде.', 'Thank you, your report has been sent to the team.')}</p>
                  <button
                    onClick={onClose}
                    className="bg-white text-black px-8 py-3 rounded-lg font-medium hover:bg-white/90 transition-colors w-full"
                  >
                    {tr('Закрыть', 'Close')}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-6">
                  <div className="bg-white/5 border border-white/10 rounded-lg p-3 text-xs text-white/50 leading-relaxed">
                    {tr('Отчёт отправляется анонимно — вход и Discord-профиль не нужны. Пожалуйста, не указывайте личные данные.', 'The report is anonymous — no login or Discord profile required. Please do not include personal data.')}
                  </div>

                  {/* Readonly Context */}
                  <div className="bg-black/40 border border-white/10 rounded-lg p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-white/50">{tr('Глава:', 'Chapter:')}</span>
                      <span className="text-white">{context.chapter}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-white/50">{tr('Строка:', 'Line:')}</span>
                      <span className="text-white">{context.line}</span>
                    </div>
                  </div>

                  {/* Type Selection */}
                  <div className="space-y-3">
                    <label className="text-sm font-medium text-white/80">{tr('Тип проблемы:', 'Issue type:')}</label>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setType('translation')}
                        className={`flex flex-col items-center p-4 rounded-xl border transition-all ${
                          type === 'translation' 
                            ? 'border-green-500 bg-green-500/10 text-green-400' 
                            : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10 hover:border-white/20'
                        }`}
                      >
                        <MessageSquare className="w-6 h-6 mb-2" />
                        <span className="text-sm font-medium">{tr('Перевод / Текст', 'Translation / Text')}</span>
                        <span className="text-xs opacity-60 mt-1">{tr('Опечатки, контекст', 'Typos, context')}</span>
                      </button>
                      
                      <button
                        type="button"
                        onClick={() => setType('player')}
                        className={`flex flex-col items-center p-4 rounded-xl border transition-all ${
                          type === 'player' 
                            ? 'border-red-500 bg-red-500/10 text-red-400' 
                            : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10 hover:border-white/20'
                        }`}
                      >
                        <AlertTriangle className="w-6 h-6 mb-2" />
                        <span className="text-sm font-medium">{tr('Плеер / Логика', 'Player / Logic')}</span>
                        <span className="text-xs opacity-60 mt-1">{tr('Креш, нет звука, баги', 'Crash, no sound, bugs')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Description */}
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-white/80">{tr('Описание проблемы:', 'Issue description:')}</label>
                    <p className="text-[11px] leading-snug text-white/40">
                      {tr(
                        'Если ошибка в переводе или тексте — укажите, что не так, и, если можете, предложите правильный вариант. Глава и строка уже подставлены выше.',
                        'If the issue is in the translation or text, describe what is wrong and suggest a correction if you can. The chapter and line are already filled in above.'
                      )}
                    </p>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={tr('Например: в этой реплике потерян смысл / опечатка / неверное имя...', 'For example: this line loses the meaning / typo / wrong name...')}
                      required
                      className="w-full h-32 bg-black/40 border border-white/20 rounded-lg p-3 text-white placeholder-white/30 focus:outline-none focus:border-white/60 transition-colors"
                      onKeyDown={(e) => e.stopPropagation()}
                    />
                  </div>

                  {error && (
                    <div className="bg-red-500/10 text-red-400 border border-red-500/20 p-3 rounded-lg text-sm">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting || !description.trim()}
                    className="w-full bg-white text-black py-4 rounded-xl font-medium flex items-center justify-center gap-2 hover:bg-white/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? (
                      <div className="w-5 h-5 border-2 border-black/20 border-t-black rounded-full animate-spin" />
                    ) : (
                      <>
                        <Send className="w-5 h-5" />
                        {tr('Отправить репорт', 'Submit report')}
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
