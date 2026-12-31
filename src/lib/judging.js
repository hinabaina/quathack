/**
 * Jury scoring client (supabase/migrations/20261216_judging.sql).
 * Every async function returns { data, error }; error.code is one of the RPC error codes below,
 * or 'network', 'forbidden', 'not_configured', 'unknown'.
 * The Supabase client is imported lazily, so this module also loads outside Vite (node tests).
 */

export const ROUNDS = ['online', 'final'];

// Common 100-point scale: the final and teams without a case. In the online stage every case has its
// own criteria (supabase/migrations/20270104_case_judging.sql), see describeCriteria. `column` is the old judge_scores column.
export const CRITERIA = [
  { id: 'functionality', column: 'score_functionality', max: 30 },
  { id: 'value', column: 'score_value', max: 25 },
  { id: 'presentation', column: 'score_presentation', max: 20 },
  { id: 'innovation', column: 'score_innovation', max: 15 },
  { id: 'uiux', column: 'score_uiux', max: 10 },
];

/** Points of the scale without bonus criteria, which are added on top. */
export const maxTotal = (criteria = CRITERIA) => criteria.reduce((sum, c) => sum + (c.bonus ? 0 : c.max), 0);
export const MAX_TOTAL = maxTotal();

/**
 * Criteria with their texts for the screen.
 * base: [{ id, max, bonus }] from the database (null = the common scale); caseCriteria: the same criteria in
 * the texts of the case; common: judgeText.criteria.
 */
export function describeCriteria(base, caseCriteria, common) {
  const list = base?.length ? base : CRITERIA;
  return list.map((c) => {
    const own = caseCriteria?.find((item) => item.id === c.id);
    const shared = common?.[c.id];
    return {
      id: c.id,
      max: c.max,
      bonus: Boolean(c.bonus),
      name: own?.name || shared?.name || c.id,
      hints: own?.checks || shared?.hints || [],
      levels: own?.levels || [],
    };
  });
}
export const COMMENT_MAX = 1000;
export const JUDGE_CASES = ['case1', 'case2', 'case3'];

export const ERROR_CODES = [
  'not_authenticated',
  'not_judge',
  'not_admin',
  'invalid_round',
  'judging_closed',
  'not_found',
  'not_assigned',
  'not_eligible',
  'out_of_range',
  'comment_too_long',
  'invalid_case',
  'already_in_team',
  'results_not_published',
  'invalid_email',
  'invalid_name',
  'user_not_found',
];

let clientPromise = null;

function getClient() {
  if (!clientPromise) {
    // supabase.js exports null when the project is not configured.
    clientPromise = import('./supabase')
      .then((mod) => mod.supabase || null)
      .catch((err) => {
        // A failed chunk load (offline) must not stick: the next call retries the import.
        clientPromise = null;
        throw err;
      });
  }
  return clientPromise;
}

/** Maps a PostgREST / fetch error to { code, message }. */
export function toJudgingError(error, status) {
  if (!error) return null;
  const message = String(error.message || error || '');
  if (ERROR_CODES.includes(message)) return { code: message, message };
  if (error.code === '42501' || status === 401 || status === 403) return { code: 'forbidden', message };
  if (
    status === 0
    || error.name === 'TypeError'
    || /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|abort/i.test(message)
  ) {
    return { code: 'network', message };
  }
  return { code: 'unknown', message };
}

async function rpc(name, args = {}) {
  let client;
  try {
    client = await getClient();
  } catch (err) {
    return { data: null, error: toJudgingError({ name: 'TypeError', message: err?.message || 'network' }, 0) };
  }
  if (!client) return { data: null, error: { code: 'not_configured', message: 'Supabase is not configured' } };
  try {
    const { data, error, status } = await client.rpc(name, args);
    if (error) return { data: null, error: toJudgingError(error, status) };
    return { data, error: null };
  } catch (err) {
    return { data: null, error: toJudgingError(err, 0) };
  }
}

const rows = (result) => (result.error ? result : { data: Array.isArray(result.data) ? result.data : [], error: null });
const row = (result) =>
  result.error ? result : { data: Array.isArray(result.data) ? result.data[0] ?? null : result.data ?? null, error: null };

/** Sum of criterion scores; null when any score is missing. */
export function totalOf(scores, criteria = CRITERIA) {
  let sum = 0;
  for (const c of criteria) {
    const v = scores?.[c.id];
    if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) return null;
    sum += Number(v);
  }
  return sum;
}

