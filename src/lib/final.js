import { rpc } from './community';
import { supabase } from './supabase';

// RPCs from supabase/migrations/20270111_final_teams.sql.
export const myFinal = () => supabase.rpc('my_final');
export const answerFinal = (attending) => supabase.rpc('answer_final', { p_attending: attending });
export const sendFinalPresentation = (url) => supabase.rpc('send_final_presentation', { p_url: url });
export const adminFinals = () => supabase.rpc('admin_finals');

// Line-ups of finalist teams, supabase/migrations/20270113_final_rosters.sql. Errors have the codes of lib/community.
export const finalRostersUntil = () => rpc('final_rosters_until', {});
export const transferCaptain = (profileId) => rpc('transfer_captain', { p_profile_id: profileId });

export const FINAL_MAP_URL = 'https://2gis.kz/aktobe/search/' + encodeURIComponent('Мангилик Ел 8');

/** The link as the database accepts it (lower-case https://), or null when it is not a link. */
export function presentationLink(value) {
  const url = String(value || '').trim().replace(/^https:\/\//i, 'https://');
  return url.length <= 2000 && /^https:\/\/[^\s/$.?#][^\s]*\.[^\s]+$/.test(url) ? url : null;
}
