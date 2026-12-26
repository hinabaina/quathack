import { createClient } from '@supabase/supabase-js';
import { createAuthStorage } from './authStorage';
import { isSupabaseConfigured, supabaseAnonKey, supabaseUrl } from './supabaseConfig';

export { isSupabaseConfigured };

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        storage: createAuthStorage(),
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