/** Ids of criteria whose value is missing, fractional or outside 0..max. */
export function invalidCriteria(scores, criteria = CRITERIA) {
  return criteria.filter((c) => {
    const v = scores?.[c.id];
    if (v === null || v === undefined || v === '') return true;
    const n = Number(v);
    return !Number.isInteger(n) || n < 0 || n > c.max;
  }).map((c) => c.id);
}

/** Criterion values of a judge_list_teams / judge_scores row as { criterion id: points or null }. */
export function scoresFromRow(r, criteria = CRITERIA) {
  const out = {};
  for (const c of criteria) out[c.id] = r?.scores?.[c.id] ?? r?.[c.column] ?? null;
  return out;
}

// --- Judge -------------------------------------------------------------------

/** Rows: team_id, team_name, case_id, team_status, member_count, repo_url, video_url, pdf_url,
 *  demo_url, description, submitted_at, scores (own sheet or null), total, comment, scored_at,
 *  criteria (the scale of this team in this round). */
export async function listJudgeTeams(round) {
  const [teams, extras] = await Promise.all([rpc('judge_teams', { p_round: round }).then(rows), submissionExtras(round)]);
  return { ...teams, data: teams.data?.map((team) => ({ ...team, ...extras[team.team_id] })) };
}

/** { team id: { data_sources, frozen_url, frozen_commit_at, changed_after_deadline, repo_unavailable } }.
 *  Without an answer the page works as before, so an error gives an empty object. */
export async function submissionExtras(round) {
  const { data } = rows(await rpc('judge_submission_extras', { p_round: round }));
  return Object.fromEntries((data || []).map(({ team_id: id, ...extra }) => [id, extra]));
}

/** Saves the caller's sheet; data is the judge_scores row. */
export async function saveScore({ round, teamId, scores, comment }) {
  const points = Object.fromEntries(Object.entries(scores || {}).map(([id, v]) => [id, v === null || v === '' ? null : Number(v)]));
  return row(await rpc('judge_save_scores', { p_round: round, p_team_id: teamId, p_scores: points, p_comment: comment ?? null }));
}

/** { online: { is_open, results_published }, final: {...} } */
export async function getJudgingSettings() {
  let client;
  try {
    client = await getClient();
  } catch (err) {
    return { data: null, error: toJudgingError({ name: 'TypeError', message: err?.message || 'network' }, 0) };
  }
  if (!client) return { data: null, error: { code: 'not_configured', message: 'Supabase is not configured' } };
  try {
    const { data, error, status } = await client
      .from('judging_settings')
      .select('round, is_open, results_published');
    if (error) return { data: null, error: toJudgingError(error, status) };
    const map = {};
    for (const r of data || []) map[r.round] = { is_open: Boolean(r.is_open), results_published: Boolean(r.results_published) };
    return { data: map, error: null };
  } catch (err) {
    return { data: null, error: toJudgingError(err, 0) };
  }
}

// --- Admin -------------------------------------------------------------------

/** Rows: team_id, team_name, case_id, team_status, scores_count, averages, total, place_in_case. */
export async function adminResults(round) {
  return rows(await rpc('admin_team_results', { p_round: round }));
}

/** { team id: names of the judges who scored other teams of the same case but not this one }.
 *  Judges differ in strictness, so places are comparable only when the same people scored every team. */
export function unequalJudging(results, sheets) {
  const caseOf = new Map(results.filter((r) => r.team_status !== 'rejected').map((r) => [r.team_id, r.case_id ?? null]));
  const judges = new Map(); // case -> Map(judge id -> name)
  const scored = new Set();
  for (const sheet of sheets) {
    if (!caseOf.has(sheet.team_id)) continue;
    const id = caseOf.get(sheet.team_id);
    if (!judges.has(id)) judges.set(id, new Map());
    judges.get(id).set(sheet.judge_id, sheet.judge_name);
    scored.add(`${sheet.team_id}:${sheet.judge_id}`);
  }
  const missing = {};
  for (const [team, id] of caseOf) {
    const names = [...(judges.get(id) || [])].filter(([judge]) => !scored.has(`${team}:${judge}`)).map(([, name]) => name);
    if (names.length) missing[team] = names;
  }
  return missing;
}

