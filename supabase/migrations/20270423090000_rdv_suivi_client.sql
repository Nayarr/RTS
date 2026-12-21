-- Rendez-vous : le client est toujours prévenu de ce qui change
--   * Créneaux en ligne : un rendez-vous de plusieurs jours occupe chacun de ses jours.
--   * Rendez-vous déplacé après une confirmation ou un rappel : e-mail avec la nouvelle date, puis rappel la
--     veille du nouveau jour.
--   * Demande en ligne refusée, ou restée sans réponse jusqu'à son jour : e-mail avec le lien pour choisir un
--     autre créneau ; le bureau est prévenu des demandes restées sans réponse.
-- Chaque e-mail garde une clé unique dans auto_mail_log : il ne part qu'une fois.

alter table public.appointments
  add column rescheduled_at timestamptz,
  add column declined_at timestamptz;
comment on column public.appointments.rescheduled_at is
  'Dernier déplacement alors que le client avait déjà reçu la date (confirmation ou rappel) : à prévenir.';
comment on column public.appointments.declined_at is
  'Demande en ligne refusée ou restée sans réponse : le client reçoit un lien pour choisir un autre créneau.';

alter table public.auto_mail_log drop constraint auto_mail_log_kind_check;
alter table public.auto_mail_log add constraint auto_mail_log_kind_check check (kind in (
  'appointment_reminder', 'appointment_confirmed', 'appointment_moved', 'appointment_declined',
  'ct', 'tailgate', 'antipollution', 'maintenance', 'rental_end'));

-- ---------------------------------------------------------------------------
-- Suivi des changements
-- ---------------------------------------------------------------------------

create function public.appointments_client_follow_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_migration_context() then
    return new;
  end if;
  if old.status = 'requested' and new.status = 'cancelled' then
    new.declined_at := now();
  elsif old.status = 'planned' and new.status = 'planned'
        and (new.scheduled_date, new.start_time) is distinct from (old.scheduled_date, old.start_time) then
    if old.reminder_sent_at is not null or exists (
         select 1 from public.auto_mail_log l
         where l.appointment_id = old.id and l.sent_at is not null
           and l.kind in ('appointment_confirmed', 'appointment_moved')) then
      new.rescheduled_at := clock_timestamp();
    end if;
    new.reminder_sent_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.appointments_client_follow_up() from public, anon, authenticated;

create trigger appointments_client_follow_up
  before update of status, scheduled_date, start_time on public.appointments
  for each row execute function public.appointments_client_follow_up();

