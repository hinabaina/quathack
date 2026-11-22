export const CHAT_API_BASE = (import.meta.env.VITE_CHAT_API_URL || '').replace(/\/+$/, '');
export const chatEndpoint = CHAT_API_BASE + '/api/chat';

let warmupScheduled = false;

export function warmChatApi() {
  if (!CHAT_API_BASE || warmupScheduled) return;
  warmupScheduled = true;

  const warm = () => {
    fetch(CHAT_API_BASE + '/healthz', { mode: 'cors', cache: 'no-store' }).catch(() => {});
  };
  if (window.requestIdleCallback) {
    window.requestIdleCallback(warm, { timeout: 3000 });
  } else {
    window.setTimeout(warm, 1000);
  }
}
