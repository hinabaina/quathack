-- Apply after 20261223_telegram_bot.sql. Only the service role handles private chat state.
begin;

create table if not exists public.telegram_auth_challenges (
  telegram_id bigint primary key references public.telegram_links(telegram_id) on delete cascade,
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  challenge_id uuid not null default gen_random_uuid(),
  expires_at timestamptz not null
);

-- Keep failure history across restarts and changes of Telegram identity. Never store the input.
create table if not exists public.telegram_auth_failures (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  failed_at timestamptz not null default clock_timestamp(),
  blocked_until timestamptz
);
create index if not exists telegram_auth_failure_time on public.telegram_auth_failures(profile_id,failed_at);
alter table public.telegram_auth_challenges enable row level security;
alter table public.telegram_auth_failures enable row level security;
revoke all on public.telegram_auth_challenges, public.telegram_auth_failures from public, anon, authenticated;
grant select, insert, update, delete on public.telegram_auth_challenges, public.telegram_auth_failures to service_role;

create or replace function public.telegram_profile_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.role not in ('participant','captain') then
    delete from public.telegram_auth_challenges where profile_id=new.id;
  end if;
  update public.telegram_deliveries d set status='failed' from public.telegram_links l
    where l.profile_id=new.id and d.telegram_id=l.telegram_id and d.status='pending'
      and (new.role not in ('participant','captain') or (l.method='phone' and new.phone is distinct from old.phone));
  if new.phone is distinct from old.phone then
    delete from public.telegram_links where profile_id=new.id and method='phone';
  end if;
  return new;
end $$;

drop trigger if exists trg_telegram_profile_changed on public.profiles;
create trigger trg_telegram_profile_changed after update on public.profiles
  for each row when (old.phone is distinct from new.phone or old.role is distinct from new.role)
  execute function public.telegram_profile_changed();

-- Preserve the original binding RPC's boolean/ambiguous contract and one-use code checks.
create or replace function public.telegram_connect(p_id bigint, p_method text, p_value text)
returns text language plpgsql security definer set search_path = '' as $$
declare linked boolean;
begin
  linked := public.telegram_bind(p_id,p_method,p_value);
  if linked then return 'linked'; end if;
  if linked is null then return 'ambiguous'; end if;
  if exists (
    select from public.profiles p where p.role not in ('participant','captain') and (
      (p_method='phone' and p.phone=p_value) or
      (p_method='username' and lower(p.telegram)=lower(p_value)) or
      (p_method='code' and exists (select from public.telegram_codes c where c.profile_id=p.id
        and c.code_hash=extensions.digest(p_value,'sha256') and c.expires_at>clock_timestamp()))
    )
  ) then return 'organizer'; end if;
  return 'denied';
end $$;

