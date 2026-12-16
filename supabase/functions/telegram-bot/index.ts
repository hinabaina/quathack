import { createBot } from './bot.js';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error('Missing ' + name);
  return value;
}

Deno.serve(createBot({
  url: required('SUPABASE_URL'),
  serviceKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  anonKey: required('SUPABASE_ANON_KEY'),
  token: required('TELEGRAM_BOT_TOKEN'),
  secret: required('TELEGRAM_WEBHOOK_SECRET'),
  group: Number(required('ORGANIZERS_CHAT_ID')),
}));
