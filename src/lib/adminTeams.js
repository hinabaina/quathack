import { supabase } from './supabase';

// Admin-only RPCs from supabase/migrations/20261231_admin_team_tools.sql.
export const teamRoster = () => supabase.rpc('admin_team_roster');
export const renameTeam = (teamId, name) => supabase.rpc('admin_rename_team', { p_team_id: teamId, p_name: name });
export const removeMember = (teamId, profileId) =>
  supabase.rpc('admin_remove_member', { p_team_id: teamId, p_profile_id: profileId });
export const deleteTeam = (teamId, confirmName) =>
  supabase.rpc('admin_delete_team', { p_team_id: teamId, p_confirm_name: confirmName });
export const messageTeam = (text, audience, teamId) =>
  supabase.rpc('admin_create_announcement', { p_text: text, p_audience: audience, p_team_id: teamId });

// Database error codes raised by these functions (raise exception '<code>').
export const errorCode = (error) =>
  ['invalid_name', 'not_found', 'is_captain', 'name_mismatch', 'has_payment', 'has_submission', 'no_recipients']
    .find((code) => (error?.message || '').includes(code)) || 'generic';