-- Do not return the name, role on the team, payment status or any team details for a handle.
create or replace function public.telegram_account(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  update public.telegram_links set blocked=false where telegram_id=p_id and blocked;
  select case
    when p.role not in ('participant','captain') then jsonb_build_object('organizer',true)
    when l.method='username' then jsonb_build_object('method',l.method)
    else jsonb_build_object('method',l.method,'name',p.full_name,'captain',t.captain_id=p.id,'team',t.name,
      'challenge',c.challenge_id, 'code',t.join_code,
      'notice',case when t.captain_id=p.id then t.admin_notice end,
      'fee',case when not public.team_fee_required(t.id) then 'free' else coalesce(
        (select status from public.payments where team_id=t.id order by created_at desc limit 1),'unpaid') end,
      'members',(select jsonb_agg(m.full_name order by m.full_name) from public.team_members tm
        join public.profiles m on m.id=tm.profile_id where tm.team_id=t.id),
      'expected',(select jsonb_agg(full_name order by position) from public.team_expected_members where team_id=t.id))
    end
  into result from public.telegram_links l join public.profiles p on p.id=l.profile_id
    left join public.telegram_auth_challenges c on c.telegram_id=l.telegram_id and c.profile_id=p.id
    left join public.team_members mine on mine.profile_id=p.id left join public.teams t on t.id=mine.team_id
    where l.telegram_id=p_id;
  return result;
end $$;

-- Replace the old single-argument password grant. It can only start a challenge.
create or replace function public.telegram_password(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  select p.id into uid from public.telegram_links l join public.profiles p on p.id=l.profile_id
    where l.telegram_id=p_id and l.method in ('code','phone') and p.role in ('participant','captain')
    for update of p,l;
  if not found then return null; end if;
  if exists (select from public.telegram_auth_failures where profile_id=uid and blocked_until>clock_timestamp()) then
    return jsonb_build_object('status','locked');
  end if;
  insert into public.telegram_auth_challenges(telegram_id,profile_id,expires_at)
    values(p_id,uid,clock_timestamp()+interval '10 minutes')
    on conflict (telegram_id) do update set challenge_id=excluded.challenge_id, expires_at=excluded.expires_at;
  return jsonb_build_object('status','challenge');
end $$;

create or replace function public.telegram_verify_email(p_id bigint, p_challenge uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  participant_name text;
  login text;
  deadline timestamptz;
  checked_at timestamptz;
  lock_now boolean;
begin
  -- Serialize both rolling limits per profile. Recheck ownership and eligibility on redemption.
  select p.id,p.full_name into uid,participant_name
    from public.profiles p join public.telegram_links l on l.profile_id=p.id
    where l.telegram_id=p_id and l.method in ('code','phone') and p.role in ('participant','captain')
    for update of p,l;
  if not found then return null; end if;
  if exists (select from public.telegram_auth_failures where profile_id=uid and blocked_until>clock_timestamp()) then
    return jsonb_build_object('status','locked');
  end if;
  select expires_at into deadline from public.telegram_auth_challenges
    where telegram_id=p_id and profile_id=uid and challenge_id=p_challenge for update;
  if not found then return jsonb_build_object('status','expired'); end if;
  checked_at := clock_timestamp();
  if deadline<=checked_at then
    delete from public.telegram_auth_challenges where telegram_id=p_id;
    return jsonb_build_object('status','expired');
  end if;

  select email into login from auth.users where id=uid and email_confirmed_at is not null
    and lower(email)=lower(btrim(p_email)) and btrim(p_email)<>'';
  if login is null then
    delete from public.telegram_auth_failures where profile_id=uid and failed_at<=checked_at-interval '24 hours';
    select count(*)>=4 into lock_now from public.telegram_auth_failures where profile_id=uid;
    insert into public.telegram_auth_failures(profile_id,failed_at,blocked_until)
      values(uid,checked_at,case when lock_now then checked_at+interval '24 hours' end);
    if lock_now then
      delete from public.telegram_auth_challenges where telegram_id=p_id;
      -- Only the transaction crossing the threshold asks the bot to alert the group.
      return jsonb_build_object('status','locked','notify',participant_name);
    end if;
    return jsonb_build_object('status','mismatch');
  end if;

  delete from public.telegram_auth_challenges where telegram_id=p_id;
  delete from public.telegram_password_requests where profile_id=uid and requested_at<=checked_at-interval '24 hours';
  if (select count(*) from public.telegram_password_requests where profile_id=uid)>=3 then
    return jsonb_build_object('status','limited');
  end if;
  insert into public.telegram_password_requests(profile_id) values(uid);
  return jsonb_build_object('status','verified','id',uid,'email',login);
end $$;

-- A targeted announcement could itself reveal captain or payment status.
update public.telegram_deliveries d set status='failed'
  from public.telegram_announcements a, public.telegram_links l join public.profiles p on p.id=l.profile_id
  where d.announcement_id=a.id and d.telegram_id=l.telegram_id and d.status='pending'
    and (p.role not in ('participant','captain') or (l.method='username' and a.audience<>'all'));

create or replace function public.admin_create_announcement(p_text text, p_audience text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_text !~ '[^[:space:]]' then raise exception 'invalid_text'; end if;
  insert into public.telegram_announcements(author,body,audience)
    values(auth.uid(),p_text,p_audience) returning id into aid;
  insert into public.telegram_deliveries(announcement_id,telegram_id)
    select aid,l.telegram_id from public.telegram_links l join public.profiles p on p.id=l.profile_id
    left join public.team_members m on m.profile_id=p.id left join public.teams t on t.id=m.team_id
    where not l.blocked and p.role in ('participant','captain') and (l.method<>'username' or p_audience='all') and (
      p_audience='all' or (p_audience='captains' and t.captain_id=p.id)
      or (p_audience='unpaid' and public.team_fee_required(t.id)
        and not exists (select from public.payments where team_id=t.id and status='confirmed')));
  return aid;
end $$;

revoke all on function public.telegram_profile_changed(), public.telegram_connect(bigint,text,text),
  public.telegram_password(bigint), public.telegram_verify_email(bigint,uuid,text), public.telegram_account(bigint)
  from public, anon, authenticated;
grant execute on function public.telegram_connect(bigint,text,text), public.telegram_password(bigint),
  public.telegram_verify_email(bigint,uuid,text), public.telegram_account(bigint) to service_role;
notify pgrst, 'reload schema';
commit;
