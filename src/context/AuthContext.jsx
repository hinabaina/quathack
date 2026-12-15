import { useCallback, useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../lib/supabaseConfig';
import { AuthContext } from '../hooks/useAuth';

// eslint-disable-next-line react/only-export-components -- keep existing page imports working
export { useAuth } from '../hooks/useAuth';

const BASE_PROFILE_COLUMNS =
  'id, full_name, birth_date, phone, school_or_university, role, judge_case_id, created_at';
const EXTENDED_PROFILE_COLUMNS = `${BASE_PROFILE_COLUMNS}, participation, preferred_role, consent_at, grade, course, education_level, city, bio, skills, telegram, github, instagram, looking_for_team, is_public`;
// profiles.source appears with 20261218_form_import.sql; older databases fall back to the list above.
const FULL_PROFILE_COLUMNS = `${EXTENDED_PROFILE_COLUMNS}, source`;

const isMissingColumn = (error) =>
  Boolean(error) && (error.code === '42703' || /column\s+.*\s+does not exist/i.test(error.message || ''));

// Supabase keeps the session in localStorage under sb-<project>-auth-token. Reading it synchronously
// lets the first render hide sign-up buttons for a signed-in visitor before the client has loaded.
function hasStoredSession() {
  try {
    return Object.keys(window.localStorage).some((key) => /^sb-.+-auth-token$/.test(key));
  } catch {
    return false;
  }
}

let supabasePromise = null;

function getSupabaseClient() {
  if (!isSupabaseConfigured) return Promise.resolve(null);
  if (!supabasePromise) {
    supabasePromise = import('../lib/supabase').then((mod) => mod.supabase);
  }
  return supabasePromise;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [authError, setAuthError] = useState(null);
  const [storedSession] = useState(() => isSupabaseConfigured && typeof window !== 'undefined' && hasStoredSession());

  const loadProfile = useCallback(async (userId, clientOverride = null) => {
    const client = clientOverride || (await getSupabaseClient());
    if (!client || !userId) {
      setProfile(null);
      return null;
    }

    let { data, error } = await client
      .from('profiles')
      .select(FULL_PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle();

    if (isMissingColumn(error)) {
      ({ data, error } = await client
        .from('profiles')
        .select(EXTENDED_PROFILE_COLUMNS)
        .eq('id', userId)
        .maybeSingle());
    }

    if (isMissingColumn(error)) {
      ({ data, error } = await client
        .from('profiles')
        .select(BASE_PROFILE_COLUMNS)
        .eq('id', userId)
        .maybeSingle());
    }

    if (error) {
      setAuthError(error.message);
      return null;
    }

    setAuthError(null);
    setProfile(data || null);
    return data || null;
  }, []);

  const refreshProfile = useCallback(async () => {
    const client = await getSupabaseClient();
    if (!client) {
      setProfile(null);
      return null;
    }
    let uid = session?.user?.id;
    if (!uid) {
      const { data } = await client.auth.getSession();
      uid = data?.session?.user?.id || null;
    }
    if (!uid) {
      setProfile(null);
      return null;
    }
    return loadProfile(uid, client);
  }, [loadProfile, session]);

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;

    let active = true;
    let subscription = null;
    let idleId = 0;
    let timerId = 0;

    const initAuth = async () => {
      try {
        const client = await getSupabaseClient();
        if (!active) return;
        if (!client) {
          setLoading(false);
          return;
        }

        const { data, error } = await client.auth.getSession();
        if (!active) return;

        if (error) {
          setAuthError(error.message);
          setLoading(false);
        } else {
          const nextSession = data?.session || null;
          setSession(nextSession);
          if (nextSession?.user?.id) {
            await loadProfile(nextSession.user.id, client);
          } else {
            setProfile(null);
          }
          if (active) setLoading(false);
        }

        const { data: sub } = client.auth.onAuthStateChange((_event, nextSession) => {
          if (!active) return;
          setSession(nextSession);
          if (nextSession?.user?.id) {
            loadProfile(nextSession.user.id, client);
          } else {
            setProfile(null);
          }
        });
        subscription = sub?.subscription || null;
      } catch (err) {
        if (!active) return;
        setAuthError(err?.message || 'Network error');
        setLoading(false);
      }
    };

    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(initAuth, { timeout: 250 });
    } else {
      timerId = window.setTimeout(initAuth, 0);
    }

    return () => {
      active = false;
      if (idleId && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      if (timerId) {
        window.clearTimeout(timerId);
      }
      subscription?.unsubscribe();
    };
  }, [loadProfile]);

  const signOut = useCallback(async () => {
    const client = await getSupabaseClient();
    if (!client) return;
    await client.auth.signOut();
    setSession(null);
    setProfile(null);
  }, []);

  const value = {
    isConfigured: isSupabaseConfigured,
    session,
    user: session?.user || null,
    // True for a signed-in visitor, including the moment before the session has been read.
    signedIn: Boolean(session) || (loading && storedSession),
    profile,
    isAdmin: profile?.role === 'admin',
    loading,
    authError,
    refreshProfile,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
