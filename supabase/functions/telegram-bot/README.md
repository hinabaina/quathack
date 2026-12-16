# Telegram-бот QUATATHON

Бот `@quatathon_bot` отвечает на русском, казахском и английском. Участник пишет боту в личный чат. Все, кто состоит в закрытой группе организаторов, могут читать обращения и отвечать участникам от имени организаторов. Проверьте состав группы до запуска.

## Развёртывание тимлидом

Нужны Node.js 22.13+, проект Supabase с предыдущими миграциями до `20261228_cabinet.sql` включительно, затем `20261229_telegram_auth.sql` и `20261230_telegram_everyone.sql` и доступ к хранилищу. Укажите идентификатор проекта из Dashboard, без домена.

**Перед запуском проверьте скрипт выкладки.** На этапе применения SQL он должен запускать `20261229_telegram_auth.sql`. Повторный запуск одной лишь `20261223_telegram_bot.sql` вернёт старые функции выдачи пароля и доступа к составу команды. Если скрипт ещё не обновлён, используйте ручной вариант ниже. После обновления скрипта выполните из корня проекта

```sh
export SUPA_REF='<идентификатор проекта Supabase>'
node .work/prod/deploy-telegram-bot.mjs
```

Скрипт читает через `~/.claude/vault/vault.sh get` поля `quathack-telegram-bot token`, `quathack-telegram-bot organizers_chat_id` и `supabase.com access_token`. Токену Supabase нужен доступ к SQL, функциям и секретам проекта. Скрипт проверяет имя бота и доступ к группе, применяет миграцию авторизации бота, создаёт 32 случайных байта и сохраняет их в hex через `vault.sh set quathack-telegram-bot webhook_secret`. Затем он [задаёт три секрета](https://supabase.com/docs/reference/api/v1-bulk-create-secrets) через Management API, [загружает три файла функции](https://supabase.com/docs/reference/api/v1-deploy-a-function) с `verify_jwt=false`, проверяет пустой запрос с секретом и без него, устанавливает и проверяет вебхук. Скрипт находится в локальном каталоге `.work`, который исключён из репозитория.

При каждом запуске секрет вебхука меняется. Между обновлением секрета и вызовом `setWebhook` возможны временные отказы. При прерывании исправьте причину и повторите запуск до успешной проверки. Миграция идемпотентна. Очередь Telegram не сбрасывается.

Сайт выкладывается отдельно после бота. Кабинет по умолчанию использует `quatathon_bot`. Его можно изменить при сборке через `VITE_TELEGRAM_BOT_USERNAME` (без URL). Для публичных ссылок сайта тимлид отдельно задаёт `CONFIG.TELEGRAM_BOT_URL` равным `https://t.me/quatathon_bot` и пересобирает PDF по инструкции в корневом README. Токены и секрет вебхука во фронтенд не передавайте.

## Как узнать ID группы

Добавьте бота в закрытую группу организаторов. До первой установки вебхука отправьте в этой группе `/start@quatathon_bot`. В локальном терминале с Node.js выполните

```sh
set +x
export TELEGRAM_BOT_TOKEN="$(~/.claude/vault/vault.sh get quathack-telegram-bot token)"
node --input-type=module <<'JS'
try {
  const url = 'https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN
  const data = await (await fetch(url + '/getUpdates', {redirect:'error'})).json()
  if (!data.ok) throw Error()
  for (const {message} of data.result) {
    if (['group','supergroup'].includes(message?.chat.type) && message.text === '/start@quatathon_bot')
      console.log(message.chat.title, message.chat.id)
  }
} catch { console.error('getUpdates failed'); process.exitCode = 1 }
JS
unset TELEGRAM_BOT_TOKEN
```

Сохраните отрицательный ID нужной группы в поле `organizers_chat_id` вместе со знаком минус. Для обычной группы не добавляйте префикс `-100`. При преобразовании в супергруппу ID меняется. С активным вебхуком `getUpdates` недоступен. Не отключайте работающий вебхук для этой проверки.

## Ручной вариант

Вместо скрипта можно использовать [SQL через Management API](https://supabase.com/docs/reference/api/v1-run-a-query), [Supabase CLI](https://supabase.com/docs/reference/cli/supabase-functions-deploy) и [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook). Нужны `SUPA_REF`, установленный Supabase CLI, Node.js и доступ к тому же хранилищу. Запускайте блоки по порядку в одной отдельной сессии Bash из корня проекта. Не включайте трассировку команд.

```bash
set -eu
set +x
: "${SUPA_REF:?Set SUPA_REF first}"
vault="$HOME/.claude/vault/vault.sh"
export SUPABASE_ACCESS_TOKEN="$("$vault" get supabase.com access_token)"
export TELEGRAM_BOT_TOKEN="$("$vault" get quathack-telegram-bot token)"
export ORGANIZERS_CHAT_ID="$("$vault" get quathack-telegram-bot organizers_chat_id)"
export TELEGRAM_WEBHOOK_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
"$vault" set quathack-telegram-bot webhook_secret "$TELEGRAM_WEBHOOK_SECRET" >/dev/null

node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const { SUPA_REF, SUPABASE_ACCESS_TOKEN } = process.env
if (!/^[a-z0-9]{20}$/.test(SUPA_REF)) throw Error('Invalid project ref')
const query = readFileSync('supabase/migrations/20261229_telegram_auth.sql', 'utf8')
const res = await fetch('https://api.supabase.com/v1/projects/' + SUPA_REF + '/database/query', {
  method: 'POST', redirect: 'error', body: JSON.stringify({query}),
  headers: {Authorization:'Bearer ' + SUPABASE_ACCESS_TOKEN, 'Content-Type':'application/json'}
})
if (!res.ok) throw Error('SQL HTTP ' + res.status)
JS

umask 077
secrets="$(mktemp)"
trap 'rm -f "$secrets"' EXIT
printf '%s\n' "TELEGRAM_BOT_TOKEN=$TELEGRAM_BOT_TOKEN" \
  "TELEGRAM_WEBHOOK_SECRET=$TELEGRAM_WEBHOOK_SECRET" \
  "ORGANIZERS_CHAT_ID=$ORGANIZERS_CHAT_ID" > "$secrets"
target=(--project-ref "$SUPA_REF")
if supabase secrets set --help | grep -q -- '--remote'; then
  target=("--remote=$SUPA_REF")
fi
supabase secrets set "${target[@]}" --env-file "$secrets"
rm -f "$secrets"
trap - EXIT
supabase functions deploy telegram-bot "${target[@]}" --use-api --no-verify-jwt
```

Supabase сам предоставляет `SUPABASE_URL`, `SUPABASE_ANON_KEY` и `SUPABASE_SERVICE_ROLE_KEY`. Telegram не передаёт JWT. Вебхук проверяет заголовок `X-Telegram-Bot-Api-Secret-Token`. Для `POST /functions/v1/telegram-bot/broadcast` функция передаёт Bearer JWT вызывающего пользователя в PostgREST и требует `is_admin() = true` до чтения очереди. Секрет вебхука не даёт права рассылки.

```bash
node --input-type=module <<'JS'
const url = 'https://' + process.env.SUPA_REF + '.supabase.co/functions/v1/telegram-bot'
async function telegram(method, data) {
  const response = await fetch('https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN + '/' + method, {
    method:'POST', redirect:'error', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  })
  const body = await response.json()
  if (!body.ok) throw Error()
  return body.result
}
try {
  await telegram('setWebhook', {
    url, secret_token:process.env.TELEGRAM_WEBHOOK_SECRET, allowed_updates:['message']
  })
  const info = await telegram('getWebhookInfo', {})
  if (info.url !== url || JSON.stringify(info.allowed_updates) !== '["message"]') throw Error()
  console.log(info.url, info.allowed_updates, info.pending_update_count, info.last_error_date)
} catch { console.error('Webhook setup or check failed'); process.exitCode = 1 }
JS
unset SUPABASE_ACCESS_TOKEN TELEGRAM_BOT_TOKEN ORGANIZERS_CHAT_ID TELEGRAM_WEBHOOK_SECRET
```

Проверьте URL, тип обновления `message`, динамику очереди и время последней ошибки. Для проверки доставки с тестовым участником отправьте боту `/start`, задайте вопрос и ответьте на него реплаем в группе. Проверка вебхука сама по себе не проверяет доставку ответа.

## Сбои вебхука

Вебхук возвращает 403 при неверном секрете и 400 при некорректном JSON. Валидное обновление получает HTTP 200 даже при сбое БД или Telegram. Запись `update_id` в `telegram_updates` до обработки защищает от повторной доставки. При сбое БД возможна потеря обновления. Проверяйте журнал функции, поскольку по очереди Telegram такие сбои не видны.

При ответе Telegram 400 или 403 на отправку в личном чате бот помечает существующую привязку как `blocked`. Следующее личное обращение снимает отметку. При 429 вебхук повторяет отправку один раз, если `retry_after` составляет от 1 до 3 секунд. При более долгой паузе, отсутствии корректного интервала или сетевой ошибке бот записывает сбой в журнал без повторной отправки.

## Как пользоваться

- В кабинете нажмите «Подключить Telegram» и откройте личную ссылку. Нажмите «Старт». Ссылка одноразовая, действует 10 минут и даёт доступ к аккаунту. Хранится только её хеш. Новая ссылка отменяет предыдущую. «Переподключить Telegram» заменит прежнюю привязку при использовании кода. У одного аккаунта может быть только один Telegram и наоборот.
- Без входа на сайт нажмите «Поделиться номером». Бот принимает только собственный контакт Telegram, совпадающий с единственным профилем. При изменении номера в профиле привязка по телефону сбрасывается. Если в профиле нет телефона, по нику доступны общие объявления и обращения к организаторам. Состав и данные команды скрыты. Для повышения уровня доступа добавьте в тот же профиль свой номер и поделитесь им или используйте ссылку из кабинета. При нескольких совпадениях бот автоматически создаёт обращение без пересылки контакта.
- «Мой логин и пароль» доступен при привязке по коду или номеру. Отправьте email из анкеты или регистрации в течение 10 минут. Бот попробует удалить сообщение. Нажатие кнопки меню или /start отменяет проверку. Пять ошибок за скользящие 24 часа блокируют выдачу на 24 часа с последней ошибки. Группа организаторов получает одно уведомление с именем участника. При совпадении адреса можно получить до трёх паролей за скользящие 24 часа. Новый пароль действует до смены, автоматического срока истечения нет. Сразу смените его в профиле и удалите сообщение. Если Telegram не доставил сообщение после смены, воспользуйтесь восстановлением через сайт.
- Восстановление через сайт: «Вход» → «Забыли пароль?» → «Получить новый пароль в Telegram». Сайт вызывает `request_telegram_reset(email)` без входа и получает ссылку `t.me/quatathon_bot?start=r<32 hex>` на 15 минут. Ответ одинаков для любого email: для несуществующего адреса тоже создаётся ссылка без профиля. Хранится только хеш. Бот выдаёт пароль, только если этот Telegram уже привязан к аккаунту с этим email по номеру или коду. Без привязки бот просит поделиться номером и после успешной привязки сразу выдаёт пароль. Ссылка для другого или несуществующего email засчитывается как неверный email этого аккаунта, с той же блокировкой после пяти ошибок. Лимит три пароля в сутки общий для обоих способов. Не больше пяти действующих ссылок на один email.
- Участники команд из анкеты без аккаунта на сайте узнаются по нику Telegram из анкеты (`team_expected_members.telegram`, без учёта регистра и `@`). Им приходят объявления «Все, кто запустил бота», их вопросы приходят в группу с именем и командой. Пароля и данных команды они не получают.
- Аккаунты организаторов не получают данные команды или пароль через бота. Сверка email проверяет знание адреса. Доступ к почтовому ящику она не подтверждает. Telegram подтверждает владение номером, но в анкете могла быть ошибка. Перед запуском сверьте номера импортированных капитанов. При спорной привязке проверьте личность участника отдельно. Не просите и не пересылайте пароли, ссылки привязки и коды.
- «Вопрос организаторам» показывает подсказку. Вне проверки email обычное сообщение или вложение попадает в группу и без привязки. Отдельно отправленный адрес почты бот не пересылает. Используйте «Ответить» на шапке обращения или копии вложения в этой группе. Текст, подписи, идентификаторы сообщений и статусы сохраняются в БД. Сами файлы остаются в Telegram.
- В `/admin` → Telegram выберите капитанов, всех, кто запустил бота (привязанные аккаунты, участники из анкеты и все остальные личные чаты, кроме организаторов), или участников команд с обязательным взносом без подтверждённого платежа. Бот может писать только тем, кто сам нажал «Старт». Проверьте предпросмотр, подтвердите и оставьте вкладку открытой. В истории можно продолжить незавершённую рассылку. Для блокировок и ошибок есть счётчик. При 429 учитывается `retry_after`. При неизвестном исходе отправки повтор не делается во избежание дубликатов. История и обращения показывают последние 100 записей каждого вида.
