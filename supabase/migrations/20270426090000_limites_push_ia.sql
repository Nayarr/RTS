-- =============================================================================
-- Limites des notifications push et des demandes à l'assistant
--
--   1. Un abonnement push ne vise qu'un service de push connu (Google, Mozilla, Apple, Microsoft),
--      dix appareils par compte au plus, et s'enregistre seulement par register_push_subscription.
--   2. Les limites par personne (questions à l'agent, diagnostic, lecture de photos, point du jour)
--      et le plafond d'e-mails par jour sont réservés AVANT l'appel payant, sous verrou : des
--      demandes simultanées ne dépassent plus la limite.
-- =============================================================================

-- ---------------------------------------------------------------- Notifications push
-- Même liste que supabase/functions/_shared/push.ts (contrôlée aussi à l'envoi).
create or replace function public.is_push_service(p_endpoint text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_endpoint ~ ('^https://('
    || 'fcm\.googleapis\.com|android\.googleapis\.com|jmt17\.google\.com'
    || '|([a-z0-9-]+\.)*push\.services\.mozilla\.com'
    || '|([a-z0-9-]+\.)*push\.apple\.com'
    || '|([a-z0-9-]+\.)*notify\.windows\.com'
    || ')/'), false);
$$;
comment on function public.is_push_service(text) is
  'Adresse d''un service de notifications des navigateurs (Google, Mozilla, Apple, Microsoft).';
revoke execute on function public.is_push_service(text) from public, anon, authenticated;

create or replace function public.register_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max constant integer := 10;
begin
  if auth.uid() is null or public.current_app_role() is null then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if not public.is_push_service(p_endpoint) or length(p_endpoint) > 2000
     or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = ''
     or length(p_p256dh) > 200 or length(p_auth) > 100 then
    raise exception 'Abonnement aux notifications invalide' using errcode = '22023';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth_key, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 200));
  -- Dix appareils par compte : les moins utilisés laissent la place au nouveau
  delete from public.push_subscriptions s
   where s.profile_id = auth.uid()
     and s.endpoint <> p_endpoint
     and s.id not in (
       select k.id from public.push_subscriptions k
        where k.profile_id = auth.uid() and k.endpoint <> p_endpoint
        order by coalesce(k.last_used_at, k.created_at) desc, k.id
        limit v_max - 1);
end;
$$;

-- L'appli lit et retire ses abonnements (déconnexion) ; elle ne les écrit que par la fonction.
revoke insert, update on public.push_subscriptions from authenticated;

-- ---------------------------------------------------------------- Demandes comptées avant l'appel
create table public.usage_reservations (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('agent', 'briefing', 'diagnostic', 'label_read', 'mail')),
  profile_id uuid references public.profiles (id) on delete cascade,
  quantity   integer not null default 1 check (quantity > 0),
  created_at timestamptz not null default now()
);
create index usage_reservations_kind_idx on public.usage_reservations (kind, profile_id, created_at);
create index usage_reservations_profile_idx on public.usage_reservations (profile_id);
comment on table public.usage_reservations is
  'Demandes payantes réservées avant l''appel (assistant, e-mails) : limites par 24 h, gardées 2 jours.';
alter table public.usage_reservations enable row level security;
revoke all on public.usage_reservations from public, anon, authenticated;
grant select on public.usage_reservations to authenticated;
create policy usage_reservations_select on public.usage_reservations for select to authenticated
  using ((select public.is_direction()));

-- Réserve une demande d'une personne ; null si sa limite sur 24 h est atteinte. Appelée par les Edge
-- Functions (clé de service), qui rendent la réservation si le service n'a pas répondu.
create or replace function public.reserve_usage(p_kind text, p_profile_id uuid, p_limit integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_profile_id is null or p_limit is null then
    raise exception 'Réservation invalide' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('usage:' || p_kind || ':' || p_profile_id, 0));
  delete from public.usage_reservations
   where kind = p_kind and profile_id = p_profile_id and created_at < now() - interval '2 days';
  if (select count(*) from public.usage_reservations
       where kind = p_kind and profile_id = p_profile_id
         and created_at > now() - interval '24 hours') >= p_limit then
    return null;
  end if;
  insert into public.usage_reservations (kind, profile_id) values (p_kind, p_profile_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- Réserve des e-mails du plafond de l'atelier sur 24 h : déjà envoyés (email_deliveries) plus envois
-- en cours. Null si le plafond serait dépassé. La réservation est rendue une fois l'envoi noté ; un
-- envoi interrompu la libère au bout de 10 minutes.
create or replace function public.reserve_emails(p_count integer, p_limit integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_count is null or p_count <= 0 or p_limit is null then
    raise exception 'Réservation invalide' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('usage:mail', 0));
  delete from public.usage_reservations
   where kind = 'mail' and created_at < now() - interval '10 minutes';
  if (select count(*) from public.email_deliveries where sent_at > now() - interval '24 hours')
     + coalesce((select sum(quantity) from public.usage_reservations where kind = 'mail'), 0)
     + p_count > p_limit then
    return null;
  end if;
  insert into public.usage_reservations (kind, quantity) values ('mail', p_count) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.release_usage(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.usage_reservations where id = p_id;
$$;

revoke execute on function
  public.reserve_usage(text, uuid, integer),
  public.reserve_emails(integer, integer),
  public.release_usage(uuid)
from public, anon, authenticated;
grant execute on function
  public.reserve_usage(text, uuid, integer),
  public.reserve_emails(integer, integer),
  public.release_usage(uuid)
to service_role;

-- Demandes déjà faites aujourd'hui reprises : la limite ne repart pas de zéro à la mise en production.
insert into public.usage_reservations (kind, profile_id, created_at)
select 'agent', t.profile_id, t.created_at from public.agent_turns t
 where t.profile_id is not null and t.created_at > now() - interval '24 hours'
union all
select 'diagnostic', d.profile_id, d.created_at from public.diagnostic_requests d
 where d.profile_id is not null and d.created_at > now() - interval '24 hours';
