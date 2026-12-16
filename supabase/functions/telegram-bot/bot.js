import { keyboard, language, messages, teamText } from './messages.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const response = (status, data = {}) => Response.json(data, { status, headers: cors });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const webhookRetryLimitSeconds = 3;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function normalizePhone(value) {
  const digits = String(value).replace(/[()\s+-]/g, '');
  return /^[78]\d{10}$/.test(digits) ? '+7' + digits.slice(1) : null;
}

// Short enough to type on a phone: 10 characters without look-alike letters and digits,
// always with an upper-case letter, a lower-case letter and a digit (~57 bits of entropy).
const PASSWORD_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function password() {
  for (;;) {
    const random = crypto.getRandomValues(new Uint8Array(10));
    const value = Array.from(random, byte => PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]).join('');
    if (/[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value)) return value;
  }
}

const escapeHtml = value => String(value).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);

function content(message) {
  const media = ['photo','video','voice','audio','document','animation','sticker','video_note']
    .find(key => message[key]);
  return media ? '[' + media + '] ' + (message.caption || '') : message.text;
}

export function createBot({ url, serviceKey, anonKey, token, secret, group, fetch: request = fetch, sleep = pause }) {
  if (!secret || !token || !serviceKey || !anonKey || !Number.isSafeInteger(group) || group >= 0) {
    throw new Error('Invalid bot configuration');
  }

  async function db(path, body, method = 'POST', prefer = 'return=minimal') {
    const res = await request(url + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json', Prefer: prefer },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('Database request failed');
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  const rpc = (name, args) => db('/rest/v1/rpc/' + name, args);
  const insert = async (table, body) => (await db('/rest/v1/' + table, body, 'POST', 'return=representation'))[0];
  const patch = (table, id, body) => db('/rest/v1/' + table + '?id=eq.' + id, body, 'PATCH');

  async function telegram(method, payload, maxWaitSeconds) {
    for (let attempt = 0; ; attempt++) {
      const res = await request('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) return data.result;
      const code = Number.isSafeInteger(data?.error_code) ? data.error_code : res.status;
      const delay = data?.parameters?.retry_after;
      const validDelay = Number.isSafeInteger(delay) && delay > 0;
      if (code === 429 && attempt === 0 && validDelay && delay <= maxWaitSeconds) {
        await sleep(delay * 1000);
        continue;
      }
      throw Object.assign(new Error('Delivery failed'), { code, delay: validDelay ? delay : 1 });
    }
  }
  // Webhook deliveries are best effort. Broadcasts track failures separately in their queue.
  async function deliver(method, payload) {
    try {
      return await telegram(method, payload, webhookRetryLimitSeconds);
    } catch (err) {
      // Never log raw errors, URLs, Telegram payloads or credentials.
      const code = Number.isInteger(err?.code) && err.code >= 400 && err.code < 600 ? err.code : 'network';
      console.warn('Telegram delivery failed', method, code);
      const id = payload.chat_id;
      if ((code === 400 || code === 403) && Number.isSafeInteger(id) && id > 0) {
        try {
          await db('/rest/v1/telegram_links?telegram_id=eq.' + id, { blocked: true }, 'PATCH');
        } catch {
          console.error('Telegram webhook failed to mark recipient as blocked');
        }
      }
      return null;
    }
  }
  const messagePayload = (chat_id, text, options) => ({
    chat_id, text, link_preview_options: { is_disabled: true }, ...options,
  });
  const send = (id, text, options) => deliver('sendMessage', messagePayload(id, text, options));
  const copy = (chat_id, msg) => deliver('copyMessage', {
    chat_id, from_chat_id: msg.chat.id, message_id: msg.message_id,
  });

  async function broadcast(req) {
    const authorization = req.headers.get('authorization');
    if (!/^Bearer [^\s]+$/i.test(authorization || '')) return response(401);
    // PostgREST validates the caller JWT. Never substitute a service token on this path.
    const auth = await request(url + '/rest/v1/rpc/is_admin', {
      method: 'POST', headers: { apikey: anonKey, authorization, 'Content-Type': 'application/json' },
      body: '{}', redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!auth.ok || await auth.json() !== true) return response(403);
    const { id } = await req.json();
    if (typeof id !== 'string' || !uuid.test(id)) return response(400);
    const started = Date.now();
    for (let i = 0; i < 20 && Date.now() - started < 25000; i++) {
      const job = await rpc('telegram_claim', { p_id: id });
      if (!job) return response(404);
      if (job.busy) return response(200, { more: true, wait: 2 });
      if (!job.recipient) return response(200, { more: false });
      let status = 'sent';
      let delay = 0;
      try {
        await telegram('sendMessage', messagePayload(job.recipient, job.text), 15);
      } catch (err) {
        status = err.code === 403 ? 'blocked' : 'failed';
        if (err.code === 429) {
          status = 'pending';
          delay = err.delay;
        }
      }
      await sleep(45);
      await rpc('telegram_finish', { p_id: id, p_recipient: job.recipient, p_status: status, p_delay: delay });
      if (delay) return response(200, { more: true, wait: delay });
    }
    return response(200, { more: true });
  }

  async function answer(msg) {
    const mid = msg.reply_to_message?.message_id;
    if (!Number.isSafeInteger(mid) || !content(msg) || msg.sender_chat) return;
    const [question] = await db('/rest/v1/telegram_questions?group_id=eq.' + group +
      '&or=(group_message_id.eq.' + mid + ',copy_id.eq.' + mid + ')&select=id,telegram_id,lang', undefined, 'GET');
    if (!question) return;
    const reply = await insert('telegram_replies', {
      question_id: question.id, group_message_id: msg.message_id, body: content(msg),
    });
    const prefix = messages[question.lang].reply;
    const delivered = msg.text && msg.text.length + prefix.length < 4095
      ? await send(question.telegram_id, prefix + '\n' + msg.text)
      : await copy(question.telegram_id, msg);
    if (delivered) {
      await patch('telegram_replies', reply.id, { delivered: true });
    } else {
      await send(group, messages[language(msg.from.language_code)].error, { reply_parameters: { message_id: msg.message_id } });
    }
  }

  async function forwardQuestion(msg, account, lang, body) {
    const { from } = msg;
    const id = from.id;
    const t = messages[lang];
    const sender = account?.method === 'code' || account?.method === 'phone'
      ? [account.name, account.team, account.captain ? t.captain : t.member].filter(Boolean).join(' · ')
      : account?.member ? [account.member.name, account.member.team, t.formMember].join(' · ')
        : [from.first_name, t.guest].join(' · ');
    const question = await insert('telegram_questions', {
      telegram_id: id, sender, lang, body: body || content(msg), group_id: group,
    });
    const combined = sender + '\n\n' + body;
    const needsCopy = !body || combined.length > 4096;
    const header = await send(group, needsCopy ? sender : combined);
    if (!header) return false;
    await patch('telegram_questions', question.id, { group_message_id: header.message_id });
    if (needsCopy) {
      const copied = await copy(group, msg);
      if (!copied) return false;
      await patch('telegram_questions', question.id, { copy_id: copied.message_id });
    }
    return true;
  }

  async function verifyEmail(msg, challenge, t) {
    const id = msg.from.id;
    // An undeletable message does not mean the user blocked the bot.
    const [user] = await Promise.all([
      rpc('telegram_verify_email', { p_id: id, p_challenge: challenge, p_email: msg.text.trim() }),
      telegram('deleteMessage', { chat_id: id, message_id: msg.message_id }, 0).catch(() => null),
    ]);
    if (user?.status === 'mismatch') return send(id, t.mismatch);
    if (user?.status === 'expired') return send(id, t.expired);
    return issue(id, user, t);
  }

  // Shared ending of both password paths: the chat email check and the link from the website.
  async function issue(id, user, t) {
    if (user?.status === 'locked') {
      if (user.notify) await send(group, user.notify + ' · ' + t.lockAlert);
      return send(id, t.locked);
    }
    if (user?.status === 'limited') return send(id, t.limited);
    if (user?.status !== 'verified') return send(id, t.denied);
    const next = password();
    await db('/auth/v1/admin/users/' + user.id, { password: next }, 'PUT');
    // Monospace values can be copied with one tap in Telegram, so nobody has to retype them.
    return send(id, [t.email + ': <code>' + escapeHtml(user.email) + '</code>',
      t.temporary + ': <code>' + escapeHtml(next) + '</code>', '', escapeHtml(t.warn)].join('\n'),
      { parse_mode: 'HTML' });
  }

  async function reset(id, result, t, verified) {
    const menu = (body, linked) => send(id, body, { reply_markup: keyboard(t, linked) });
    if (result?.status === 'unlinked') return menu(t.resetPhone, false);
    if (result?.status === 'other') return menu(t.resetOther, verified);
    if (result?.status === 'expired') return menu(t.resetExpired, verified);
    return issue(id, result, t);
  }

  async function privateMessage(msg) {
    const { from, contact } = msg;
    const id = from.id;
    const lang = language(from.language_code);
    const t = messages[lang];
    const text = msg.text?.trim() || '';
    const command = name => text === '/' + name || Object.values(messages).some(m => m[name] === text);
    const menu = (body, linked) => send(id, body, { reply_markup: keyboard(t, linked) });
    // Records every chat for announcements; returns the linked account or the form member.
    const account = await rpc('telegram_seen', { p_id: id, p_username: from.username || null });
    const verified = account?.method === 'code' || account?.method === 'phone';
    const restricted = account?.method === 'username';
    const welcome = () => menu(verified ? t.linked : restricted ? t.restricted : account?.member ? t.memberWelcome : t.start, verified);
    const unverified = () => menu(restricted ? t.restricted : account?.member ? t.memberOnly : t.denied, false);
    if (account?.organizer) return send(id, t.organizer, { reply_markup: { remove_keyboard: true } });
    const start = /^\/start(?:@\w+)?(?:\s|$)/i.test(text);
    if (account?.challenge) {
      if (!contact && !start && !['password','team','ask','contact'].some(command)) {
        return msg.text ? verifyEmail(msg, account.challenge, t) : send(id, t.emailPrompt);
      }
      // A concurrent restart may already have replaced this challenge.
      await db('/rest/v1/telegram_auth_challenges?telegram_id=eq.' + id +
        '&challenge_id=eq.' + account.challenge, undefined, 'DELETE');
    }
    if (contact || start) {
      if (contact && contact.user_id !== id) return menu(t.denied, verified);
      const code = text.split(/\s+/)[1];
      // A one-time link from the website's "Forgot password?" form.
      if (start && /^r[0-9a-f]{32}$/.test(code || '')) {
        return reset(id, await rpc('telegram_reset_redeem', { p_id: id, p_code: code.slice(1) }), t, verified);
      }
      if (account?.method && !code && (!contact || verified)) return welcome();
      const method = contact ? 'phone' : code ? 'code' : 'username';
      const value = contact ? normalizePhone(contact.phone_number) : code || from.username;
      if (!value) return method === 'username' ? welcome() : menu(t.denied, verified);
      const linked = await rpc('telegram_connect', { p_id: id, p_method: method, p_value: value });
      if (linked === 'organizer') return send(id, t.organizer);
      if (linked === 'ambiguous' && method !== 'code') {
        const forwarded = await forwardQuestion(msg, account, lang, method === 'phone' ? t.phoneConflict : t.usernameConflict);
        return menu(forwarded ? t.ambiguous : t.error, verified);
      }
      if (linked !== 'linked') return method === 'username' ? welcome() : menu(t.denied, verified);
      if (method === 'username') return menu(t.restricted, false);
      // Finish a website reset link that was opened before the phone number was shared.
      const pending = await rpc('telegram_reset_redeem', { p_id: id, p_code: null });
      return pending ? reset(id, pending, t, true) : menu(t.linked, true);
    }
    if (command('password')) {
      if (!verified) return unverified();
      const result = await rpc('telegram_password', { p_id: id });
      if (result?.status === 'locked') return send(id, t.locked);
      return result?.status === 'challenge' ? send(id, t.emailPrompt) : menu(t.denied, false);
    }
    if (command('team')) {
      if (!verified) return unverified();
      return send(id, teamText(t, account));
    }
    if (command('ask')) return send(id, t.prompt);
    if (command('contact') || text.startsWith('/') || !content(msg)) return welcome();
    // A late or concurrent email reply must not become a support ticket.
    if (/^[^\s@]+@[^\s@]+$/.test(text)) return send(id, t.expired);
    // A phone number typed as text proves nothing; point to the contact button instead of opening a ticket.
    const digits = text.replace(/\D/g, '').length;
    if (!verified && /^[+\d\s()-]+$/.test(text) && digits >= 10 && digits <= 12) return menu(t.phoneText, false);

    const forwarded = await forwardQuestion(msg, account, lang, text);
    return send(id, forwarded ? t.sent : t.error);
  }

  return async function handle(req) {
    if (req.method === 'OPTIONS') return response(200);
    if (req.method !== 'POST') return response(405);
    if (new URL(req.url).pathname.endsWith('/broadcast')) {
      try {
        return await broadcast(req);
      } catch {
        return response(500);
      }
    }
    if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return response(403);
    const update = await req.json().catch(() => null);
    if (!update || typeof update !== 'object' || Array.isArray(update)) return response(400);
    const { update_id, message: msg } = update;
    if (!Number.isSafeInteger(update_id) || !msg?.from || msg.from.is_bot || msg.via_bot || msg.forward_origin) return response(200);
    const direct = msg.chat?.type === 'private' && msg.chat.id === msg.from.id && Number.isSafeInteger(msg.from.id) && msg.from.id > 0;
    const organizers = msg.chat?.id === group && ['group','supergroup'].includes(msg.chat.type);
    if (!direct && !organizers) return response(200);
    let stage = 'telegram_updates';
    try {
      const seen = await db('/rest/v1/telegram_updates', { update_id }, 'POST', 'resolution=ignore-duplicates,return=representation');
      if (!seen.length) return response(200);
      stage = organizers ? 'organizer reply' : 'private message';
      if (organizers) await answer(msg);
      else await privateMessage(msg);
    } catch {
      console.error('Telegram webhook update processing failed', stage);
    }
    return response(200);
  };
}
