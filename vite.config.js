import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createChatApiMiddleware } from './server/chatApi.js';

function chatApiPlugin(apiKeyFromEnv) {
  const middleware = createChatApiMiddleware(
    () => process.env.GROQ_API_KEY || apiKeyFromEnv,
  );

  return {
    name: 'quathack-chat-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiKeyFromEnv = env.GROQ_API_KEY || '';

  return {
    plugins: [chatApiPlugin(apiKeyFromEnv), react(), tailwindcss()],
    optimizeDeps: {
      entries: ['index.html'],
    },
  };
});
