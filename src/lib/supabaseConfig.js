const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(
  supabaseUrl
  && supabaseAnonKey
  && !supabaseUrl.includes('YOUR_PROJECT_ID')
  && !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY'),
);

export { supabaseUrl, supabaseAnonKey };
