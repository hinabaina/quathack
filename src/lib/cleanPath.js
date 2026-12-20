// Links pasted into messengers often arrive with an invisible tail (no-break or zero-width space),
// trailing punctuation from the sentence (".", ")", "»") or a Cyrillic letter that looks Latin ("сabinet").
// cleanPath returns the address without that noise; it returns its input unchanged when nothing is off.

const LOOKALIKES = {
  а: 'a', е: 'e', к: 'k', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X',
};

export function cleanPath(pathname) {
  let path;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
  const cleaned = path
    .replace(/[\s\u200B-\u200D\u2060\uFEFF]+/g, '')
    .replace(/[аекорсухАВЕКМНОРСТХ]/g, (ch) => LOOKALIKES[ch])
    .replace(/[.,;:!?)\]}»"'“”’]+$/, '');
  if (cleaned === path) return pathname;
  return cleaned || '/';
}
