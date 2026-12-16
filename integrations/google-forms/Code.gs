const SUPABASE_URL = '<SUPABASE_URL>';
const SUPABASE_ANON_KEY = '<SUPABASE_ANON_KEY>';
const OUTPUT = ['Сайт: статус', 'Сайт: логин', 'Сайт: пароль', 'Сайт: код команды'];
const EXPORT_COLUMNS = [
  ['team_name', 'Команда'], ['team_code', 'Код команды'], ['team_source', 'Источник команды'],
  ['team_status', 'Статус команды'], ['fee_required', 'Нужен взнос'], ['payment_status', 'Статус оплаты'],
  ['member_kind', 'Участие'], ['full_name', 'Фамилия и имя'], ['email', 'Электронная почта'],
  ['phone', 'Телефон'], ['telegram', 'Телеграм'], ['school', 'Учебное заведение'],
  ['study', 'Класс или курс'], ['city', 'Город'], ['registered_on_site', 'Есть аккаунт'],
  ['created_at', 'Дата записи'],
];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('QUATATHON')
    .addItem('Настроить синхронизацию', 'setup')
    .addItem('Синхронизировать всё', 'syncAll')
    .addItem('Обновить вкладку «Сайт»', 'exportSite').addToUi();
}

function locked_(action) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    return action();
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

function headers_(sheet) {
  return sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0];
}

function ensureSize_(sheet, rows, cols) {
  if (rows > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), rows - sheet.getMaxRows());
  if (cols > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), cols - sheet.getMaxColumns());
}

function outputColumns_(sheet) {
  const headers = headers_(sheet);
  const missing = OUTPUT.filter((name) => !headers.includes(name));
  if (missing.length) {
    ensureSize_(sheet, 1, headers.length + missing.length);
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    headers.push(...missing);
  }
  return OUTPUT.map((name) => headers.indexOf(name) + 1);
}

function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getActiveSheet();
  const headers = headers_(sheet);
  if (!['Email капитана', 'Отметка времени'].every((prefix) => headers.some((h) => h.trim().startsWith(prefix)))) {
    throw new Error('Откройте вкладку ответов формы и повторите настройку.');
  }
  const props = PropertiesService.getScriptProperties();
  if ((props.getProperty('SYNC_TOKEN') || '').length < 32) throw new Error('Задайте SYNC_TOKEN длиной от 32 символов.');
  locked_(() => {
    props.setProperties({ BOOK_ID: book.getId(), RESPONSES_ID: String(sheet.getSheetId()) });
    outputColumns_(sheet);
    const triggers = ScriptApp.getProjectTriggers();
    if (!triggers.some((t) => t.getHandlerFunction() === 'onFormSubmitSync' && t.getTriggerSourceId() === book.getId())) {
      ScriptApp.newTrigger('onFormSubmitSync').forSpreadsheet(book).onFormSubmit().create();
    }
    if (!triggers.some((t) => t.getHandlerFunction() === 'exportSite')) {
      ScriptApp.newTrigger('exportSite').timeBased().everyMinutes(15).create();
    }
  });
}

function book_() {
  const id = PropertiesService.getScriptProperties().getProperty('BOOK_ID');
  if (!id) throw new Error('Сначала запустите setup на вкладке ответов.');
  return SpreadsheetApp.openById(id);
}

function rpc_(name, args, query) {
  const token = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
  if (!token) throw new Error('Не задан SYNC_TOKEN.');
  let response;
  try {
    response = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + name + (query || ''), {
      method: 'post', contentType: 'application/json', headers: { apikey: SUPABASE_ANON_KEY },
      payload: JSON.stringify(Object.assign({ p_token: token }, args)),
      followRedirects: false, muteHttpExceptions: true,
    });
  } catch (_) {
    throw new Error('Сбой сети при обращении к сайту.');
  }
  const code = response.getResponseCode();
  let data;
  try { data = JSON.parse(response.getContentText()); } catch (_) { /* report HTTP status below */ }
  if (code !== 200 || data == null) {
    // A database error may contain personal data. Only show known validation messages.
    const reason = data && ['forbidden', 'invalid_email', 'invalid_name', 'invalid_members',
      'invalid_application', 'invalid_submitted_at', 'registration_closed'].includes(data.message) ? ', ' + data.message : '';
    throw new Error('Ответ сайта HTTP ' + code + reason);
  }
  return data;
}

