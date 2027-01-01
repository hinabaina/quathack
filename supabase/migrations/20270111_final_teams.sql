-- What a finalist team does before the final: answers whether it comes and sends the presentation.
--   * one row per invited team with its own deadlines: a team invited later in place of another one gets its own;
--   * any member of the team answers and sends the link, as with the submission of the online stage;
--   * nobody reads the table through the API: my_final returns only the caller's own team, admin_finals is for admins.
-- Rows are added by the organizers together with teams.status = 'finalist'.
-- Idempotent; runs after 20270110_team_results.sql.
begin;

create table if not exists public.final_teams (
  team_id uuid primary key references public.teams(id) on delete cascade,
  answer_until timestamptz not null,
  presentation_until timestamptz not null,
  -- null: no answer yet
  attending boolean,
  answered_by uuid references public.profiles(id) on delete set null,
  answered_at timestamptz,
  presentation_url text check (presentation_url ~ '^https://[^[:space:]]+$' and char_length(presentation_url) <= 2000),
  presentation_by uuid references public.profiles(id) on delete set null,
  presentation_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.final_teams enable row level security;
revoke all on public.final_teams from public, anon, authenticated;

drop trigger if exists trg_zz_history on public.final_teams;
create trigger trg_zz_history after insert or update or delete on public.final_teams
  for each row execute function public.log_change();

-- The final of the caller's team; null when the team is not a finalist.
create or replace function public.my_final()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  return (
    select jsonb_build_object(
      'attending', f.attending,
      'answer_until', f.answer_until,
      'answer_open', now() < f.answer_until,
      'presentation_url', f.presentation_url,
      'presentation_at', f.presentation_at,
      'presentation_until', f.presentation_until,
      'presentation_open', now() < f.presentation_until,
      'repo_url', (select s.repo_url from public.submissions s where s.team_id = t.id)
    )
    from public.final_teams f
    join public.teams t on t.id = f.team_id and t.status = 'finalist'
    join public.team_members m on m.team_id = f.team_id and m.profile_id = auth.uid()
  );
end;
$$;

create or replace function public.answer_final(p_attending boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_attending is null then
    raise exception 'not_eligible';
  end if;
  update public.final_teams f
  set attending = p_attending, answered_by = auth.uid(), answered_at = now(), updated_at = now()
  where now() < f.answer_until
    and exists (
      select 1 from public.teams t join public.team_members m on m.team_id = t.id
      where t.id = f.team_id and t.status = 'finalist' and m.profile_id = auth.uid()
    );
  if not found then
    raise exception 'not_eligible';
  end if;
  return public.my_final();
end;
$$;

create or replace function public.send_final_presentation(p_url text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_url is null or p_url !~ '^https://[^[:space:]]+$' or char_length(p_url) > 2000 then
    raise exception 'invalid_url';
  end if;
  update public.final_teams f
  set presentation_url = p_url, presentation_by = auth.uid(), presentation_at = now(), updated_at = now()
  where now() < f.presentation_until and f.attending
    and exists (
      select 1 from public.teams t join public.team_members m on m.team_id = t.id
      where t.id = f.team_id and t.status = 'finalist' and m.profile_id = auth.uid()
    );
  if not found then
    raise exception 'not_eligible';
  end if;
  return public.my_final();
end;
$$;

create or replace function public.admin_finals()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'team_id', t.id, 'name', t.name, 'case_id', t.case_id, 'status', t.status, 'place', r.place,
      'captain', c.full_name, 'phone', c.phone,
      'attending', f.attending, 'answer_until', f.answer_until, 'answered_at', f.answered_at, 'answered_by', a.full_name,
      'presentation_url', f.presentation_url, 'presentation_at', f.presentation_at,
      'repo_url', s.repo_url
    ) order by t.case_id, r.place nulls last, t.name)
    from public.final_teams f
    join public.teams t on t.id = f.team_id
    left join public.team_results r on r.team_id = t.id and r.round = 'online'
    left join public.profiles c on c.id = t.captain_id
    left join public.profiles a on a.id = f.answered_by
    left join public.submissions s on s.team_id = t.id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.my_final() from public, anon;
revoke all on function public.answer_final(boolean) from public, anon;
revoke all on function public.send_final_presentation(text) from public, anon;
revoke all on function public.admin_finals() from public, anon;
grant execute on function public.my_final() to authenticated;
grant execute on function public.answer_final(boolean) to authenticated;
grant execute on function public.send_final_presentation(text) to authenticated;
grant execute on function public.admin_finals() to authenticated;

notify pgrst, 'reload schema';
commit;
