// Client for the community RPCs in supabase/migrations/20261215_community.sql.
// Every function resolves to { data, error }; error is null or { code, message } where code is one of
// ERROR_CODES below, 'network' (no answer from Supabase) or 'unknown'. Functions never throw.

const ERROR_CODES = [
  'not_authenticated',
  'registration_closed',
  'team_creation_closed',
  'team_full',
  'already_in_team',
  'not_captain',
  'not_found',
  'duplicate_request',
  'not_eligible',
  'rate_limited',
  'captain_alone',
];

// Profile columns a participant may change from the profile page.
const PROFILE_FIELDS = ['city', 'bio', 'skills', 'telegram', 'github', 'instagram', 'looking_for_team', 'is_public'];

let clientPromise = null;

// The Supabase client is loaded lazily so the landing page bundle stays small.
function getClient() {
  if (!clientPromise) {
    clientPromise = import('./supabase').then((m) => m.supabase);
  }
  return clientPromise;
}

function toError(error) {
  const message = String(error?.message || '');
  const known = ERROR_CODES.find((code) => message === code || message.startsWith(code + ':'));
  if (known) return { code: known, message };
  if (/failed to fetch|networkerror|network request failed|load failed|fetch/i.test(message) && !error?.code) {
    return { code: 'network', message };
  }
  // PostgREST reports a missing session as 401 / JWT errors.
  if (error?.code === 'PGRST301' || /jwt/i.test(message)) return { code: 'not_authenticated', message };
  return { code: 'unknown', message };
}

async function call(run) {
  try {
    const supabase = await getClient();
    if (!supabase) return { data: null, error: { code: 'network', message: 'Supabase is not configured' } };
    const { data, error } = await run(supabase);
    if (error) return { data: null, error: toError(error) };
    return { data, error: null };
  } catch (error) {
    return { data: null, error: { code: 'network', message: String(error?.message || error) } };
  }
}

export const rpc = (name, params) => call((supabase) => supabase.rpc(name, params));

const orNull = (value) => (value === undefined || value === '' ? null : value);

export function listPeople({ query, role, city, looking, limit = 24, offset = 0 } = {}) {
  return rpc('list_people', {
    p_query: orNull(query),
    p_role: orNull(role),
    p_city: orNull(city),
    p_looking: looking === true ? true : null,
    p_limit: limit,
    p_offset: offset,
  });
}

export function getPerson(id) {
  return rpc('get_person', { p_id: id });
}

export function listTeams({ query, looking, role, limit = 24, offset = 0 } = {}) {
  return rpc('list_teams', {
    p_query: orNull(query),
    p_looking: looking === true ? true : null,
    p_role: orNull(role),
    p_limit: limit,
    p_offset: offset,
  });
}

export function getTeamPublic(id) {
  return rpc('get_team_public', { p_id: id });
}

export function requestToJoin(teamId, message) {
  return rpc('request_to_join', { p_team_id: teamId, p_message: orNull(message) });
}

export function inviteToTeam(profileId, message) {
  return rpc('invite_to_team', { p_profile_id: profileId, p_message: orNull(message) });
}

export function respondJoinRequest(requestId, accept) {
  return rpc('respond_join_request', { p_request_id: requestId, p_accept: accept === true });
}

export function cancelJoinRequest(requestId) {
  return rpc('cancel_join_request', { p_request_id: requestId });
}

export function listMyRequests() {
  return rpc('list_my_requests', {});
}

export function joinTeamByCode(code, role) {
  return rpc('join_team_by_code', { p_code: code, p_role: orNull(role) });
}

export function leaveTeam() {
  return rpc('leave_team', {});
}

export function removeTeamMember(profileId) {
  return rpc('remove_team_member', { p_profile_id: profileId });
}

export function updateTeamProfile({ description, looking, neededRoles } = {}) {
  return rpc('update_team_profile', {
    // '' clears the description; null (undefined here) keeps it unchanged.
    p_description: description === undefined || description === null ? null : String(description),
    p_looking: looking === undefined ? null : looking === true,
    p_needed_roles: Array.isArray(neededRoles) ? neededRoles : null,
  });
}

export function regenerateJoinCode() {
  return rpc('regenerate_join_code', {});
}

export function publicStats() {
  return rpc('public_stats', {});
}

// Updates the signed-in user's own public profile fields. The database trigger normalizes and
// validates them (handles without @, tag limits, lengths).
export function updateMyProfile(fields = {}) {
  const patch = Object.fromEntries(Object.entries(fields).filter(([key]) => PROFILE_FIELDS.includes(key)));
  if (Object.keys(patch).length === 0) return Promise.resolve({ data: null, error: null });
  return call(async (supabase) => {
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth?.user) return { data: null, error: { message: 'not_authenticated' } };
    return supabase.from('profiles').update(patch).eq('id', auth.user.id).select(PROFILE_FIELDS.join(',')).single();
  });
}
