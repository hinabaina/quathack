// A captain's link /join/CODE is the only way to register after the closing of registration.
// The code waits in the browser until the new participant opens the cabinet and joins the team.
const KEY = 'qt-invite-code';
export const JOIN_CODE_RE = /^[A-Z0-9]{6}$/;

export function normalizeJoinCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function saveInviteCode(code) {
  try {
    window.localStorage.setItem(KEY, code);
  } catch {
    // Private mode: the page shows the code, it can be typed by hand.
  }
}

export function readInviteCode() {
  try {
    const code = normalizeJoinCode(window.localStorage.getItem(KEY));
    return JOIN_CODE_RE.test(code) ? code : '';
  } catch {
    return '';
  }
}

export function clearInviteCode() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing was saved.
  }
}
