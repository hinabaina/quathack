import { useCallback, useEffect, useRef, useState } from 'react';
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

// A password recovery link opens the site with "#access_token=…&type=recovery". supabase-js reports it
// as PASSWORD_RECOVERY while it initializes, before this provider subscribes, so the fragment is read
// on the first render, before the client removes it from the address bar.
function hasRecoveryFragment() {
  try {
    return /(?:^#|&)type=recovery(?:&|$)/.test(window.location.hash);
  } catch {
    return false;
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [authError, setAuthError] = useState(null);
  const [storedSession] = useState(() => isSupabaseConfigured && typeof window !== 'undefined' && hasStoredSession());
  const [passwordRecovery, setPasswordRecovery] = useState(
    () => isSupabaseConfigured && typeof window !== 'undefined' && hasRecoveryFragment(),
  );
  // Id of the signed-in user and a counter of profile requests: a response is applied only when it
  // belongs to the current user and no newer request has started (account switches, token refreshes).
  const userIdRef = useRef(null);
  const requestRef = useRef(0);

  const applySession = useCallback((nextSession) => {
    const nextId = nextSession?.user?.id || null;
    if (userIdRef.current !== nextId) {
      userIdRef.current = nextId;
      requestRef.current += 1;
      setProfile(null);
    }
    setSession(nextSession);
  }, []);

  const loadProfile = useCallback(async (userId, clientOverride = null) => {
    const request = ++requestRef.current;
    const client = clientOverride || (await getSupabaseClient());
    if (!client || !userId) {
      if (request === requestRef.current) setProfile(null);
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

    // The account changed while the request was running: the data belongs to someone else.
    if (userIdRef.current !== userId) return null;
    const isLatest = request === requestRef.current;

    if (error) {
      if (isLatest) setAuthError(error.message);
      return null;
    }

    if (isLatest) {
      setAuthError(null);
      setProfile(data || null);
    }
    return data || null;
  }, []);

  const refreshProfile = useCallback(async () => {
    const client = await getSupabaseClient();
    const uid = userIdRef.current;
    if (!client || !uid) return null;
    return loadProfile(uid, client);
  }, [loadProfile]);

  const clearPasswordRecovery = useCallback(() => setPasswordRecovery(false), []);

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;

    let active = true;
    let subscription = null;
    let checkSession = null;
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
          applySession(nextSession);
          if (nextSession?.user?.id) {
            await loadProfile(nextSession.user.id, client);
          }
          if (active) setLoading(false);
        }

        const { data: sub } = client.auth.onAuthStateChange((event, nextSession) => {
          if (!active) return;
          if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
          applySession(nextSession);
          if (nextSession?.user?.id) {
            loadProfile(nextSession.user.id, client);
          }
        });
        subscription = sub?.subscription || null;

        // Back on the page after a while: if the session is gone, show it instead of failing requests.
        checkSession = async () => {
          if (document.visibilityState !== 'visible' || !userIdRef.current) return;
          const { data: now, error: checkError } = await client.auth.getSession();
          if (active && !checkError && !now?.session) applySession(null);
        };
        document.addEventListener('visibilitychange', checkSession);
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
      if (checkSession) document.removeEventListener('visibilitychange', checkSession);
    };
  }, [applySession, loadProfile]);

  const signOut = useCallback(async () => {
    const client = await getSupabaseClient();
    if (!client) return;
    await client.auth.signOut();
    applySession(null);
  }, [applySession]);

  const user = session?.user || null;
  // Personal fields are shown only from the profile row of the signed-in account.
  const ownProfile = profile && user && profile.id === user.id ? profile : null;

  const value = {
    isConfigured: isSupabaseConfigured,
    session,
    user,
    // True for a signed-in visitor, including the moment before the session has been read.
    signedIn: Boolean(session) || (loading && storedSession),
    profile: ownProfile,
    isAdmin: ownProfile?.role === 'admin',
    loading,
    authError,
    refreshProfile,
    signOut,
    // True after a password recovery link was opened, until a new password is saved.
    passwordRecovery,
    clearPasswordRecovery,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
