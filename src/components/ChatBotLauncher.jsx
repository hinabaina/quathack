import { Suspense, lazy, useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { warmChatApi } from '../lib/chatApi';

const LazyChatBot = lazy(() => import('./ChatBot'));

export default function ChatBotLauncher() {
  const { t } = useLanguage();
  const [activated, setActivated] = useState(false);

  useEffect(warmChatApi, []);

  if (activated) {
    return (
      <Suspense fallback={null}>
        <LazyChatBot defaultOpen />
      </Suspense>
    );
  }

  return (
    <div className="fixed bottom-5 right-5 z-50">
      <button
        type="button"
        onClick={() => setActivated(true)}
        className="qt-chat-launcher relative px-4 py-3.5 rounded-full flex items-center justify-center transition-colors duration-200"
        aria-label={t.chat.openAria}
        aria-expanded="false"
      >
        <span className="qt-chat-online-dot absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full" />
        <div className="flex items-center gap-2.5">
          <img src="/logo-64.png" alt="" width="20" height="20" className="w-5 h-5 object-contain" />
          <span className="hidden sm:inline-block text-xs font-bold tracking-wide">
            {t.chat.launcher}
          </span>
        </div>
      </button>
    </div>
  );
}
