-- Opt-in only: no migration backfill, no sends, no external calls.
create schema if not exists retention_private;
revoke all on schema retention_private from public, anon, authenticated;

create table public.retention_email_preferences (
  user_id uuid primary key references public.users(id) on delete cascade,
  enabled boolean not null default false,
  email_at_consent text,
  consent_at timestamptz,
  consent_version integer not null default 2,
  last_seen_at timestamptz,
  opted_out_at timestamptz,
  constraint retention_consent_required check (not enabled or (consent_at is not null and email_at_consent is not null))
);
create table public.retention_email_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('welcome','inactive_7','inactive_21')),
  episode timestamptz not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz not null default now(),
  status text not null default 'claimed' check (status in ('claimed','accepted','failed','unknown')),
  provider_id text,
  unique (user_id, kind, episode)
);
create index retention_events_claimed_at on public.retention_email_events(claimed_at);
create index retention_events_user_claimed on public.retention_email_events(user_id, claimed_at desc);
alter table public.retention_email_preferences enable row level security;
alter table public.retention_email_events enable row level security;
-- No client table access. All entry points below expose only what their caller needs.
revoke all on public.retention_email_preferences,public.retention_email_events from public, anon, authenticated,service_role;

-- The authenticated owner can inspect or explicitly change their own preference.
-- Definer required to validate email confirmation directly in auth.users; no arbitrary IDs.
create function public.retention_email_preference(p_enabled boolean default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_email text;
begin
  if v_user is null then return false; end if;
  if p_enabled is false then
    update public.retention_email_preferences set enabled=false,opted_out_at=now() where user_id=v_user;
    return false;
  end if;
  select lower(trim(u.email)) into v_email from auth.users u
    where u.id=v_user and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
    and exists (select 1 from public.businesses b
      join public.business_users bu on bu.business_id=b.id and bu.user_id=v_user and bu.role='admin'
      where b.owner_id=v_user);
  if v_email is null or v_email='' then return false; end if;
  if p_enabled is true then
    insert into public.retention_email_preferences(user_id,enabled,email_at_consent,consent_at,last_seen_at)
    values(v_user,true,v_email,now(),now())
    on conflict (user_id) do update
    set enabled=true,email_at_consent=excluded.email_at_consent,
      consent_at=case when retention_email_preferences.enabled and retention_email_preferences.email_at_consent=v_email
        then retention_email_preferences.consent_at else now() end,
      consent_version=2,last_seen_at=now(),opted_out_at=null;
    return true;
  end if;
  return exists (select 1 from public.retention_email_preferences p
    where p.user_id=v_user and p.enabled and p.email_at_consent=v_email);
end; $$;
revoke execute on function public.retention_email_preference(boolean) from public, anon, service_role;
grant execute on function public.retention_email_preference(boolean) to authenticated;

-- A visible dashboard visit updates only an already opted-in owner; max once per 30 minutes.
create function public.retention_email_touch()
returns void language sql security definer set search_path = '' as $$
 update public.retention_email_preferences p set last_seen_at=now()
 from auth.users u
 where p.user_id=auth.uid() and u.id=p.user_id and u.email_confirmed_at is not null
   and p.enabled and p.email_at_consent=lower(trim(u.email))
   and (p.last_seen_at is null or p.last_seen_at<now()-interval '30 minutes');
$$;
revoke execute on function public.retention_email_touch() from public, anon, service_role;
grant execute on function public.retention_email_touch() to authenticated;

-- Internal helper runs only via narrowly granted service-role RPCs. Real operations across
-- the business, visible dashboard use and Auth sign-ins all cancel stale sequences.
create function retention_private.due()
returns table(user_id uuid,email text,kind text,episode timestamptz)
language sql stable set search_path = '' as $$
with opted as (
 select p.user_id, p.consent_at, p.last_seen_at, lower(trim(u.email)) as email,
        u.last_sign_in_at, b.id as business_id, b.created_at as onboarded_at
 from public.retention_email_preferences p
 join auth.users u on u.id=p.user_id
 join public.businesses b on b.owner_id=p.user_id
 join public.business_users bu on bu.business_id=b.id and bu.user_id=p.user_id and bu.role='admin'
 where p.enabled and p.consent_at is not null and p.email_at_consent=lower(trim(u.email))
   and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
   and u.email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
   and lower(u.email) !~ '(^|[+._-])(qa|test|teste|demo|sandbox)([+._@-]|$)'
   and lower(u.email) !~ '@(example\.(com|invalid|org|net)|resend\.dev|localhost)$'
   and lower(b.name) !~ '(^|[[:space:]_-])(qa|test|teste|demo|sandbox)([[:space:]_-]|$)'
   and (select count(*) from public.businesses b2 where b2.owner_id=p.user_id)=1
   and (select count(*) from public.subscriptions s
        where s.business_id=b.id and s.status='active' and s.current_period_end>now())=1
), activity as (
 select o.*, greatest(
   (select max(s.created_at) from public.sales s where s.business_id=o.business_id),
   (select max(x.created_at) from public.stock_movements x where x.business_id=o.business_id),
   (select max(x.created_at) from public.debt_payments x where x.business_id=o.business_id),
   (select max(x.created_at) from public.expenses x where x.business_id=o.business_id),
   (select max(greatest(x.created_at,x.updated_at)) from public.products x where x.business_id=o.business_id),
   (select max(greatest(x.created_at,x.updated_at)) from public.customers x where x.business_id=o.business_id)
 ) as last_operation from opted o
), epochs as (
 select a.*,greatest(a.consent_at,a.last_seen_at,a.last_sign_in_at,a.onboarded_at,a.last_operation) as last_activity
 from activity a
), proposed as (
 select e.user_id,e.email,'welcome'::text as kind,e.onboarded_at as episode
 from epochs e where e.consent_at between e.onboarded_at and e.onboarded_at + interval '24 hours'
     and now() < e.onboarded_at + interval '48 hours'
 union all
 select e.user_id,e.email,'inactive_7',e.last_activity from epochs e
 where e.last_operation is not null and e.last_activity <= now()-interval '7 days'
   and e.last_activity > now()-interval '21 days'
 union all
 select e.user_id,e.email,'inactive_21',e.last_activity from epochs e
 where e.last_operation is not null and e.last_activity <= now()-interval '21 days'
   and e.last_activity > now()-interval '35 days'
   and exists (select 1 from public.retention_email_events s
     where s.user_id=e.user_id and s.kind='inactive_7' and s.episode=e.last_activity and s.status='accepted')
)
select d.user_id,d.email,d.kind,d.episode from proposed d
where not exists(select 1 from public.retention_email_events h
    where h.user_id=d.user_id and h.kind=d.kind and h.episode=d.episode)
  and not exists(select 1 from public.retention_email_events h
    where h.user_id=d.user_id and h.claimed_at>now()-interval '6 days')
order by case d.kind when 'welcome' then 1 when 'inactive_7' then 2 else 3 end,d.episode,d.user_id;
$$;
revoke all on function retention_private.due() from public,anon,authenticated,service_role;

-- Only the server cron can get candidates. Dry-run returns counts to the caller, not identities.
create function public.retention_email_due()
returns table(user_id uuid,email text,kind text,episode timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'unauthorized'; end if;
 return query select d.user_id,d.email,d.kind,d.episode from retention_private.due() d where d.kind='welcome' limit 50;
end; $$;
revoke execute on function public.retention_email_due() from public,anon,authenticated;
grant execute on function public.retention_email_due() to service_role;

-- Dry-run returns aggregate eligibility only; no addresses leave the database.
create function public.retention_email_due_counts()
returns table(kind text,eligible integer) language plpgsql security definer set search_path = '' as $$
begin
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'unauthorized'; end if;
 return query select d.kind,count(*)::int from retention_private.due() d where d.kind='welcome' group by d.kind;
end; $$;
revoke execute on function public.retention_email_due_counts() from public,anon,authenticated;
grant execute on function public.retention_email_due_counts() to service_role;

-- Claim immediately before calling the provider: eligibility and consent are rechecked,
-- and durable uniqueness survives retries after Resend's 24-hour idempotency window.
create function public.retention_email_claim(p_user uuid,p_email text,p_kind text,p_episode timestamptz,p_token_hash text)
returns table(id uuid,email text) language plpgsql security definer set search_path = '' as $$
begin
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'unauthorized'; end if;
 if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then return; end if;
 if p_kind is distinct from 'welcome' then return; end if;
 perform pg_advisory_xact_lock(hashtext('contacerta_retention_email_claim'));
 perform 1 from public.retention_email_preferences p where p.user_id=p_user for update;
 if (select count(*) from public.retention_email_events e where e.claimed_at>now()-interval '24 hours')>=5
    or (select count(*) from public.retention_email_events e where e.claimed_at >=
      (date_trunc('month',now() at time zone 'Africa/Maputo') at time zone 'Africa/Maputo'))>=100
 then return; end if;
 return query
 with candidate as (select d.user_id,d.email,d.kind,d.episode from retention_private.due() d
   where d.user_id=p_user and d.email=p_email and d.kind=p_kind and d.episode=p_episode limit 1),
 inserted as (insert into public.retention_email_events(user_id,kind,episode,token_hash)
   select c.user_id,c.kind,c.episode,p_token_hash from candidate c
   on conflict (user_id,kind,episode) do nothing returning retention_email_events.id)
 select i.id,c.email from inserted i cross join candidate c;
end; $$;
revoke execute on function public.retention_email_claim(uuid,text,text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.retention_email_claim(uuid,text,text,timestamptz,text) to service_role;

create function public.retention_email_finish(p_id uuid,p_status text,p_provider_id text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'unauthorized'; end if;
 if p_status not in ('accepted','failed','unknown') then raise exception 'invalid status'; end if;
 update public.retention_email_events set status=p_status,provider_id=p_provider_id
 where id=p_id and status='claimed';
end; $$;
revoke execute on function public.retention_email_finish(uuid,text,text) from public,anon,authenticated;
grant execute on function public.retention_email_finish(uuid,text,text) to service_role;

-- A random 256-bit capability is carried by the email; only its hash is stored.
-- Never write to Resend's team-wide suppression list (which would block OTP).
create function public.retention_email_unsubscribe(p_token_hash text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'unauthorized'; end if;
 if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then return; end if;
 update public.retention_email_preferences p set enabled=false,opted_out_at=now()
 from public.retention_email_events e
 where e.token_hash=p_token_hash and e.user_id=p.user_id and p.enabled;
end; $$;
revoke execute on function public.retention_email_unsubscribe(text) from public,anon,authenticated;
grant execute on function public.retention_email_unsubscribe(text) to service_role;
