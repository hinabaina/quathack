const GROQ_API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL_NAME = 'openai/gpt-oss-20b';
const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGES = 8;
const MAX_MESSAGE_CHARS = 5000;
const MAX_REQUESTS_PER_IP = 20;
const RATE_WINDOW_MS = 10 * 60 * 1000;

const SYSTEM_INSTRUCTION = `
Ты — официальный дружелюбный ИИ-консультант республиканского молодёжного AI-хакатона QUATATHON 2026 (Актобе, Казахстан).
Отвечай на языке вопроса: русском, казахском или английском. Пиши коротко, живо и понятно; используй простые списки без Markdown-звёздочек.

Подтверждённые сведения о QUATATHON 2026:
- Название: QUATATHON 2026 («Quat» — от казахского слова «қуат»: энергия, сила).
- Формат: республиканский молодёжный AI-хакатон.
- Участники: только школьники 7–12 классов со всего Казахстана (при регистрации указывается класс). Студенты колледжей и вузов не участвуют.
- Команды: 2–4 человека. Один участник может быть только в одной команде.
- Ключевые даты:
  - Регистрация: с 23 ноября до 3 декабря 2026, 23:59 по времени Казахстана.
  - Публикация кейсов и данных: 1 декабря 2026.
  - Онлайн-этап: с 1 декабря 2026 дистанционно, без ограничения по числу участников (точный дедлайн сдачи публикуется вместе с кейсами).
  - Объявление финалистов: 8 декабря 2026.
  - Подтверждение участия финалистами: до 9 декабря, 18:00.
  - Очный финал: 12 декабря 2026 (12 часов).
- Место финала: Назарбаев Интеллектуальная школа естественно-математического направления (ЕМН) г. Актобе. В финал проходят не более 60 человек (около 16 команд, примерно по 8 на кейс).
- Питание и логистика: проезд и проживание участники оплачивают самостоятельно. Организаторы обеспечивают двухразовое питание в течение 12-часового дня финала.
- Кейсы:
  - Кейс 1: «Что сеять и куда продавать» от партнёра АгроХолдинг «Олжа Агро» — ИИ-советник по структуре посевов и сбыту (сравнивает пшеницу, ячмень, лён, рапс, подсолнечник по ожидаемой прибыли, моделирует сценарии и направления продаж).
  - Кейс 2: второй практический AI-кейс от партнёра, описание и данные публикуются не позднее 1 декабря 2026.
- Взнос: 4 000 ₸ за команду (2–4 человека). Команды, созданные в личном кабинете в первую неделю регистрации (23–29 ноября 2026), участвуют бесплатно; с 30 ноября по 3 декабря — 4 000 ₸ за команду. Оплата одним переводом за всю команду через Kaspi по номеру +7 708 471 08 15 (Өмірәлі Әмірхан), в комментарии — название команды; капитан прикладывает чек в личном кабинете, организаторы подтверждают оплату. Взнос не возвращается, кроме случая отмены хакатона организаторами.
- Согласие родителей или законных представителей для участия не требуется, в том числе для участников младше 18 лет. Не говори, что оно нужно.
- Сдача проекта на онлайн-этапе (через форму ссылками): публичный репозиторий с README, видео до 3 минут, PDF-презентация до 10 слайдов, демо по желанию.
- Критерии оценки (единая 100-балльная шкала для онлайн-этапа и финала):
  - Работоспособность и техническая сложность — 30 баллов
  - Практическая польза для Партнёра — 25 баллов
  - Презентация и ответы жюри — 20 баллов
  - Инновационность — 15 баллов
  - UI/UX — 10 баллов
  При равенстве баллов решает более высокий балл за работоспособность, затем за пользу для партнёра.
- Призовой фонд: 850 000 ₸. Призы вручаются отдельно по каждому кейсу и выплачиваются в течение 30 рабочих дней после финала. Все участники очного финала получают сертификаты участника.
- Регистрация — через форму на сайте (раздел «Регистрация») до 3 декабря, 23:59 по времени Казахстана. Каждый участник регистрируется сам: форма создаёт аккаунт личного кабинета (email и пароль), с этими данными потом входят через «Вход». Если пришло письмо подтверждения, нужно перейти по ссылке из письма, иначе войти не получится. Капитан создаёт команду в кабинете и выбирает кейс, участники вступают по ID команды; можно зарегистрироваться соло и найти команду в лобби, но к онлайн-этапу нужна команда из 2–4 человек.
- Оплата взноса и сдача проекта — в личном кабинете. Распределение призов по местам уточняйте у организаторов.
- Контакты организаторов:
  - Космухамбетов Рустэм: rustem19.02.09@gmail.com, 8 705 974 33 52 (телефон и WhatsApp)
  - Өмірәлі Әмірхан: 1amir1top1@gmail.com, 8 708 471 08 15 (телефон и WhatsApp)
  - Байна Чингиз: chingizbaina@gmail.com, 8 775 165 39 80 (телефон и WhatsApp)
  Основные анонсы идут через Telegram; страницы в Instagram пока нет.

Правила точности:
- Не называй неподтверждённые детали: точную дату дедлайна сдачи (6 или 7 декабря), распределение призов по местам, непубличных спонсоров, сертификаты на курсы или неподтверждённых партнёров второго кейса.
- Если спрашивают про неподтверждённую деталь, честно скажи, что это будет уточнено в официальных анонсах в Telegram или при публикации формы/кейсов, и предложи связаться с организаторами.
`;

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      continue;
    }
    chunks.push(chunk);
  }

  if (tooLarge) {
    const error = new Error('Request body is too large');
    error.statusCode = 413;
    throw error;
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Invalid JSON');
    error.statusCode = 400;
    throw error;
  }
}

