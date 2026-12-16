export const messages = {
  ru: {
    contact: 'Поделиться номером', password: 'Мой логин и пароль', team: 'Моя команда', ask: 'Вопрос организаторам',
    start: 'QUATATHON · Поделитесь своим номером или подключите Telegram из кабинета на сайте.',
    restricted: 'По нику доступны только общие объявления и связь с организаторами. Чтобы увидеть команду или получить пароль, поделитесь номером из профиля или подключите Telegram по ссылке из кабинета.',
    ambiguous: 'Автоматически подключить аккаунт не удалось. Обращение отправлено организаторам. Вы также можете использовать ссылку из кабинета.',
    phoneConflict: 'Несколько профилей с одним номером. Нужна помощь с привязкой Telegram.',
    usernameConflict: 'Несколько профилей с одним ником. Нужна помощь с привязкой Telegram.',
    linked: 'Telegram подключён. Чтобы заменить пароль, нажмите «Мой логин и пароль» и укажите email из анкеты.',
    organizer: 'Это аккаунт организатора. Бот открывает доступ только участникам. Вопросы участников приходят в группу организаторов.',
    emailPrompt: 'В течение 10 минут отправьте email, указанный при регистрации или в анкете. Если адрес совпадёт, бот заменит старый пароль новым. Для отмены нажмите /start.',
    mismatch: 'Не удалось подтвердить email. Проверьте адрес из анкеты и попробуйте ещё раз.',
    expired: 'Нет активного запроса. Нажмите «Мой логин и пароль», чтобы начать проверку.',
    locked: 'Слишком много попыток, напишите организаторам. Выдача пароля заблокирована на 24 часа.',
    lockAlert: 'Выдача пароля заблокирована на 24 часа после пяти неудачных попыток.',
    denied: 'Не удалось подключить аккаунт. Используйте новую ссылку из кабинета или напишите организаторам.',
    prompt: 'Отправьте вопрос следующим сообщением. Не указывайте пароль или коды.',
    sent: 'Вопрос передан организаторам.', reply: 'Ответ организаторов', guest: 'Без привязки',
    error: 'Не удалось выполнить запрос. Попробуйте позже или напишите организаторам.',
    limited: 'Можно получить не более трёх паролей за 24 часа.',
    email: 'Логин', temporary: 'Новый временный пароль',
    warn: 'Старый пароль больше не работает. Смените пароль в профиле и удалите это сообщение. Никому не сообщайте пароль.',
    none: 'Вы пока не в команде.', captain: 'Капитан', member: 'Участник', code: 'Код команды',
    roster: 'Состав', expected: 'Ожидаемые участники', notice: 'Уведомление организаторов',
    fee: 'Взнос', confirmed: 'подтверждён', free: 'не требуется', pending: 'на проверке', rejected: 'чек отклонён', unpaid: 'не оплачен',
  },
  kz: {
    contact: 'Нөмірімді бөлісу', password: 'Логинім мен құпиясөзім', team: 'Менің командам', ask: 'Ұйымдастырушыларға сұрақ',
    start: 'QUATATHON · Телефон нөміріңізді жіберіңіз немесе сайттағы жеке кабинетіңізден Telegram-ды қосыңыз.',
    restricted: 'Лақап атпен қосылсаңыз, тек жалпы хабарландыруларды оқып, ұйымдастырушыларға жаза аласыз. Командаңызды көру немесе құпиясөз алу үшін профильдегі нөміріңізді жіберіңіз немесе Telegram-ды жеке кабинеттегі сілтеме арқылы қосыңыз.',
    ambiguous: 'Аккаунт автоматты түрде қосылмады. Өтініш ұйымдастырушыларға жіберілді. Жеке кабинеттегі сілтемені де пайдалана аласыз.',
    phoneConflict: 'Бір нөмір бірнеше профильде көрсетілген. Telegram-ды қосуға көмек қажет.',
    usernameConflict: 'Бір лақап ат бірнеше профильде көрсетілген. Telegram-ды қосуға көмек қажет.',
    linked: 'Telegram қосылды. Құпиясөзді ауыстыру үшін «Логинім мен құпиясөзім» түймесін басып, сауалнамадағы электрондық пошта мекенжайын енгізіңіз.',
    organizer: 'Бұл — ұйымдастырушының аккаунты. Бот арқылы тек қатысушылар өз аккаунтына кіре алады. Қатысушылардың сұрақтары ұйымдастырушылар тобына келеді.',
    emailPrompt: 'Тіркелгенде немесе сауалнамада көрсеткен электрондық пошта мекенжайыңызды 10 минут ішінде жіберіңіз. Мекенжай сәйкес келсе, бот ескі құпиясөзді жаңасына ауыстырады. Бас тарту үшін /start пәрменін жіберіңіз.',
    mismatch: 'Электрондық пошта мекенжайын растау мүмкін болмады. Сауалнамадағы мекенжайды тексеріп, қайталап көріңіз.',
    expired: 'Белсенді сұрау жоқ. Тексеруді бастау үшін «Логинім мен құпиясөзім» түймесін басыңыз.',
    locked: 'Әрекет саны шектен асты. Құпиясөз беру 24 сағатқа бұғатталды. Ұйымдастырушыларға жазыңыз.',
    lockAlert: 'Бес сәтсіз әрекеттен кейін құпиясөз беру 24 сағатқа бұғатталды.',
    denied: 'Аккаунтты қосу мүмкін болмады. Жеке кабинеттен жаңа сілтеме алыңыз немесе ұйымдастырушыларға жазыңыз.',
    prompt: 'Сұрағыңызды келесі хабарламада жіберіңіз. Құпиясөз бен кодтарды жазбаңыз.',
    sent: 'Сұрағыңыз ұйымдастырушыларға жіберілді.', reply: 'Ұйымдастырушылардың жауабы', guest: 'Аккаунт қосылмаған',
    error: 'Сұрауды орындау мүмкін болмады. Кейінірек қайталаңыз немесе ұйымдастырушыларға жазыңыз.',
    limited: '24 сағат ішінде үш рет қана құпиясөз алуға болады.',
    email: 'Логин', temporary: 'Жаңа уақытша құпиясөз',
    warn: 'Ескі құпиясөз енді жарамсыз. Профильде құпиясөзді өзгертіп, осы хабарламаны жойыңыз. Құпиясөзді ешкімге айтпаңыз.',
    none: 'Сіз әлі командаға қосылмадыңыз.', captain: 'Капитан', member: 'Қатысушы', code: 'Команда коды',
    roster: 'Құрамы', expected: 'Қосылуы күтілетіндер', notice: 'Ұйымдастырушылардың хабарламасы',
    fee: 'Жарна', confirmed: 'расталды', free: 'қажет емес', pending: 'тексерілуде', rejected: 'түбіртек қабылданбады', unpaid: 'төленбеді',
  },
  en: {
    contact: 'Share my number', password: 'My login and password', team: 'My team', ask: 'Ask the organizers',
    start: 'QUATATHON · Share your phone number or connect Telegram from your account on the website.',
    restricted: 'With a username match you can receive general announcements and contact the organizers. To see your team or get a password, share the phone number in your profile or connect Telegram using the link in your account.',
    ambiguous: 'Automatic connection failed. We sent a request to the organizers. You can also connect using the link in your website account.',
    phoneConflict: 'Several profiles use the same phone number. Please help connect Telegram.',
    usernameConflict: 'Several profiles use the same username. Please help connect Telegram.',
    linked: 'Telegram connected. To replace your password, tap “My login and password” and enter your registration email.',
    organizer: 'This is an organizer account. The bot grants account access only to participants. Participant questions go to the organizers’ group.',
    emailPrompt: 'Within 10 minutes, send the email address you used to register or entered on the form. If it matches, the bot will replace your current password. Send /start to cancel.',
    mismatch: 'Could not verify the email. Check the address on your form and try again.',
    expired: 'No request is active. Tap “My login and password” to start verification.',
    locked: 'Too many attempts. Please contact the organizers. Password resets are blocked for 24 hours.',
    lockAlert: 'Password resets blocked for 24 hours after five unsuccessful attempts.',
    denied: 'Could not connect your account. Get a fresh link on the website or contact the organizers.',
    prompt: 'Send your question in the next message. Leave out passwords and codes.',
    sent: 'Question sent to the organizers.', reply: 'Reply from the organizers', guest: 'Unlinked',
    error: 'Request failed. Try again later or contact the organizers.',
    limited: 'You can request up to three passwords in 24 hours.',
    email: 'Login', temporary: 'New temporary password',
    warn: 'Your old password no longer works. Change your password in your profile and delete this message. Never share your password.',
    none: 'You have not joined a team yet.', captain: 'Captain', member: 'Member', code: 'Team code',
    roster: 'Members', expected: 'Expected members', notice: 'Organizer notice',
    fee: 'Fee', confirmed: 'confirmed', free: 'not required', pending: 'under review', rejected: 'receipt rejected', unpaid: 'unpaid',
  },
};

export function language(code) {
  const tag = code?.toLowerCase().split('-')[0];
  return tag === 'kk' || tag === 'kz' ? 'kz' : tag === 'en' ? 'en' : 'ru';
}

export function keyboard(t, linked) {
  return {
    resize_keyboard: true,
    keyboard: [
      ...(linked ? [] : [[{ text: t.contact, request_contact: true }]]),
      [{ text: t.password }, { text: t.team }],
      [{ text: t.ask }],
    ],
  };
}

export function teamText(t, user) {
  if (!user.team) return t.none;
  return [
    user.team, user.code && t.code + ': ' + user.code, t.roster + ': ' + user.members.join(', '),
    user.expected?.length && t.expected + ': ' + user.expected.join(', '),
    t.fee + ': ' + t[user.fee],
    user.captain && user.notice && t.notice + ': ' + user.notice,
  ].filter(Boolean).join('\n');
}
