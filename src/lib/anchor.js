// Element id from a location hash. Supabase auth links put "#access_token=…&type=recovery" or
// "#error=…" into the fragment (supabase-js reads those), and a malformed escape such as "#%"
// makes decodeURIComponent throw, so both give an empty id.
export function anchorId(hash) {
  if (!hash || hash.length < 2 || hash.includes('=')) return '';
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return '';
  }
}