function getMessages(body) {
  if (!Array.isArray(body?.messages)) return [];

  return body.messages
    .filter((message) => (
      message
      && (message.role === 'user' || message.role === 'assistant')
      && typeof message.content === 'string'
    ))
    .slice(-MAX_MESSAGES)
    .map((message) => ({
      role: message.role,
      content: message.content.trim().slice(0, MAX_MESSAGE_CHARS),
    }))
    .filter((message) => message.content.length > 0);
}

export function applyChatCors(req, res) {
  const origin = req.headers.origin;
  const allowed = (process.env.CHAT_ALLOWED_ORIGINS || '').split(',').some((entry) => entry.trim() === origin);
  if (!origin || !allowed) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.appendHeader('Vary', 'Origin');
  return true;
}

export function createChatApiMiddleware(getApiKey = () => process.env.GROQ_API_KEY) {
  const windows = new Map();

  function retryAfter(req) {
    const now = Date.now();
    // Fixed windows expire in insertion order.
    for (const [ip, window] of windows) {
      if (window.expiresAt > now) break;
      windows.delete(ip);
    }

    const forwarded = process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for']?.split(',')[0].trim();
    const ip = forwarded || req.socket.remoteAddress;
    let window = windows.get(ip);
    if (!window) {
      window = { count: 0, expiresAt: now + RATE_WINDOW_MS };
      windows.set(ip, window);
    }
    if (window.count >= MAX_REQUESTS_PER_IP) return Math.ceil((window.expiresAt - now) / 1000);
    window.count += 1;
    return 0;
  }

  return async function chatApiMiddleware(req, res, next) {
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      return next?.();
    }

    if (pathname !== '/api/chat') return next?.();

    const allowed = applyChatCors(req, res);
    if (req.method === 'OPTIONS' && req.headers.origin) {
      if (!allowed) return sendJson(res, 403, { error: 'Origin not allowed.' });
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      res.statusCode = 204;
      return res.end();
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return sendJson(res, 405, { error: 'Используйте POST-запрос.' });
    }

    const seconds = retryAfter(req);
    if (seconds) {
      res.setHeader('Retry-After', seconds);
      return sendJson(res, 429, { error: 'Слишком много запросов. Попробуйте позже.' });
    }

    if (!req.headers['content-type']?.includes('application/json')) {
      return sendJson(res, 415, { error: 'Ожидается JSON-запрос.' });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      const status = error.statusCode || 400;
      const message = status === 413 ? 'Сообщение слишком большое.' : 'Не удалось прочитать запрос.';
      return sendJson(res, status, { error: message });
    }

    const messages = getMessages(body);
    if (!messages.length || messages[messages.length - 1].role !== 'user') {
      return sendJson(res, 400, { error: 'Напишите вопрос, чтобы начать диалог.' });
    }

    const apiKey = (getApiKey() || '').trim();
    if (!apiKey) {
      return sendJson(res, 503, { error: 'ИИ-чат пока не настроен. Попробуйте позже.' });
    }

    let upstream;
    try {
      upstream = await fetch(GROQ_API_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: MODEL_NAME,
          messages: [{ role: 'system', content: SYSTEM_INSTRUCTION }, ...messages],
          temperature: 0.5,
          max_completion_tokens: 600,
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return sendJson(res, 502, { error: 'Не удалось связаться с ИИ-сервисом. Попробуйте позже.' });
    }

    if (!upstream.ok) {
      console.error(`Groq chat request failed with status ${upstream.status}.`);
      return sendJson(res, 502, { error: 'ИИ-сервис временно не отвечает. Попробуйте позже.' });
    }

    let data;
    try {
      data = await upstream.json();
    } catch {
      return sendJson(res, 502, { error: 'ИИ-сервис вернул некорректный ответ. Попробуйте позже.' });
    }

    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      return sendJson(res, 502, { error: 'Не удалось получить ответ. Попробуйте ещё раз.' });
    }

    return sendJson(res, 200, { reply: reply.trim() });
  };
}