function application_(headers, display, raw, timeZone) {
  const index = (prefix) => {
    const i = headers.findIndex((h) => h.trim().startsWith(prefix));
    if (i < 0) throw new Error('Нет колонки «' + prefix + '».');
    return i;
  };
  const field = (prefix) => display[index(prefix)].trim();
  const time = index('Отметка времени');
  let date = raw[time];
  if (!(date instanceof Date)) {
    const value = display[time].trim();
    if (!/^\d{1,2}\.\d{1,2}\.\d{4} \d{1,2}:\d{2}(:\d{2})?$/.test(value)) throw new Error('Проверьте дату ответа.');
    date = Utilities.parseDate(value, timeZone, value.split(':').length === 3 ? 'd.M.yyyy H:mm:ss' : 'd.M.yyyy H:mm');
  }
  const phone = index('Номер телефона капитана');
  // A numeric cell can be displayed in rounded scientific notation.
  const number = Number.isSafeInteger(raw[phone]) ? String(raw[phone]) : display[phone].trim();
  return {
    submitted_at: date.toISOString(), team_name: field('Название команды'),
    full_name: field('Фамилия и имя капитана'), telegram: field('Telegram капитана'),
    phone: number, email: field('Email капитана'), school: field('Школа капитана'),
    city: field('Город капитана'), final_attendance: field('Сколько человек из команды'),
    members: [2, 3, 4].map((n) => ({
      position: n, full_name: field('Фамилия и имя участника ' + n), telegram: field('Telegram участника ' + n),
      school: field('Школа участника ' + n), city: field('Город участника ' + n),
    })).filter((m) => m.full_name),
  };
}

function sheetText_(value) {
  if (value == null) return '';
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  const text = String(value);
  return /^\s*[=+@-]/.test(text) ? "'" + text : text;
}

function pending_(status) {
  return !status || status.startsWith('ошибка:');
}

function syncRow_(sheet, row, pendingOnly) {
  return locked_(() => {
    const [status, login, password, code] = outputColumns_(sheet).map((c) => sheet.getRange(row, c));
    try {
      if (pendingOnly && !pending_(status.getDisplayValue())) return;
      const headers = headers_(sheet);
      const range = sheet.getRange(row, 1, 1, headers.length);
      const display = range.getDisplayValues()[0];
      if (!display.some((v, i) => v && !OUTPUT.includes(headers[i]))) return;
      const app = application_(headers, display, range.getValues()[0], sheet.getParent().getSpreadsheetTimeZone());
      if (password.getDisplayValue() && login.getDisplayValue().toLowerCase() !== app.email.toLowerCase()) {
        throw new Error('Изменён email строки с паролем. Проверьте владельца и используйте новую строку.');
      }
      const reply = rpc_('form_sync_application', { p_application: app });
      if (!['created', 'existing', 'updated', 'in_site_team', 'not_participant', 'deleted_by_admin'].includes(reply.status) ||
          reply.email !== app.email.toLowerCase() || (reply.status === 'created' && !reply.password)) {
        throw new Error('Неполный ответ сайта.');
      }
      login.setNumberFormat('@').setValue(sheetText_(reply.email));
      if (reply.status === 'created') password.setNumberFormat('@').setValue(reply.password);
      code.setNumberFormat('@').setValue(reply.team_code || '');
      status.setValue(reply.status);
    } catch (error) {
      status.setValue('ошибка: ' + error.message);
    }
  });
}

function onFormSubmitSync(e) {
  const sheet = e.range.getSheet();
  if (String(sheet.getSheetId()) === PropertiesService.getScriptProperties().getProperty('RESPONSES_ID') && e.range.getRow() > 1) {
    syncRow_(sheet, e.range.getRow(), false);
  }
}

function syncAll() {
  const book = book_();
  const id = PropertiesService.getScriptProperties().getProperty('RESPONSES_ID');
  const sheet = book.getSheets().find((s) => String(s.getSheetId()) === id);
  if (!sheet) throw new Error('Не найдена вкладка ответов. Повторите setup.');
  const status = locked_(() => outputColumns_(sheet)[0]);
  const rows = sheet.getLastRow() - 1;
  if (rows < 1) return;
  const statuses = sheet.getRange(2, status, rows, 1).getDisplayValues();
  statuses.forEach(([value], i) => {
    if (pending_(value)) {
      syncRow_(sheet, i + 2, true);
      Utilities.sleep(150);
    }
  });
}

function exportSite() {
  const book = book_();
  try {
    const values = [EXPORT_COLUMNS.map(([, title]) => title)];
    let offset = 0;
    for (;;) {
      const page = rpc_('form_sync_export', {}, '?limit=500&offset=' + offset);
      if (!Array.isArray(page)) throw new Error('Неверный формат выгрузки.');
      if (!page.length) break;
      page.forEach((row) => values.push(EXPORT_COLUMNS.map(([key]) => sheetText_(row[key]))));
      offset += page.length;
    }
    locked_(() => {
      const sheet = book.getSheetByName('Сайт') || book.insertSheet('Сайт');
      const oldRows = sheet.getLastRow();
      const oldCols = sheet.getLastColumn();
      const width = EXPORT_COLUMNS.length;
      ensureSize_(sheet, values.length, width);
      sheet.getRange(1, 1, values.length, width).setNumberFormat('@').setValues(values);
      if (oldRows > values.length) sheet.getRange(values.length + 1, 1, oldRows - values.length, oldCols).clearContent();
      if (oldCols > width) sheet.getRange(1, width + 1, values.length, oldCols - width).clearContent();
    });
  } catch (error) {
    book.toast('ошибка: ' + error.message, 'Выгрузка сайта');
    console.error('Выгрузка сайта — ' + error.message);
  }
}
