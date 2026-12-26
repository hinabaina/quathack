import { useCallback, useEffect, useRef, useState } from 'react';
import { getPerson, getTeamPublic } from '../lib/community.js';
import { supabase } from '../lib/supabase';
import { PAGE_SIZE } from '../i18n/community';

const SETTINGS_COLUMNS = 'opens_at, closes_at, teams_close_at, team_fee_kzt, fee_free_until, submission_deadline, cases_published';

/**
 * registration_settings row (readable by everyone): fee, free-until date, deadlines, cases_published.
 * Returns null until loaded or when it cannot be read; callers fall back to shared constants.
 */
export function useRegistrationSettings(tick = 0) {
  const [settings, setSettings] = useState(null);
  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;
    supabase
      .from('registration_settings')
      .select(SETTINGS_COLUMNS)
      .maybeSingle()
      .then(({ data }) => {
        if (active && data) setSettings(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [tick]);
  return settings;
}

// Maps a Supabase Auth error from updateUser to a key of profile.password.errors.
export function passwordChangeErrorKey(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  if (code === 'same_password' || message.includes('different from the old password')) return 'same';
  if (code === 'weak_password' || message.includes('password should')) return 'weak_password';
  if (code === 'reauthentication_needed' || code === 'session_not_found' || message.includes('session missing')) {
    return 'session';
  }
  if (error?.name === 'AuthRetryableFetchError' || /failed to fetch|network|load failed/.test(message)) return 'network';
  return 'unknown';
}

// RPCs may return a single row as an object or as a one-element array.
export const asRow = (data) => (Array.isArray(data) ? data[0] ?? null : data ?? null);
export const asRows = (data) => (Array.isArray(data) ? data : []);

export function teamMembers(team) {
  const raw = team?.members;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function teamCaptainId(team) {
  if (!team) return null;
  if (team.captain_id) return team.captain_id;
  return teamMembers(team).find((m) => m.is_captain)?.id || null;
}

// The RPC supplies the join code. Only the captain's views request the organizer notice.
export async function getTeamForViewer(id, userId) {
  const { data, error } = await getTeamPublic(id);
  const team = asRow(data);
  if (error || !userId || teamCaptainId(team) !== userId) return { data: team, error };

  const notice = await supabase
    .from('teams')
    .select('admin_notice')
    .eq('id', id)
    .eq('captain_id', userId)
    .maybeSingle();
  return { data: { ...team, admin_notice: notice.data?.admin_notice }, error: notice.error };
}

export function teamMemberCount(team) {
  if (!team) return 0;
  const members = teamMembers(team);
  if (members.length) return members.length;
  return Number(team.member_count || 0);
}

/**
 * Adds direction ('incoming' | 'outgoing') and display names to list_my_requests rows.
 * 'request': a participant asks to join, the captain answers. 'invite': the captain invites, the participant answers.
 */
export function normalizeRequests(rows, userId) {
  return asRows(rows).map((r) => {
    const aboutMe = r.profile_id === userId;
    const direction = r.direction || (r.kind === 'invite' ? (aboutMe ? 'incoming' : 'outgoing') : aboutMe ? 'outgoing' : 'incoming');
    return {
      ...r,
      direction,
      teamName: r.team_name || '',
      personName: r.profile_name || r.full_name || r.person_name || '',
    };
  });
}

/**
 * The signed-in user's own team: { loading, team, isCaptain, memberCount, reload }.
 * team is the get_team_public row (with members and join_code) or null.
 */
export function useMyTeam(userId) {
  // Results are keyed by user and reload tick, so stale data is never shown for another user.
  const [state, setState] = useState({ key: '', team: null, person: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const key = userId ? `${userId}:${tick}` : '';

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    (async () => {
      const { data: personData } = await getPerson(userId);
      const person = asRow(personData);
      let team = null;
      if (person?.team_id) {
        const { data: teamData } = await getTeamPublic(person.team_id);
        team = asRow(teamData);
      }
      if (active) setState({ key: `${userId}:${tick}`, team, person });
    })();
    return () => {
      active = false;
    };
  }, [userId, tick]);

  // Keep the previous result visible while a reload is in flight.
  const current = state.key.startsWith(`${userId}:`) ? state : { team: null, person: null };
  const captainId = teamCaptainId(current.team);
  return {
    loading: Boolean(userId) && state.key !== key,
    team: current.team,
    person: current.person,
    isCaptain: Boolean(userId && captainId === userId),
    memberCount: teamMemberCount(state.team),
    reload,
  };
}

/**
 * Paged catalogue loader for list_people / list_teams style RPCs.
 * fetcher({ ...filters, limit, offset }) must return { data: rows with total_count, error }.
 * Previous rows stay visible while new filters load.
 */
export function usePagedList(fetcher, filters, enabled) {
  const filtersKey = JSON.stringify(filters);
  const [tick, setTick] = useState(0);
  const fetchKey = `${filtersKey}#${tick}`;
  const [result, setResult] = useState({ key: null, rows: [], total: 0, error: null });
  const [more, setMore] = useState({ loading: false, error: null });

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    fetcher({ ...JSON.parse(filtersKey), limit: PAGE_SIZE, offset: 0 })
      .catch(() => ({ data: null, error: { code: 'network' } }))
      .then(({ data, error }) => {
        if (!active) return;
        const rows = error ? [] : asRows(data);
        setResult({ key: fetchKey, rows, total: Number(rows[0]?.total_count ?? 0), error: error || null });
      });
    return () => {
      active = false;
    };
  }, [fetcher, filtersKey, fetchKey, enabled]);

  const loadMore = useCallback(async () => {
    if (more.loading || result.key !== fetchKey) return;
    const startKey = fetchKey;
    setMore({ loading: true, error: null });
    const { data, error } = await fetcher({
      ...JSON.parse(filtersKey),
      limit: PAGE_SIZE,
      offset: result.rows.length,
    });
    if (error) {
      setMore({ loading: false, error });
      return;
    }
    const nextRows = asRows(data);
    setResult((prev) => {
      if (prev.key !== startKey) return prev;
      const seen = new Set(prev.rows.map((r) => r.id));
      return {
        ...prev,
        rows: [...prev.rows, ...nextRows.filter((r) => !seen.has(r.id))],
        total: nextRows.length ? Number(nextRows[0].total_count ?? prev.total) : prev.total,
      };
    });
    setMore({ loading: false, error: null });
  }, [fetcher, filtersKey, fetchKey, more.loading, result.key, result.rows.length]);

  const retry = useCallback(() => setTick((n) => n + 1), []);

  return {
    rows: result.rows,
    total: result.total,
    error: result.key === fetchKey ? result.error : null,
    loading: enabled && result.key !== fetchKey,
    loaded: result.key !== null,
    loadingMore: more.loading,
    moreError: more.error,
    loadMore,
    retry,
  };
}

/**
 * Text inputs that write to the URL search params after a short pause.
 * Returns [values, onChange(key) handler factory, reset()].
 */
export function useDebouncedParams(params, setParams, keys, delay = 300) {
  const [values, setValues] = useState(() => Object.fromEntries(keys.map((k) => [k, params.get(k) || ''])));
  const timers = useRef({});

  useEffect(() => {
    const pending = timers.current;
    return () => Object.values(pending).forEach((id) => window.clearTimeout(id));
  }, []);

  const onChange = (key) => (event) => {
    const value = event.target.value;
    setValues((prev) => ({ ...prev, [key]: value }));
    window.clearTimeout(timers.current[key]);
    timers.current[key] = window.setTimeout(() => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const clean = value.trim();
          if (clean) next.set(key, clean);
          else next.delete(key);
          return next;
        },
        { replace: true },
      );
    }, delay);
  };

  const reset = () => {
    Object.values(timers.current).forEach((id) => window.clearTimeout(id));
    setValues(Object.fromEntries(keys.map((k) => [k, ''])));
  };

  return [values, onChange, reset];
}
