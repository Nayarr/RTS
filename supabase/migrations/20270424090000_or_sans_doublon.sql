-- Une saisie = un enregistrement : OR, rendez-vous, devis et contrats d'entretien
--   * Chaque saisie porte un identifiant. Envoyée plusieurs fois (double clic, réseau coupé, nouvel essai), elle
--     renvoie l'enregistrement déjà créé.
--   * OR : note, dépannage, vidange déclarée et SAV sont enregistrés avec lui, dans la même transaction.
--   * Contrats d'entretien : un OR ouvert sans rendez-vous peut compter comme l'entretien du contrat, et un
--     rendez-vous passé ne masque plus un entretien à planifier.

create table public.creation_requests (
  id         uuid primary key,
  kind       text not null constraint creation_requests_kind_check
             check (kind in ('repair_order', 'appointment', 'quote', 'contract')),
  record_id  uuid not null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index creation_requests_created_idx on public.creation_requests (created_at);
comment on table public.creation_requests is
  'Saisies déjà enregistrées (30 jours) : une saisie renvoyée retrouve son enregistrement au lieu d''en créer un second.';
alter table public.creation_requests enable row level security;
revoke all on public.creation_requests from public, anon, authenticated;

-- Enregistrement déjà créé par cette saisie, sinon null ; deux envois simultanés passent l'un après l'autre
create function public.claim_creation_request(p_request_id uuid, p_kind text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_request_id is null then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('creation_request:' || p_request_id, 0));
  return (select record_id from public.creation_requests
           where id = p_request_id and kind = p_kind and created_by is not distinct from auth.uid());
end;
$$;

create function public.record_creation_request(p_request_id uuid, p_kind text, p_record_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_request_id is null then
    return;
  end if;
  delete from public.creation_requests where created_at < now() - interval '30 days';
  insert into public.creation_requests (id, kind, record_id) values (p_request_id, p_kind, p_record_id)
  on conflict (id) do update set kind = excluded.kind, record_id = excluded.record_id, created_by = excluded.created_by;
end;
$$;
revoke all on function public.claim_creation_request(uuid, text) from public, anon, authenticated;
revoke all on function public.record_creation_request(uuid, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Créations
-- ---------------------------------------------------------------------------

drop function public.create_repair_order(text, public.vehicle_type, text, text, integer, uuid, date, time, time, uuid, boolean, date, uuid[]);
CREATE OR REPLACE FUNCTION public.create_repair_order(p_plate text, p_vehicle_type vehicle_type, p_client_name text, p_requested_work text, p_mileage integer DEFAULT NULL::integer, p_technician_id uuid DEFAULT NULL::uuid, p_planned_date date DEFAULT NULL::date, p_planned_start time without time zone DEFAULT NULL::time without time zone, p_planned_end time without time zone DEFAULT NULL::time without time zone, p_signature_file_id uuid DEFAULT NULL::uuid, p_inspection_required boolean DEFAULT false, p_planned_end_date date DEFAULT NULL::date, p_package_ids uuid[] DEFAULT NULL::uuid[], p_request_id uuid DEFAULT NULL::uuid, p_technician_note text DEFAULT NULL::text, p_roadside jsonb DEFAULT NULL::jsonb, p_sav_origin_id uuid DEFAULT NULL::uuid, p_sav_responsible_id uuid DEFAULT NULL::uuid, p_oil_change_on date DEFAULT NULL::date, p_oil_change_mileage integer DEFAULT NULL::integer, p_maintenance_contract_id uuid DEFAULT NULL::uuid)
 RETURNS repair_orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_client_id uuid;
  v_vehicle public.vehicles;
  v_ro public.repair_orders;
  v_planned_date date :=
    -- Date prévue gardée même sans heure (OR « flexible » ce jour-là) ; avec une heure sans date : aujourd'hui.
    case when p_planned_start is not null then coalesce(p_planned_date, public.paris_date(now())) else p_planned_date end;
  v_end_date date;
  v_package_count integer := coalesce(cardinality(p_package_ids), 0);
  v_found integer;
  v_package_names text;
  v_work text;
  v_system text;
begin
  perform public.assert_office();

  -- Même saisie déjà enregistrée (double clic, réseau coupé, nouvel essai) : le même OR est renvoyé
  select * into v_ro from public.repair_orders where id = public.claim_creation_request(p_request_id, 'repair_order');
  if found then
    return v_ro;
  end if;

  v_end_date := nullif(p_planned_end_date, v_planned_date);

  if public.normalize_key(p_plate) = '' then
    raise exception 'Indique l''immatriculation' using errcode = '22023';
  end if;
  if coalesce(btrim(p_requested_work), '') = '' and v_package_count = 0 then
    raise exception 'Indique la tâche à faire' using errcode = '22023';
  end if;
  if v_end_date < v_planned_date then
    raise exception 'La date de fin doit être après la date de début' using errcode = '22023';
  end if;
  if v_end_date is not null and (p_planned_start is null or p_planned_end is null) then
    raise exception 'Indique les heures de début et de fin' using errcode = '22023';
  end if;
  if p_planned_end is not null and p_planned_start is null then
    raise exception 'L''heure de fin doit être après l''heure de début' using errcode = '22023';
  end if;
  if v_end_date is null and p_planned_end is not null and p_planned_end <= p_planned_start then
    raise exception 'L''heure de fin doit être après l''heure de début' using errcode = '22023';
  end if;

  -- Forfaits : actifs, du catalogue de l'atelier (pas ceux « devis seulement » des pneus), chacun une fois
  if v_package_count > 0 then
    if v_package_count <> cardinality(array(select distinct unnest(p_package_ids))) then
      raise exception 'Un forfait est en double' using errcode = '22023';
    end if;
    select count(*), string_agg(p.name, E'\n' order by array_position(p_package_ids, p.id))
      into v_found, v_package_names
    from public.service_packages p
    where p.id = any(p_package_ids) and p.is_active and not p.quote_only;
    if v_found <> v_package_count then
      raise exception 'Forfait introuvable ou inactif' using errcode = '22023';
    end if;
  end if;
  -- Liste des tâches : les forfaits d'abord, puis les tâches libres
  v_work := concat_ws(E'\n', v_package_names, nullif(btrim(coalesce(p_requested_work, '')), ''));

  -- Client : retrouvé par son nom normalisé (« Dupont SA » = « DUPONT-SA »), sinon créé.
  if coalesce(btrim(p_client_name), '') <> '' then
    select id into v_client_id from public.clients where name_key = public.normalize_key(p_client_name);
    if v_client_id is null then
      insert into public.clients (name) values (btrim(p_client_name)) returning id into v_client_id;
    end if;
  end if;

  -- Véhicule : retrouvé par sa plaque normalisée, sinon créé ; rattaché au client s'il n'en avait pas.
  select * into v_vehicle from public.vehicles where plate_key = public.normalize_key(p_plate);
  if not found then
    insert into public.vehicles (plate, vehicle_type, client_id)
    values (upper(btrim(p_plate)), p_vehicle_type, v_client_id)
    returning * into v_vehicle;
  elsif v_vehicle.client_id is null and v_client_id is not null then
    update public.vehicles set client_id = v_client_id where id = v_vehicle.id returning * into v_vehicle;
  end if;

  -- Entretien prévu par un contrat : l'OR compte comme son dernier entretien
  if p_maintenance_contract_id is not null and not exists (
       select 1 from public.maintenance_contract_vehicles mcv
       join public.maintenance_contracts mc on mc.id = mcv.contract_id and mc.is_active
       where mcv.contract_id = p_maintenance_contract_id and mcv.vehicle_id = v_vehicle.id) then
    raise exception 'Ce véhicule n''est pas dans ce contrat d''entretien' using errcode = '22023';
  end if;

  insert into public.repair_orders (
    vehicle_id, client_id, vehicle_type, requested_work, mileage, technician_id,
    planned_date, planned_start, planned_end, planned_end_date,
    customer_signature_file_id, created_by, inspection_required, maintenance_contract_id)
  values (
    v_vehicle.id, coalesce(v_client_id, v_vehicle.client_id), p_vehicle_type, v_work, p_mileage,
    p_technician_id,
    v_planned_date, p_planned_start, p_planned_end, v_end_date,
    p_signature_file_id, auth.uid(), coalesce(p_inspection_required, false), p_maintenance_contract_id)
  returning * into v_ro;

  -- Forfaits -> travaux effectués : facturés au prix du catalogue et au temps du barème,
  -- temps réel à saisir par le technicien (comme un OR issu d'un devis)
  if v_package_count > 0 then
    v_system := current_setting('rts.system', true);
    perform set_config('rts.system', 'on', true);
    insert into public.ro_lines (repair_order_id, kind, position, line_type, description, standard_hours,
                                 billed_hours, labor_category, unit_price, quantity, package_id)
    select v_ro.id, 'done', array_position(p_package_ids, p.id) - 1, 'package',
           -- Intitulé, puis le contenu du forfait (comme sur un devis) : il suit jusqu'à la facture
           concat_ws(E'\n', p.name, nullif(btrim(coalesce(p.details, '')), '')), p.standard_hours,
           p.standard_hours, p.category, coalesce(p.price, 0), 1, p.id
    from public.service_packages p
    where p.id = any(p_package_ids);
    perform set_config('rts.system', coalesce(v_system, ''), true);
  end if;

  -- Mission : directement dans les travaux effectués (sans les forfaits, déjà posés)
  perform public.add_mission_lines(v_ro.id);

  -- Dépannage, note, vidange déclarée et SAV dans la même transaction : tout est enregistré, ou rien
  if p_roadside is not null or nullif(btrim(p_technician_note), '') is not null then
    update public.repair_orders
       set technician_note = coalesce(nullif(btrim(p_technician_note), ''), technician_note),
           intervention_type = case when p_roadside is null then intervention_type else 'roadside' end,
           roadside_address = nullif(btrim(p_roadside ->> 'address'), ''),
           roadside_km = (p_roadside ->> 'km')::numeric,
           roadside_minutes = (p_roadside ->> 'minutes')::integer,
           roadside_price_ht = (p_roadside ->> 'price_ht')::numeric
     where id = v_ro.id;
  end if;
  if p_oil_change_on is not null then
    insert into public.vehicle_oil_changes (vehicle_id, done_on, mileage)
    values (v_vehicle.id, p_oil_change_on, p_oil_change_mileage);
  end if;
  if p_sav_origin_id is not null then
    perform public.mark_repair_order_sav(v_ro.id, p_sav_origin_id, p_sav_responsible_id);
  end if;
  perform public.record_creation_request(p_request_id, 'repair_order', v_ro.id);
  select * into v_ro from public.repair_orders where id = v_ro.id;
  return v_ro;
end;
$function$;
revoke all on function public.create_repair_order(text, public.vehicle_type, text, text, integer, uuid, date, time, time, uuid, boolean, date, uuid[], uuid, text, jsonb, uuid, uuid, date, integer, uuid) from public, anon;
grant execute on function public.create_repair_order(text, public.vehicle_type, text, text, integer, uuid, date, time, time, uuid, boolean, date, uuid[], uuid, text, jsonb, uuid, uuid, date, integer, uuid) to authenticated, service_role;

drop function public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date, text);
CREATE OR REPLACE FUNCTION public.save_appointment(p_client_name text, p_plate text, p_vehicle_type vehicle_type, p_scheduled_date date, p_start_time time without time zone, p_end_time time without time zone DEFAULT NULL::time without time zone, p_reason text DEFAULT NULL::text, p_technician_id uuid DEFAULT NULL::uuid, p_id uuid DEFAULT NULL::uuid, p_maintenance_contract_id uuid DEFAULT NULL::uuid, p_end_date date DEFAULT NULL::date, p_technician_note text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS appointments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids record;
  v_appt public.appointments;
  v_end_date date := nullif(p_end_date, p_scheduled_date);
begin
  perform public.assert_office();

  if p_scheduled_date is null or p_start_time is null then
    raise exception 'Date et heure obligatoires' using errcode = '22023';
  end if;
  if coalesce(btrim(p_client_name), '') = '' and public.normalize_key(p_plate) = '' then
    raise exception 'Indique au moins le client ou l''immatriculation' using errcode = '22023';
  end if;
  if v_end_date < p_scheduled_date then
    raise exception 'La date de fin doit être après la date de début' using errcode = '22023';
  end if;
  if v_end_date is not null and p_end_time is null then
    raise exception 'Indique l''heure de fin' using errcode = '22023';
  end if;
  if v_end_date is null and p_end_time is not null and p_end_time <= p_start_time then
    raise exception 'L''heure de fin doit être après l''heure de début' using errcode = '22023';
  end if;

  select * into v_ids from public.ensure_client_and_vehicle(p_client_name, p_plate, p_vehicle_type);

  if p_id is null then
    -- Même saisie déjà enregistrée : le même rendez-vous est renvoyé
    select * into v_appt from public.appointments where id = public.claim_creation_request(p_request_id, 'appointment');
    if found then
      return v_appt;
    end if;
    insert into public.appointments (client_id, vehicle_id, vehicle_type, scheduled_date, start_time, end_time, end_date,
                                     reason, technician_id, maintenance_contract_id, created_by, technician_note)
    values (v_ids.client_id, v_ids.vehicle_id, p_vehicle_type, p_scheduled_date, p_start_time, p_end_time, v_end_date,
            public.clean_task_lines(p_reason), p_technician_id, p_maintenance_contract_id, auth.uid(),
            nullif(btrim(p_technician_note), ''))
    returning * into v_appt;
    perform public.record_creation_request(p_request_id, 'appointment', v_appt.id);
  else
    update public.appointments
    set client_id = v_ids.client_id,
        vehicle_id = v_ids.vehicle_id,
        vehicle_type = p_vehicle_type,
        scheduled_date = p_scheduled_date,
        start_time = p_start_time,
        end_time = p_end_time,
        end_date = v_end_date,
        reason = public.clean_task_lines(p_reason),
        technician_note = nullif(btrim(p_technician_note), ''),
        technician_id = p_technician_id,
        maintenance_contract_id = coalesce(p_maintenance_contract_id, maintenance_contract_id)
    where id = p_id
    returning * into v_appt;
    if not found then
      raise exception 'Rendez-vous introuvable' using errcode = 'P0002';
    end if;
  end if;
  return v_appt;
end;
$function$;
revoke all on function public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date, text, uuid) from public, anon;
grant execute on function public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date, text, uuid) to authenticated, service_role;

drop function public.create_quote(text, text, public.vehicle_type);
CREATE OR REPLACE FUNCTION public.create_quote(p_client_name text, p_plate text DEFAULT NULL::text, p_vehicle_type vehicle_type DEFAULT 'pl'::vehicle_type, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS quotes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_client_id uuid;
  v_vehicle public.vehicles;
  v_quote public.quotes;
begin
  perform public.assert_billing();
  -- Même saisie déjà enregistrée : le même devis est renvoyé
  select * into v_quote from public.quotes where id = public.claim_creation_request(p_request_id, 'quote');
  if found then
    return v_quote;
  end if;
  if coalesce(btrim(p_client_name), '') = '' then
    raise exception 'Indique le client' using errcode = '22023';
  end if;

  select id into v_client_id from public.clients where name_key = public.normalize_key(p_client_name);
  if v_client_id is null then
    if not public.is_office() then
      raise exception 'Client inconnu : sa fiche est créée par la réception ou la direction'
        using errcode = '42501';
    end if;
    insert into public.clients (name) values (btrim(p_client_name)) returning id into v_client_id;
  end if;

  if public.normalize_key(coalesce(p_plate, '')) <> '' then
    select * into v_vehicle from public.vehicles where plate_key = public.normalize_key(p_plate);
    if not found then
      if not public.is_office() then
        raise exception 'Véhicule inconnu : sa fiche est créée par la réception ou la direction'
          using errcode = '42501';
      end if;
      insert into public.vehicles (plate, vehicle_type, client_id)
      values (upper(btrim(p_plate)), p_vehicle_type, v_client_id)
      returning * into v_vehicle;
    elsif v_vehicle.client_id is null and public.is_office() then
      -- Véhicule sans client : rattaché par le bureau seulement (le comptable ne modifie pas la fiche)
      update public.vehicles set client_id = v_client_id where id = v_vehicle.id returning * into v_vehicle;
    end if;
  end if;

  insert into public.quotes (client_id, vehicle_id, vehicle_type, created_by)
  values (v_client_id, v_vehicle.id, coalesce(v_vehicle.vehicle_type, p_vehicle_type), auth.uid())
  returning * into v_quote;
  perform public.record_creation_request(p_request_id, 'quote', v_quote.id);
  return v_quote;
end;
$function$;
revoke all on function public.create_quote(text, text, public.vehicle_type, uuid) from public, anon;
grant execute on function public.create_quote(text, text, public.vehicle_type, uuid) to authenticated, service_role;

drop function public.save_maintenance_contract(text, text, text[], integer, integer, numeric, date, uuid);
CREATE OR REPLACE FUNCTION public.save_maintenance_contract(p_client_name text, p_service_description text, p_plates text[], p_frequency_months integer DEFAULT NULL::integer, p_frequency_km integer DEFAULT NULL::integer, p_monthly_price_ht numeric DEFAULT NULL::numeric, p_starts_on date DEFAULT NULL::date, p_id uuid DEFAULT NULL::uuid, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS maintenance_contracts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_client_id uuid;
  v_contract public.maintenance_contracts;
  v_plate text;
  v_ids record;
  v_vehicle_ids uuid[] := array[]::uuid[];
begin
  perform public.assert_office();

  if coalesce(btrim(p_client_name), '') = '' then
    raise exception 'Indique le client' using errcode = '22023';
  end if;
  if coalesce(cardinality(array_remove(array(select public.normalize_key(x) from unnest(p_plates) x), '')), 0) = 0 then
    raise exception 'Indique au moins un véhicule' using errcode = '22023';
  end if;
  if coalesce(p_frequency_months, 0) <= 0 and coalesce(p_frequency_km, 0) <= 0 then
    raise exception 'Indique une fréquence (mois ou km)' using errcode = '22023';
  end if;

  select client_id into v_client_id from public.ensure_client_and_vehicle(p_client_name, null, null);

  if p_id is null then
    -- Même saisie déjà enregistrée : le même contrat est renvoyé
    select * into v_contract from public.maintenance_contracts
     where id = public.claim_creation_request(p_request_id, 'contract');
    if found then
      return v_contract;
    end if;
    insert into public.maintenance_contracts (client_id, service_description, frequency_months, frequency_km,
                                              monthly_price_ht, starts_on)
    values (v_client_id, coalesce(btrim(p_service_description), ''), nullif(p_frequency_months, 0),
            nullif(p_frequency_km, 0), p_monthly_price_ht, coalesce(p_starts_on, public.paris_date(now())))
    returning * into v_contract;
    perform public.record_creation_request(p_request_id, 'contract', v_contract.id);
  else
    update public.maintenance_contracts
    set client_id = v_client_id,
        service_description = coalesce(btrim(p_service_description), ''),
        frequency_months = nullif(p_frequency_months, 0),
        frequency_km = nullif(p_frequency_km, 0),
        monthly_price_ht = p_monthly_price_ht,
        starts_on = coalesce(p_starts_on, starts_on)
    where id = p_id and is_active
    returning * into v_contract;
    if not found then
      raise exception 'Contrat introuvable ou terminé' using errcode = 'P0002';
    end if;
  end if;

  foreach v_plate in array p_plates loop
    continue when public.normalize_key(v_plate) = '';
    select * into v_ids from public.ensure_client_and_vehicle(p_client_name, v_plate, 'pl');
    v_vehicle_ids := v_vehicle_ids || v_ids.vehicle_id;
    insert into public.maintenance_contract_vehicles (contract_id, vehicle_id, start_mileage)
    values (v_contract.id, v_ids.vehicle_id, (
      select r.mileage from public.repair_orders r
      where r.vehicle_id = v_ids.vehicle_id and r.mileage is not null
      order by r.created_at desc limit 1))
    on conflict (contract_id, vehicle_id) do nothing;
  end loop;

  delete from public.maintenance_contract_vehicles
  where contract_id = v_contract.id and vehicle_id <> all (v_vehicle_ids);
  return v_contract;
end;
$function$;
revoke all on function public.save_maintenance_contract(text, text, text[], integer, integer, numeric, date, uuid, uuid) from public, anon;
grant execute on function public.save_maintenance_contract(text, text, text[], integer, integer, numeric, date, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contrats d'entretien
-- ---------------------------------------------------------------------------

create or replace view public.v_contract_vehicle_status
with (security_invoker = on) as
SELECT mc.id AS contract_id,
    mc.client_id,
    mcv.vehicle_id,
    v.plate,
    last_ro.created_at AS last_service_at,
    last_ro.mileage AS last_service_mileage,
    latest.mileage AS current_mileage,
    latest.mileage - COALESCE(last_ro.mileage, mcv.start_mileage) AS km_since_service,
    (EXISTS ( SELECT 1
           FROM public.appointments a
          WHERE a.maintenance_contract_id = mc.id AND a.vehicle_id = mcv.vehicle_id AND a.status = 'planned'::public.appointment_status
            -- Rendez-vous passé sans venue du véhicule : l'entretien reste à planifier
            AND COALESCE(a.end_date, a.scheduled_date) >= public.paris_date(now()))) AS appointment_planned,
    mc.frequency_months IS NOT NULL AND (COALESCE(last_ro.created_at, mc.starts_on::timestamp with time zone) + make_interval(months => mc.frequency_months) - '15 days'::interval) <= now() OR mc.frequency_km IS NOT NULL AND latest.mileage IS NOT NULL AND COALESCE(last_ro.mileage, mcv.start_mileage) IS NOT NULL AND (latest.mileage - COALESCE(last_ro.mileage, mcv.start_mileage))::numeric >= (mc.frequency_km::numeric * 0.9) AS service_due
   FROM public.maintenance_contracts mc
     JOIN public.maintenance_contract_vehicles mcv ON mcv.contract_id = mc.id
     JOIN public.vehicles v ON v.id = mcv.vehicle_id
     LEFT JOIN LATERAL ( SELECT r.created_at,
            r.mileage
           FROM public.repair_orders r
          WHERE r.vehicle_id = mcv.vehicle_id AND r.maintenance_contract_id = mc.id
          ORDER BY r.created_at DESC
         LIMIT 1) last_ro ON true
     LEFT JOIN LATERAL ( SELECT r.mileage
           FROM public.repair_orders r
          WHERE r.vehicle_id = mcv.vehicle_id AND r.mileage IS NOT NULL
          ORDER BY r.created_at DESC
         LIMIT 1) latest ON true
  WHERE mc.is_active;