/** Rows: id, team_id, judge_id, judge_name, judge_case_id, scores, total, comment, updated_at. */
export async function adminRoundScores(round) {
  return rows(await rpc('admin_score_sheets', { p_round: round }));
}

export async function adminSetJudging(round, { isOpen = null, resultsPublished = null } = {}) {
  return row(await rpc('admin_set_judging', {
    p_round: round,
    p_is_open: isOpen,
    p_results_published: resultsPublished,
  }));
}

/** Rows: id, full_name, email, judge_case_id, online_scores, final_scores. */
export async function adminListJudges() {
  return rows(await rpc('admin_list_judges'));
}

/**
 * Makes an existing account (by email) a jury member; creates its profile when there is none.
 * fullName is optional; caseId: 'case1' | 'case2' | null (all cases).
 * data: { id, email, full_name, role, judge_case_id, created }.
 * Errors: user_not_found (no account with this email), invalid_email, invalid_name, invalid_case,
 * already_in_team, not_eligible (an organizer), not_admin.
 */
export async function adminInviteJudge({ email, fullName = null, caseId = null }) {
  return row(await rpc('admin_invite_judge', {
    p_email: email,
    p_full_name: fullName || null,
    p_case_id: caseId || null,
  }));
}

/** caseId: 'case1' | 'case2' | null (all cases). */
export async function adminSetJudge(profileId, caseId = null) {
  return row(await rpc('admin_set_judge', { p_profile_id: profileId, p_case_id: caseId || null }));
}

export async function adminUnsetJudge(profileId) {
  return row(await rpc('admin_unset_judge', { p_profile_id: profileId }));
}

// --- Participant ---------------------------------------------------------------

/** Own team's averages and place after the round results are published (error results_not_published before). */
export async function myTeamResults(round) {
  return row(await rpc('my_team_results', { p_round: round }));
}

/** Published place, points per criterion and jury feedback of the caller's team; data is null before publication. */
export async function myTeamResult(round) {
  return row(await rpc('my_team_result', { p_round: round }));
}

// --- CSV -----------------------------------------------------------------------

const num = (v) => (v === null || v === undefined ? '' : Number(v));

/** Every criterion used by the listed cases, in order: files with several cases keep one column per criterion. */
function csvColumns(caseIds, labels) {
  const columns = [];
  for (const caseId of [...new Set(caseIds)]) {
    for (const c of labels.criteriaOf(caseId)) {
      const title = `${c.name} (${c.bonus ? '+' : ''}${c.max})`;
      const same = columns.find((column) => column.title === title);
      if (same) same.ids[caseId ?? ''] = c.id;
      else columns.push({ title, ids: { [caseId ?? '']: c.id } });
    }
  }
  return columns;
}

/**
 * Rows for downloadCsv: ranking of one round.
 * labels: { round, case, place, team, status, count, total, criteriaOf(caseId), caseName(id), roundName(id) }
 */
export function resultsCsvRows(round, results, labels) {
  const columns = csvColumns(results.map((r) => r.case_id ?? null), labels);
  return [
    [labels.round, labels.case, labels.place, labels.team, labels.status, labels.count, ...columns.map((c) => c.title), labels.total],
    ...results.map((r) => [
      labels.roundName(round), labels.caseName(r.case_id), num(r.place_in_case), r.team_name, r.team_status,
      num(r.scores_count), ...columns.map((c) => num(r.averages?.[c.ids[r.case_id ?? '']])), num(r.total),
    ]),
  ];
}

/** Rows for downloadCsv: every judge sheet of one round. teamsById maps team_id -> results row. */
export function sheetsCsvRows(round, sheets, teamsById, labels) {
  const caseOf = (s) => teamsById[s.team_id]?.case_id ?? null;
  const columns = csvColumns(sheets.map(caseOf), labels);
  return [
    [labels.round, labels.case, labels.team, labels.judge, ...columns.map((c) => c.title), labels.total, labels.comment, labels.updated],
    ...sheets.map((s) => [
      labels.roundName(round), labels.caseName(caseOf(s)), teamsById[s.team_id]?.team_name ?? s.team_id, s.judge_name,
      ...columns.map((c) => num(s.scores?.[c.ids[caseOf(s) ?? '']])), num(s.total), s.comment ?? '', s.updated_at ?? '',
    ]),
  ];
}