-- Demandes en ligne dont le jour est passé sans réponse : closes, client et bureau prévenus
create function public.expire_booking_requests(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_count integer := 0;
begin
  for r in
    update public.appointments a set status = 'cancelled'
     where a.status = 'requested' and a.scheduled_date < public.paris_date(p_now)
    returning a.id, a.scheduled_date, a.client_id, a.vehicle_id
  loop
    v_count := v_count + 1;
    insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
    select role, 'appointment_requested', 'Demande de rendez-vous restée sans réponse',
           concat_ws(' · ', (select plate from public.vehicles where id = r.vehicle_id),
                     (select name from public.clients where id = r.client_id),
                     'demandé pour le ' || to_char(r.scheduled_date, 'DD/MM/YYYY')),
           '/rendez-vous', 'appointment_expired:' || r.id || ':' || role
    from unnest(array['direction', 'reception']::public.app_role[]) as role
    on conflict (dedupe_key) do nothing;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.expire_booking_requests(timestamptz) from public, anon, authenticated;
grant execute on function public.expire_booking_requests(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Créneaux et e-mails
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.booking_free_slots(p_from date, p_days integer DEFAULT 21)
 RETURNS TABLE(slot_date date, slot_time time without time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with settings as (
    select workday_start, workday_end, lunch_start, lunch_end, friday_lunch_start from public.app_settings
  ),
  capacity as (
    select greatest(count(*), 1) as seats
    from public.technicians where is_active and not exclude_from_planning
  ),
  days as (
    select d::date as day
    from generate_series(p_from, p_from + (p_days - 1), interval '1 day') d
    where extract(isodow from d) between 1 and 5
      and not public.is_public_holiday(d::date)
  ),
  slots as (
    select day, (s.workday_start + make_interval(hours => h))::time as at
    from days, settings s, generate_series(0, 12) h
    where (s.workday_start + make_interval(hours => h + 1))::time <= s.workday_end
  )
  select sl.day, sl.at
  from slots sl, settings s, capacity c
  where not (sl.at < s.lunch_end
             and sl.at + interval '1 hour' > case when extract(isodow from sl.day) = 5 then s.friday_lunch_start else s.lunch_start end)
    and (select count(*) from public.appointments a
         where a.status in ('planned', 'requested')
           -- Rendez-vous de plusieurs jours : chaque jour compte, du début du premier à la fin du dernier
           and sl.day between a.scheduled_date and coalesce(a.end_date, a.scheduled_date)
           and (a.scheduled_date < sl.day or a.start_time < sl.at + interval '1 hour')
           and (coalesce(a.end_date, a.scheduled_date) > sl.day
                or coalesce(a.end_time, a.start_time + interval '1 hour') > sl.at)) < c.seats
  order by sl.day, sl.at;
$function$;

CREATE OR REPLACE FUNCTION public.prepare_auto_mails(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := public.paris_date(p_now);
  v_hour integer := extract(hour from p_now at time zone 'Europe/Paris');
  v_items jsonb := '[]'::jsonb;
  r record;
begin
  -- Confirmations des rendez-vous demandés en ligne
  if v_hour between 7 and 20 then
    for r in
      select a.id, a.scheduled_date, a.start_time, a.reason, c.id as client_id, c.name as client_name, c.email,
             v.id as vehicle_id, v.plate
      from public.booking_links bl
      join public.appointments a on a.id = bl.appointment_id and a.status = 'planned' and a.scheduled_date >= v_today
      join public.clients c on c.id = a.client_id
      left join public.vehicles v on v.id = a.vehicle_id
      where nullif(btrim(c.email), '') is not null
    loop
      v_items := v_items || jsonb_build_object(
        'key', 'appointment_confirmed:' || r.id, 'kind', 'appointment_confirmed', 'to', r.email,
        'client_id', r.client_id, 'vehicle_id', r.vehicle_id, 'appointment_id', r.id,
        'client_name', r.client_name, 'plate', r.plate, 'reason', r.reason,
        'date', r.scheduled_date, 'time', to_char(r.start_time, 'HH24:MI'));
    end loop;
  end if;

  if v_hour between 7 and 20 then
    -- Rendez-vous déplacé alors que le client avait déjà reçu l'ancienne date
    for r in
      select a.id, a.scheduled_date, a.start_time, a.reason, a.rescheduled_at, c.id as client_id, c.name as client_name,
             c.email, v.id as vehicle_id, v.plate
      from public.appointments a
      join public.clients c on c.id = a.client_id
      left join public.vehicles v on v.id = a.vehicle_id
      where a.status = 'planned' and a.rescheduled_at is not null and a.scheduled_date >= v_today
        and nullif(btrim(c.email), '') is not null
    loop
      v_items := v_items || jsonb_build_object(
        'key', 'appointment_moved:' || r.id || ':' || extract(epoch from r.rescheduled_at), 'kind', 'appointment_moved',
        'to', r.email, 'client_id', r.client_id, 'vehicle_id', r.vehicle_id, 'appointment_id', r.id,
        'client_name', r.client_name, 'plate', r.plate, 'reason', r.reason,
        'date', r.scheduled_date, 'time', to_char(r.start_time, 'HH24:MI'));
    end loop;

    -- Demande en ligne refusée ou restée sans réponse : le lien permet de choisir un autre créneau
    for r in
      select a.id, a.scheduled_date, a.start_time, a.reason, c.id as client_id, c.name as client_name, c.email,
             v.id as vehicle_id, v.plate, bl.token
      from public.booking_links bl
      join public.appointments a on a.id = bl.appointment_id and a.status = 'cancelled'
                                and a.declined_at > p_now - interval '3 days' and a.scheduled_date >= v_today - 3
      join public.clients c on c.id = a.client_id
      left join public.vehicles v on v.id = a.vehicle_id
      where nullif(btrim(c.email), '') is not null and bl.expires_at > p_now
    loop
      v_items := v_items || jsonb_build_object(
        'key', 'appointment_declined:' || r.id, 'kind', 'appointment_declined', 'to', r.email,
        'client_id', r.client_id, 'vehicle_id', r.vehicle_id, 'appointment_id', r.id,
        'client_name', r.client_name, 'plate', r.plate, 'reason', r.reason, 'token', r.token,
        'date', r.scheduled_date, 'time', to_char(r.start_time, 'HH24:MI'));
    end loop;
  end if;

  if v_hour between 8 and 18 then
    -- Rappel la veille
    for r in
      select a.id, a.scheduled_date, a.start_time, a.reason, a.rescheduled_at, c.id as client_id, c.name as client_name,
             c.email, v.id as vehicle_id, v.plate
      from public.appointments a
      join public.clients c on c.id = a.client_id
      left join public.vehicles v on v.id = a.vehicle_id
      where a.status = 'planned' and a.scheduled_date = v_today + 1 and a.reminder_sent_at is null
        -- Déplacé : l'e-mail de déplacement part d'abord (à la veille, il tient lieu de rappel)
        and (a.rescheduled_at is null or exists (
          select 1 from public.auto_mail_log l
          where l.key = 'appointment_moved:' || a.id || ':' || extract(epoch from a.rescheduled_at)
            and (l.sent_at is not null or l.attempts >= 3)))
        and nullif(btrim(c.email), '') is not null
    loop
      v_items := v_items || jsonb_build_object(
        'key', 'appointment_reminder:' || r.id || coalesce(':' || extract(epoch from r.rescheduled_at), ''), 'kind', 'appointment_reminder', 'to', r.email,
        'client_id', r.client_id, 'vehicle_id', r.vehicle_id, 'appointment_id', r.id,
        'client_name', r.client_name, 'plate', r.plate, 'reason', r.reason,
        'date', r.scheduled_date, 'time', to_char(r.start_time, 'HH24:MI'));
    end loop;

    -- Échéances : contrôle technique et antipollution dans les 48 h, hayon dans le mois
    for r in
      select v.id as vehicle_id, v.plate, c.id as client_id, c.name as client_name, c.email, d.kind, d.due_date
      from public.vehicles v
      join public.clients c on c.id = v.client_id
      cross join lateral (
        values ('ct', v.ct_due_date), ('tailgate', v.tailgate_due_date), ('antipollution', v.antipollution_due_date)
      ) as d(kind, due_date)
      -- Hayon (mois seulement) : e-mail dès le 1er du mois d'échéance ; les autres 48 h avant
      where ((d.kind <> 'tailgate' and d.due_date between v_today and v_today + 2)
             or (d.kind = 'tailgate' and d.due_date = date_trunc('month', v_today)::date))
        and nullif(btrim(c.email), '') is not null
        and not exists (select 1 from public.appointments a
                        where a.vehicle_id = v.id and a.status in ('planned', 'requested') and a.scheduled_date >= v_today)
        -- Déjà relancé depuis moins de 3 mois (page Échéances, Agent Direction, rappel automatique)
        and not public.deadline_recently_reminded(v.id, d.kind, p_now)
    loop
      v_items := v_items || public.auto_mail_deadline_item(
        r.kind, r.client_id, r.client_name, r.email, r.vehicle_id, r.plate, r.due_date, null);
    end loop;

    -- Entretien des contrats à refaire
    for r in
      select s.contract_id, s.vehicle_id, s.plate, s.last_service_at, mc.starts_on,
             c.id as client_id, c.name as client_name, c.email
      from public.v_contract_vehicle_status s
      join public.maintenance_contracts mc on mc.id = s.contract_id
      join public.clients c on c.id = s.client_id
      where s.service_due and not s.appointment_planned
        and nullif(btrim(c.email), '') is not null
        and not exists (select 1 from public.appointments a
                        where a.vehicle_id = s.vehicle_id and a.status in ('planned', 'requested') and a.scheduled_date >= v_today)
    loop
      v_items := v_items || public.auto_mail_deadline_item(
        'maintenance', r.client_id, r.client_name, r.email, r.vehicle_id, r.plate,
        coalesce(r.last_service_at::date, r.starts_on), r.contract_id);
    end loop;
  end if;

  -- Déjà envoyés, ou trois échecs : écartés
  return coalesce((
    select jsonb_agg(item)
    from jsonb_array_elements(v_items) item
    where not exists (select 1 from public.auto_mail_log l
                      where l.key = item ->> 'key' and (l.sent_at is not null or l.attempts >= 3))
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_auto_mail(p_key text, p_kind text, p_recipient text, p_client_id uuid, p_vehicle_id uuid, p_appointment_id uuid, p_provider_message_id text, p_error text, p_rental_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.auto_mail_log as l (key, kind, recipient, client_id, vehicle_id, appointment_id, rental_id,
                                         attempts, provider_message_id, error, sent_at)
  values (p_key, p_kind, p_recipient, p_client_id, p_vehicle_id, p_appointment_id, p_rental_id, 1,
          p_provider_message_id, p_error, case when p_error is null then now() end)
  on conflict (key) do update set
    attempts = l.attempts + 1,
    provider_message_id = coalesce(excluded.provider_message_id, l.provider_message_id),
    error = excluded.error,
    sent_at = coalesce(l.sent_at, excluded.sent_at);
  if p_error is null and p_kind = 'appointment_reminder' and p_appointment_id is not null then
    update public.appointments set reminder_sent_at = now() where id = p_appointment_id and reminder_sent_at is null;
  end if;
  -- Déplacé à demain (ou aujourd'hui) : cet e-mail tient lieu de rappel
  if p_error is null and p_kind = 'appointment_moved' and p_appointment_id is not null then
    update public.appointments set reminder_sent_at = now()
     where id = p_appointment_id and reminder_sent_at is null and scheduled_date <= public.paris_date(now()) + 1;
  end if;
  -- Rappel d'échéance parti : noté dans les relances (pas de nouvelle relance pendant 3 mois)
  if p_error is null and p_kind in ('ct', 'tailgate', 'antipollution') and p_vehicle_id is not null
     and not public.deadline_recently_reminded(p_vehicle_id, p_kind) then
    insert into public.deadline_reminders (vehicle_id, kind, source, sent_by)
    values (p_vehicle_id, p_kind, 'auto', null);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.run_auto_mails()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.renew_overdue_rentals();
  perform public.expire_booking_requests();
  if not exists (select 1 from public.app_settings where mail_send_enabled and auto_mails_enabled) then
    return null;
  end if;
  return public.invoke_edge_function('auto-mails');
end;
$function$;
