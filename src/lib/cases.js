import { supabase } from './supabase';
import { visibleItems } from './submissionReport';

// Cases (supabase/migrations/20270103_cases.sql) and automatic checks of submission links
// (supabase/functions/check-submission). Case texts come only from the database: this repository is public.

export const CASE_IDS = ['case1', 'case2', 'case3'];
export const LINK_FIELDS = ['repo_url', 'video_url', 'pdf_url', 'demo_url'];

/** { published, publish_at, now, cases: [{ id, content, requirements }] } */
export const getCases = () => supabase.rpc('get_cases');

/** The case in the interface language; texts without a translation are shown in Russian. */
export function caseText(item, language) {
  const text = item?.content?.[language] || item?.content?.ru || null;
  return { text, translated: Boolean(item?.content?.[language]) };
}

/** Point ranges of the four levels of a criterion, best first: 85, 60 and 30 % of its maximum. */
export function levelRanges(max) {
  const [top, good, part] = [0.85, 0.6, 0.3].map((share) => Math.ceil(share * max - 1e-9));
  return [[top, max], [good, top - 1], [part, good - 1], [0, part - 1]];
}

/** Index of the level for a score, or -1 when there is no score yet. */
export const levelOf = (value, max) => (value === null || value === undefined ? -1
  : levelRanges(max).findIndex(([from, to]) => value >= from && value <= to));

export async function listCaseFiles(caseId) {
  const { data, error } = await supabase.storage.from('case-files').list(caseId, { sortBy: { column: 'name', order: 'asc' } });
  // Folders and the placeholder of an empty folder have no id.
  return { data: (data || []).filter((file) => file.id && !file.name.startsWith('.')), error };
}

export async function caseFileUrl(caseId, name) {
  const { data, error } = await supabase.storage.from('case-files').createSignedUrl(`${caseId}/${name}`, 300, { download: name });
  return { url: data?.signedUrl || null, error };
}

/** Storage keys allow only simple characters. */
export const safeFileName = (name) => String(name).replace(/[^\w.()-]+/g, '_').replace(/^[._]+/, '').slice(-100) || 'file';

export const uploadCaseFile = (caseId, file) => supabase.storage
  .from('case-files')
  .upload(`${caseId}/${safeFileName(file.name)}`, file, { upsert: true, contentType: file.type || undefined });

export const removeCaseFile = (caseId, name) => supabase.storage.from('case-files').remove([`${caseId}/${name}`]);

export const linksOf = (source) => Object.fromEntries(LINK_FIELDS.map((field) => [field, (source?.[field] || '').trim()]));
export const sameLinks = (a, b) => LINK_FIELDS.every((field) => (a?.[field] || '') === (b?.[field] || ''));

/** 'none' | 'stale' | 'ready' | 'problems' for a saved submission and its stored report. */
export function checkState(submission, check) {
  if (!check?.report) return 'none';
  if (!sameLinks(linksOf(submission), check.links)) return 'stale';
  return visibleItems(check.report).some((item) => item.status === 'fail') ? 'problems' : 'ready';
}

/**
 * body: links of the own team (saved or not yet) or { team_id } for organizers.
 * Resolves to { data: { links, report, checked_at, stored }, error: null | code }.
 */
export async function checkSubmission(body) {
  for (let attempt = 0; ; attempt += 1) {
    const { data, error } = await supabase.functions.invoke('check-submission', { body });
    if (!error) return { data, error: null };
    const code = (await error.context?.json?.().catch(() => null))?.error || 'network';
    // One check per team in a second: wait for the turn instead of showing an error.
    if (code !== 'too_soon' || attempt >= 4) return { data: null, error: code };
    await new Promise((resolve) => { setTimeout(resolve, 1100); });
  }
}
