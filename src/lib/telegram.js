import { supabase } from './supabase';

const username = import.meta.env.VITE_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '') || 'quatathon_bot';
export const botUrl = /^[a-z][a-z0-9_]{4,31}$/i.test(username) ? 'https://t.me/' + username : '';

export const telegramStatus = () => supabase.rpc('my_telegram_link');
export const telegramCode = () => supabase.rpc('create_telegram_link_code');
export const telegramOverview = () => supabase.rpc('admin_telegram_overview');
export const telegramReset = email => supabase.rpc('request_telegram_reset', { p_email: email });
export const createAnnouncement = (text, audience) =>
  supabase.rpc('admin_create_announcement', { p_text: text, p_audience: audience });

export async function broadcast(id) {
  for (;;) {
    const { data, error } = await supabase.functions.invoke('telegram-bot/broadcast', { body: { id } });
    if (error || typeof data?.more !== 'boolean') throw new Error('Broadcast failed');
    if (!data.more) return;
    if (data.wait) await new Promise(resolve => setTimeout(resolve, data.wait * 1000));
  }
}
