-- Certificates in the cabinet.
--   * who gets one: every member of a team with a published online result; finalists get the finalist certificate;
--   * the name is the one in the profile; words typed only in lower or only in upper case are capitalized;
--   * the PDF is made by the Edge Function "certificate". Its templates carry a signature and a stamp, so they stay
--     in a private bucket without policies: only the service role reads it, people get short signed links to their own PDF.
-- Idempotent; runs after 20270111_final_teams.sql.
begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('certificates', 'certificates', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- { kind: 'finalist' | 'participant', name } or null when the person gets no certificate.
create or replace function public.certificate_for(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'kind', case when t.status = 'finalist' then 'finalist' else 'participant' end,
    'name', (
      select string_agg(
        case when w = lower(w) or (w = upper(w) and char_length(w) > 2) then initcap(w) else w end, ' ' order by n)
      from regexp_split_to_table(btrim(normalize(p.full_name, NFC)), '\s+') with ordinality as words(w, n)
    )
  )
  from public.profiles p
  join public.team_members m on m.profile_id = p.id
  join public.teams t on t.id = m.team_id
  join public.team_results r on r.team_id = t.id and r.round = 'online'
  join public.judging_settings s on s.round = 'online' and s.results_published
  where p.id = p_user_id and btrim(p.full_name) <> '';
$$;

create or replace function public.my_certificate()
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
  return public.certificate_for(auth.uid());
end;
$$;

revoke all on function public.certificate_for(uuid) from public, anon, authenticated;
revoke all on function public.my_certificate() from public, anon;
grant execute on function public.certificate_for(uuid) to service_role;
grant execute on function public.my_certificate() to authenticated;

notify pgrst, 'reload schema';
commit;
