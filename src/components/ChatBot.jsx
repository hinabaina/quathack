import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X, Send, RotateCcw, Bot, User } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { chatEndpoint } from '../lib/chatApi';

const wakeupNote = {
  ru: 'Ассистент просыпается, ответ займёт до минуты…',
  kz: 'Көмекші іске қосылып жатыр, жауап бір минутқа дейін кешігуі мүмкін…',
  en: 'The assistant is waking up. A reply may take up to a minute…',
};

export default function ChatBot({ defaultOpen = false }) {
  const { t, language } = useLanguage();
  const prefersReducedMotion = useReducedMotion();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [conversation, setConversation] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showWakeupNote, setShowWakeupNote] = useState(false);
  const hasSentRequest = useRef(false);
  const activeRequest = useRef(null);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  const messages = [{ role: 'assistant', content: t.chat.greeting }, ...conversation];

  useEffect(() => () => activeRequest.current?.abort(), []);

  useEffect(() => {
    if (!isOpen) return;
    messagesEndRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 150);
    return () => clearTimeout(focusTimer);
  }, [isOpen, conversation.length, prefersReducedMotion]);

  const handleSend = async (textToSend) => {
    const query = (textToSend || input).trim();
    if (!query || activeRequest.current) return;

    const nextConversation = [...conversation, { role: 'user', content: query }];
    setConversation(nextConversation);
    setInput('');
    setIsLoading(true);

    const controller = new AbortController();
    activeRequest.current = controller;
    const timeout = setTimeout(() => controller.abort(), 75_000);
    const noteTimer = hasSentRequest.current ? null : setTimeout(() => setShowWakeupNote(true), 8000);
    hasSentRequest.current = true;

    try {
      const response = await fetch(chatEndpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'assistant', content: t.chat.greeting }, ...nextConversation].slice(-8),
        }),
      });
      const data = await response.json().catch(() => ({}));
      controller.signal.throwIfAborted();

      if (!response.ok) {
        throw new Error(data?.error || 'Чат временно недоступен. Попробуйте позже.');
      }

      setConversation((current) => [
        ...current,
        { role: 'assistant', content: data?.reply || 'Не удалось получить ответ. Попробуйте ещё раз.' },
      ]);
    } catch (error) {
      setConversation((current) => [
        ...current,
        {
          role: 'assistant',
          content:
            controller.signal.aborted || error instanceof TypeError
              ? 'Не удалось связаться с чат-сервисом. Попробуйте позже.'
              : error.message || 'Не удалось получить ответ. Попробуйте позже.',
          isSystemNotice: true,
        },
      ]);
    } finally {
      clearTimeout(timeout);
      clearTimeout(noteTimer);
      activeRequest.current = null;
      setShowWakeupNote(false);
      setIsLoading(false);
    }
  };

  const handleReset = () => setConversation([]);

  return (
    <>
      <div className="fixed bottom-5 right-5 z-50">
        <motion.button
          onClick={() => setIsOpen((open) => !open)}
          whileHover={prefersReducedMotion ? undefined : { scale: 1.04 }}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
          className="qt-chat-launcher relative px-4 py-3.5 rounded-full flex items-center justify-center transition-colors duration-200"
          aria-label={isOpen ? t.chat.closeAria : t.chat.openAria}
          aria-expanded={isOpen}
        >
          {!isOpen && (
            <span className="qt-chat-online-dot absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full" />
          )}
          {isOpen ? (
            <X size={21} />
          ) : (
            <div className="flex items-center gap-2.5">
              <img src="/logo-64.png" alt="" width="20" height="20" className="w-5 h-5 object-contain" />
              <span className="hidden sm:inline-block text-xs font-bold tracking-wide">
                {t.chat.launcher}
              </span>
            </div>
          )}
        </motion.button>
      </div>

      <AnimatePresence>
        {isOpen && (
          <motion.section
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.96 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="qt-chat-window fixed bottom-20 right-4 sm:right-6 z-50 w-[calc(100vw-2rem)] sm:w-[410px] max-h-[590px] h-[76vh] rounded-2xl flex flex-col overflow-hidden"
            aria-label="QUATATHON AI Chat"
          >
            <div className="qt-chat-head p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="qt-chat-logo w-9 h-9 rounded-xl flex items-center justify-center">
                  <img src="/logo-64.png" alt="" width="20" height="20" className="w-5 h-5 object-contain" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-extrabold tracking-tight text-[var(--ink)]">
                      QUATATHON AI
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-[var(--gold)]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--gold)]" />
                      Online
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--muted)] m-0">{t.chat.subtitle}</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className="qt-chat-icon-btn p-1.5 rounded-lg transition-colors duration-200"
                  title={t.chat.reset}
                  aria-label={t.chat.reset}
                >
                  <RotateCcw size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="qt-chat-icon-btn p-1.5 rounded-lg transition-colors duration-200"
                  aria-label={t.chat.close}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="qt-chat-messages flex-1 p-4 overflow-y-auto space-y-3.5 text-xs sm:text-sm" aria-live="polite">
              {messages.map((message, index) => {
                const isUser = message.role === 'user';
                return (
                  <div
                    key={`${index}-${message.role}`}
                    className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                  >
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                        isUser ? 'qt-chat-avatar-user' : 'qt-chat-avatar-bot'
                      }`}
                    >
                      {isUser ? <User size={13} /> : <Bot size={14} />}
                    </div>
                    <div
                      className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl leading-relaxed whitespace-pre-wrap break-words ${
                        isUser
                          ? 'qt-chat-bubble-user rounded-tr-sm'
                          : message.isSystemNotice
                          ? 'qt-chat-bubble-notice rounded-tl-sm'
                          : 'qt-chat-bubble-bot rounded-tl-sm'
                      }`}
                    >
                      {message.content}
                    </div>
                  </div>
                );
              })}

              {isLoading && (
                <div className="flex items-center gap-2.5" aria-label="Loading">
                  <div className="qt-chat-avatar-bot w-7 h-7 rounded-full flex items-center justify-center shrink-0">
                    <Bot size={14} />
                  </div>
                  <div className="qt-chat-bubble-bot px-3.5 py-2.5 rounded-2xl flex items-center gap-1.5">
                    {[0, 150, 300].map((delay) => (
                      <span
                        key={delay}
                        className={`w-1.5 h-1.5 rounded-full bg-[var(--accent-bright)] ${
                          prefersReducedMotion ? '' : 'animate-bounce'
                        }`}
                        style={{ animationDelay: `${delay}ms` }}
                      />
                    ))}
                  </div>
                  {showWakeupNote && <span className="text-xs text-[var(--muted)]">{wakeupNote[language]}</span>}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {messages.length <= 2 && (
              <div className="qt-chat-suggestions px-3.5 py-2 flex items-center gap-1.5 overflow-x-auto">
                {t.chat.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => handleSend(suggestion)}
                    disabled={isLoading}
                    className="qt-chat-chip shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold disabled:opacity-40 transition-colors duration-200"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                handleSend();
              }}
              className="qt-chat-form p-3 flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={t.chat.placeholder}
                disabled={isLoading}
                maxLength={2000}
                className="qt-chat-input flex-1 px-3.5 py-2 rounded-xl text-xs sm:text-sm transition-colors duration-200"
                aria-label={t.chat.placeholder}
              />
              <button
                type="submit"
                disabled={!input.trim() || isLoading}
                className="qt-chat-send p-2.5 rounded-xl disabled:opacity-40 transition-colors duration-200 shrink-0"
                aria-label={t.chat.sendAria}
              >
                <Send size={15} />
              </button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
