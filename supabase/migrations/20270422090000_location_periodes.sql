-- Location : périodes, kilomètres et retour prévu toujours cohérents
--   * Prolongation à la main : les périodes et les kilomètres inclus suivent le nouveau retour prévu,
--     donc la prolongation est proposée à la facture du retour (modifiable et décochable).
--   * Tacite reconduction : 1 h de tolérance (comme le retard), même heure de Paris et même jour du mois
--     à chaque échéance, kilomètres inclus en proportion. Retour saisi après coup : les reconductions
--     posées après l'heure réelle de retour sont retirées.
--   * Week-end prolongé d'un jour : un demi week-end, pas un week-end entier.
--   * Clés remises seulement si le véhicule est revenu ; retour jamais antérieur au départ.

alter table public.rentals
  add column extension_anchor_at timestamptz,
  add column extension_anchor_periods numeric(6,2) check (extension_anchor_periods > 0),
  add column extension_anchor_km integer check (extension_anchor_km >= 0),
  add column agreed_return_at timestamptz;
comment on column public.rentals.extension_anchor_at is
  'Retour prévu avant la première prolongation : les échéances suivantes se comptent depuis cette date.';
comment on column public.rentals.extension_anchor_periods is 'Périodes du contrat avant la première prolongation.';
comment on column public.rentals.extension_anchor_km is 'Kilomètres inclus avant la première prolongation.';
comment on column public.rentals.agreed_return_at is
  'Dernier retour convenu avec le client avant les reconductions tacites (vide sans reconduction en cours).';

-- ---------------------------------------------------------------------------
-- Échéances
-- ---------------------------------------------------------------------------

-- Fin du contrat après p_steps prolongations, à la même heure de Paris (heure d'été comprise)
create function public.rental_extension_end(p_anchor timestamptz, p_rate_period text, p_steps integer)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_anchor at time zone 'Europe/Paris') + p_steps * public.rental_renewal_step(p_rate_period))
         at time zone 'Europe/Paris';
$$;

-- Prolongations nécessaires pour couvrir p_until (1 h de tolérance), 0 si rien à prolonger
create function public.rental_extension_steps(p_anchor timestamptz, p_rate_period text, p_until timestamptz)
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  v_steps integer := 0;
begin
  while v_steps < 4000
        and public.rental_extension_end(p_anchor, p_rate_period, v_steps) < p_until - interval '1 hour' loop
    v_steps := v_steps + 1;
  end loop;
  return v_steps;
end;
$$;

-- Périodes facturées pour une prolongation : le week-end se prolonge au jour, soit un demi week-end
create function public.rental_step_periods(p_rate_period text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case p_rate_period when 'weekend' then 0.5 else 1 end;
$$;

revoke all on function public.rental_extension_end(timestamptz, text, integer),
  public.rental_extension_steps(timestamptz, text, timestamptz),
  public.rental_step_periods(text) from public, anon;
grant execute on function public.rental_extension_end(timestamptz, text, integer),
  public.rental_extension_steps(timestamptz, text, timestamptz),
  public.rental_step_periods(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contrat : prolongation à la main
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rental_before_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_year integer;
  v_last integer;
  v_steps integer;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'reserved' then
      raise exception 'Un contrat commence toujours réservé' using errcode = '22023';
    end if;
    v_year := extract(year from public.paris_date(new.departure_at))::integer;
    insert into public.rental_sequences as s (kind, year, last_value) values (new.kind, v_year, 1)
    on conflict (kind, year) do update set last_value = s.last_value + 1
    returning last_value into v_last;
    new.number := case new.kind when 'rental' then 'LC-' else 'PR-' end
                  || v_year || '-' || lpad(v_last::text, 4, '0');
    return new;
  end if;

  if new.number is distinct from old.number or new.kind is distinct from old.kind then
    raise exception 'Le numéro et le type du contrat ne changent pas' using errcode = '22023';
  end if;
  -- Les changements de statut passent par les fonctions (départ, retour, clôture, annulation)
  if new.status is distinct from old.status
     and coalesce(current_setting('rts.rental_transition', true), '') <> 'on' then
    raise exception 'Statut du contrat modifié seulement par le départ, le retour ou la clôture'
      using errcode = '42501';
  end if;
  -- Après le départ, les conditions et la période de départ sont figées (seuls retour prévu et notes bougent)
  if old.status <> 'reserved' and coalesce(current_setting('rts.rental_transition', true), '') <> 'on' and (
       new.client_id, new.fleet_vehicle_id, new.driving_license_id, new.departure_at, new.rate_period,
       new.unit_price, new.periods, new.discount_percent, new.km_included, new.extra_km_price,
       new.fuel_price_per_liter, new.cleaning_fee, new.late_fee_per_hour, new.deposit, new.franchise,
       new.billable, new.signature_file_id, new.signed_at
     ) is distinct from (
       old.client_id, old.fleet_vehicle_id, old.driving_license_id, old.departure_at, old.rate_period,
       old.unit_price, old.periods, old.discount_percent, old.km_included, old.extra_km_price,
       old.fuel_price_per_liter, old.cleaning_fee, old.late_fee_per_hour, old.deposit, old.franchise,
       old.billable, old.signature_file_id, old.signed_at
     ) then
    raise exception 'Contrat déjà parti : les conditions ne se modifient plus' using errcode = '42501';
  end if;
  -- Repères du prolongement : tenus par la base seulement
  if coalesce(current_setting('rts.rental_transition', true), '') <> 'on' then
    new.extension_anchor_at := old.extension_anchor_at;
    new.extension_anchor_periods := old.extension_anchor_periods;
    new.extension_anchor_km := old.extension_anchor_km;
    new.agreed_return_at := old.agreed_return_at;
    -- Prolongé (ou raccourci) à la main : les périodes et les km inclus suivent le nouveau retour prévu
    if old.status = 'active' and new.planned_return_at is distinct from old.planned_return_at then
      new.extension_anchor_at := coalesce(old.extension_anchor_at, old.planned_return_at);
      new.extension_anchor_periods := coalesce(old.extension_anchor_periods, old.periods);
      new.extension_anchor_km := case when old.extension_anchor_at is null then old.km_included
                                      else old.extension_anchor_km end;
      new.agreed_return_at := null;
      v_steps := public.rental_extension_steps(new.extension_anchor_at, new.rate_period, new.planned_return_at);
      new.periods := new.extension_anchor_periods + v_steps * public.rental_step_periods(new.rate_period);
      new.km_included := round(new.extension_anchor_km * new.periods / new.extension_anchor_periods);
    end if;
  end if;
  -- Facture de départ : posée seulement par la remise des clés
  if (new.departure_invoice_id, new.departure_invoiced_periods)
       is distinct from (old.departure_invoice_id, old.departure_invoiced_periods)
     and coalesce(current_setting('rts.rental_transition', true), '') <> 'on' then
    raise exception 'La facture de départ est préparée à la remise des clés' using errcode = '42501';
  end if;
  if old.status in ('closed', 'cancelled')
     and coalesce(current_setting('rts.rental_transition', true), '') <> 'on' then
    raise exception 'Contrat clôturé ou annulé : plus modifiable' using errcode = '42501';
  end if;

  if old.status = 'reserved' then
    -- Contrat signé dont les conditions changent avant le départ : à signer de nouveau.
    if old.signed_at is not null and new.signed_at is not distinct from old.signed_at and (
         new.client_id, new.fleet_vehicle_id, new.departure_at, new.planned_return_at, new.rate_period,
         new.unit_price, new.periods, new.discount_percent, new.km_included, new.extra_km_price,
         new.fuel_price_per_liter, new.cleaning_fee, new.late_fee_per_hour, new.deposit, new.deposit_mode,
         new.franchise, new.billable
       ) is distinct from (
         old.client_id, old.fleet_vehicle_id, old.departure_at, old.planned_return_at, old.rate_period,
         old.unit_price, old.periods, old.discount_percent, old.km_included, old.extra_km_price,
         old.fuel_price_per_liter, old.cleaning_fee, old.late_fee_per_hour, old.deposit, old.deposit_mode,
         old.franchise, old.billable
       ) then
      new.signature_file_id := null;
      new.signed_at := null;
      new.terms_accepted := false;
    end if;
    -- Signé au comptoir : le lien envoyé par e-mail n'a plus lieu d'être.
    if old.signed_at is null and new.signed_at is not null then
      update public.signature_requests set status = 'cancelled'
       where rental_id = new.id and status = 'pending';
    end if;
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Tacite reconduction
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.renew_overdue_rentals(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.rentals;
  v_count integer := 0;
  v_end timestamptz;
  v_steps integer;
  v_n integer;
  v_anchor timestamptz;
  v_periods numeric;
  v_base numeric;
  v_km integer;
  v_plate text;
begin
  for r in
    select * from public.rentals
    where kind = 'rental' and status = 'active' and returned_at is null and tacit_renewal
      and planned_return_at < p_now - interval '1 hour'  -- même tolérance que le retard
    order by planned_return_at
  loop
    -- Échéances comptées depuis le retour convenu au départ : même heure de Paris, même jour du mois
    v_anchor := coalesce(r.extension_anchor_at, r.planned_return_at);
    v_base := coalesce(r.extension_anchor_periods, r.periods);
    v_km := case when r.extension_anchor_at is null then r.km_included else r.extension_anchor_km end;
    v_steps := 0;
    v_n := 0;
    loop
      v_end := public.rental_extension_end(v_anchor, r.rate_period, v_n);
      if v_end > r.planned_return_at then
        v_steps := v_steps + 1;
      end if;
      exit when (v_end > r.planned_return_at and v_end >= p_now - interval '1 hour') or v_n >= 4000;
      v_n := v_n + 1;
    end loop;
    v_periods := v_base + v_n * public.rental_step_periods(r.rate_period);
    select plate into v_plate from public.fleet_vehicles where id = r.fleet_vehicle_id;

    begin
      perform set_config('rts.rental_transition', 'on', true);
      update public.rentals
         set planned_return_at = v_end,
             periods = v_periods,
             renewals = renewals + v_steps,
             km_included = round(v_km * v_periods / v_base),
             extension_anchor_at = v_anchor,
             extension_anchor_periods = v_base,
             extension_anchor_km = v_km,
             agreed_return_at = coalesce(r.agreed_return_at, r.planned_return_at)
       where id = r.id;
      perform set_config('rts.rental_transition', '', true);
      v_count := v_count + v_steps;

      insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
      select role, 'rental_renewed',
             'Location ' || r.number || ' reconduite',
             v_plate || ' non rendu : contrat prolongé de ' || public.rental_unit_label(r.rate_period)
               || case when v_steps > 1 then ' (' || v_steps || ' fois)' else '' end
               || ', fin le ' || to_char(v_end at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24hMI'),
             '/location/contrats/' || r.id, 'rental_renewed:' || r.id || ':' || v_end || ':' || role
      from unnest(array['direction', 'reception']::public.app_role[]) as role
      on conflict (dedupe_key) do nothing;
    exception when exclusion_violation then
      perform set_config('rts.rental_transition', '', true);
      insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
      select role, 'rental_renewal_blocked',
             'Location ' || r.number || ' : véhicule non rendu',
             v_plate || ' devait être rendu le ' || to_char(r.planned_return_at at time zone 'Europe/Paris', 'DD/MM/YYYY')
               || ' : reconduction impossible, le véhicule est réservé ensuite.',
             '/location/contrats/' || r.id, 'rental_renewal_blocked:' || r.id || ':' || r.planned_return_at || ':' || role
      from unnest(array['direction', 'reception']::public.app_role[]) as role
      on conflict (dedupe_key) do nothing;
    end;
  end loop;
  return v_count;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Remise des clés et retour
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rental_missing(p_rental_id uuid, p_phase rental_phase)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rental public.rentals;
  v_vehicle public.fleet_vehicles;
  v_license public.driving_licenses;
  v_inspection public.rental_inspections;
  v_missing text[] := '{}'::text[];
  v_reason text;
  v_slot public.rental_photo_slot;
  v_labels jsonb := '{"front": "Photo avant", "back": "Photo arrière", "left": "Photo côté gauche",
                      "right": "Photo côté droit", "dashboard": "Photo du tableau de bord"}'::jsonb;
  v_engine boolean;
  v_out text;
begin
  if not public.is_office() then
    raise exception 'Accès refusé : réservé au bureau' using errcode = '42501';
  end if;
  select * into v_rental from public.rentals where id = p_rental_id;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  select * into v_vehicle from public.fleet_vehicles where id = v_rental.fleet_vehicle_id;
  v_engine := v_vehicle.category <> 'trailer';
  select * into v_inspection from public.rental_inspections where rental_id = p_rental_id and phase = p_phase;

  if p_phase = 'departure' then
    v_reason := public.fleet_vehicle_block_reason(v_vehicle, public.paris_date(v_rental.departure_at));
    if v_reason is not null then
      v_missing := v_missing || v_reason;
    end if;
    -- Un autre contrat a encore le véhicule : ses clés ne sont pas revenues
    select number into v_out from public.rentals
    where fleet_vehicle_id = v_rental.fleet_vehicle_id and status = 'active' and id <> p_rental_id
    order by departed_at limit 1;
    if v_out is not null then
      v_missing := v_missing || format('Véhicule pas encore rendu (contrat %s) : enregistre d''abord son retour', v_out);
    end if;
  end if;

  if v_rental.kind = 'loan' then
    return v_missing;  -- prêt : photos et relevés conseillés, pas obligatoires
  end if;

  if p_phase = 'departure' then
    select * into v_license from public.driving_licenses where id = v_rental.driving_license_id;
    if not found or v_license.client_id <> v_rental.client_id then
      v_missing := v_missing || 'Permis de conduire scanné'::text;
    else
      v_reason := public.license_block_reason(v_license, v_vehicle.license_category,
                                              public.paris_date(v_rental.planned_return_at));
      if v_reason is not null then
        v_missing := v_missing || v_reason;
      end if;
    end if;
    if v_rental.signed_at is null or v_rental.signature_file_id is null then
      v_missing := v_missing || 'Signature du client'::text;
    end if;
  end if;

  -- Remorque : pas de tableau de bord (ni compteur, ni carburant)
  foreach v_slot in array case when v_engine then array['front', 'back', 'left', 'right', 'dashboard']
                               else array['front', 'back', 'left', 'right'] end::public.rental_photo_slot[] loop
    if not exists (select 1 from public.rental_photos p
                   where p.rental_id = p_rental_id and p.phase = p_phase and p.slot = v_slot) then
      v_missing := v_missing || (v_labels ->> v_slot::text);
    end if;
  end loop;

  if v_engine then
    if v_inspection.mileage is null then
      v_missing := v_missing || 'Kilométrage'::text;
    end if;
    if v_inspection.fuel_eighths is null then
      v_missing := v_missing || 'Niveau de carburant'::text;
    end if;
  end if;
  return v_missing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_rental(p_rental_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rental public.rentals;
  v_missing text[];
  v_vehicle public.fleet_vehicles;
  v_invoice_id uuid;
  v_vat numeric := (select default_vat_rate from public.company_settings);
begin
  perform public.assert_office();
  select * into v_rental from public.rentals where id = p_rental_id for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if v_rental.status <> 'reserved' then
    raise exception 'Les clés de ce contrat ont déjà été remises' using errcode = 'P0001';
  end if;
  -- Une remise de clés à la fois par véhicule : le contrôle « encore sorti » reste vrai jusqu'au bout
  perform 1 from public.fleet_vehicles where id = v_rental.fleet_vehicle_id for update;
  v_missing := public.rental_missing(p_rental_id, 'departure');
  if cardinality(v_missing) > 0 then
    raise exception 'Impossible de remettre les clés : %', array_to_string(v_missing, ', ') using errcode = 'P0001';
  end if;
  -- Location (ou prêt facturable) : facture préparée dès la remise des clés, à émettre au bureau ;
  -- la clôture ne facture ensuite que les suppléments (km, carburant, retard, nettoyage, prolongation)
  if v_rental.kind = 'rental' or v_rental.billable then
    select * into v_vehicle from public.fleet_vehicles where id = v_rental.fleet_vehicle_id;
    insert into public.invoices (client_id, vehicle_label, service_date, mileage, rental_id, created_by)
    values (v_rental.client_id, concat_ws(' · ', v_vehicle.plate, nullif(btrim(concat_ws(' ', v_vehicle.brand, v_vehicle.model)), '')),
            public.paris_date(now()),
            (select mileage from public.rental_inspections where rental_id = p_rental_id and phase = 'departure'),
            p_rental_id, auth.uid())
    returning id into v_invoice_id;
    insert into public.invoice_lines (invoice_id, position, line_type, description, unit_price, discount_percent, quantity, vat_rate)
    values (v_invoice_id, 0, 'rental',
            case v_rental.kind when 'rental' then 'Location ' else 'Prêt ' end
              || concat_ws(' ', nullif(btrim(concat_ws(' ', v_vehicle.brand, v_vehicle.model)), ''), '· ' || v_vehicle.plate)
              || ' du ' || to_char(public.paris_date(now()), 'DD/MM/YYYY')
              || ' au ' || to_char(public.paris_date(v_rental.planned_return_at), 'DD/MM/YYYY'),
            -- Remise sur la ligne : un seul arrondi, sur le total, comme au contrat
            v_rental.unit_price, coalesce(v_rental.discount_percent, 0), v_rental.periods,
            coalesce(v_vat, 20));
  end if;

  perform set_config('rts.rental_transition', 'on', true);
  update public.rentals set status = 'active', departed_at = now(),
    departure_invoice_id = v_invoice_id, departure_invoiced_periods = case when v_invoice_id is null then null else v_rental.periods end
   where id = p_rental_id;
  perform set_config('rts.rental_transition', '', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_rental(p_rental_id uuid, p_returned_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rental public.rentals;
  v_missing text[];
  v_out integer;
  v_in integer;
  v_end timestamptz;
  v_steps integer;
  v_periods numeric;
begin
  perform public.assert_office();
  select * into v_rental from public.rentals where id = p_rental_id for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if v_rental.status <> 'active' then
    raise exception 'Ce véhicule n’est pas sorti' using errcode = 'P0001';
  end if;
  if p_returned_at is null then
    raise exception 'Indique la date et l’heure de retour' using errcode = '22023';
  end if;
  if p_returned_at < date_trunc('minute', v_rental.departed_at) or p_returned_at > now() + interval '1 hour' then
    raise exception 'Date de retour impossible' using errcode = '22023';
  end if;
  v_missing := public.rental_missing(p_rental_id, 'return');
  if cardinality(v_missing) > 0 then
    raise exception 'Retour incomplet : %', array_to_string(v_missing, ', ') using errcode = 'P0001';
  end if;
  select mileage into v_out from public.rental_inspections where rental_id = p_rental_id and phase = 'departure';
  select mileage into v_in from public.rental_inspections where rental_id = p_rental_id and phase = 'return';
  if v_in < v_out then
    raise exception 'Kilométrage de retour inférieur à celui du départ' using errcode = '22023';
  end if;

  perform set_config('rts.rental_transition', 'on', true);
  update public.rentals set status = 'returned', returned_at = p_returned_at where id = p_rental_id;
  -- Retour saisi après coup : les reconductions posées après l'heure réelle de retour sont retirées
  if v_rental.agreed_return_at is not null and v_rental.extension_anchor_at is not null then
    if p_returned_at <= v_rental.agreed_return_at + interval '1 hour' then
      v_end := v_rental.agreed_return_at;
      v_steps := public.rental_extension_steps(v_rental.extension_anchor_at, v_rental.rate_period, v_end);
    else
      v_steps := public.rental_extension_steps(v_rental.extension_anchor_at, v_rental.rate_period, p_returned_at);
      v_end := public.rental_extension_end(v_rental.extension_anchor_at, v_rental.rate_period, v_steps);
    end if;
    if v_end < v_rental.planned_return_at then
      v_periods := v_rental.extension_anchor_periods + v_steps * public.rental_step_periods(v_rental.rate_period);
      update public.rentals
         set planned_return_at = v_end,
             periods = v_periods,
             km_included = round(extension_anchor_km * v_periods / extension_anchor_periods),
             renewals = greatest(0, renewals - (public.rental_extension_steps(
               extension_anchor_at, rate_period, v_rental.planned_return_at) - v_steps))
       where id = p_rental_id;
    end if;
  end if;
  perform set_config('rts.rental_transition', '', true);
  -- Compteur du véhicule mis à jour
  update public.fleet_vehicles set mileage = greatest(coalesce(mileage, 0), v_in)
   where id = v_rental.fleet_vehicle_id and v_in is not null;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Contrats en cours déjà reconduits : kilomètres inclus (et week-ends) remis en proportion
-- ---------------------------------------------------------------------------

select set_config('rts.rental_transition', 'on', true);
update public.rentals
   set km_included = round(km_included * (periods - renewals + renewals * public.rental_step_periods(rate_period))
                           / (periods - renewals)),
       periods = periods - renewals + renewals * public.rental_step_periods(rate_period)
 where kind = 'rental' and status = 'active' and renewals > 0 and periods > renewals;
select set_config('rts.rental_transition', '', true);

-- Remise du contrat portée par la ligne de facture (facultative)
CREATE OR REPLACE FUNCTION public.close_rental(p_rental_id uuid, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rental public.rentals;
  v_vehicle public.fleet_vehicles;
  v_invoice_id uuid;
  v_line jsonb;
  v_position integer := 0;
  v_vat numeric := (select default_vat_rate from public.company_settings);
  v_departure public.invoices;
begin
  perform public.assert_office();
  select * into v_rental from public.rentals where id = p_rental_id for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if v_rental.status <> 'returned' then
    raise exception 'Enregistre d’abord le retour du véhicule' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]')) <> 'array' then
    raise exception 'Lignes de facture invalides' using errcode = '22023';
  end if;
  select * into v_vehicle from public.fleet_vehicles where id = v_rental.fleet_vehicle_id;

  -- Facture de départ encore en brouillon : les suppléments s'y ajoutent (une seule facture)
  select * into v_departure from public.invoices where id = v_rental.departure_invoice_id;
  if jsonb_array_length(coalesce(p_lines, '[]')) > 0 and v_departure.status = 'draft' then
    v_invoice_id := v_departure.id;
    v_position := coalesce((select max(position) + 1 from public.invoice_lines where invoice_id = v_invoice_id), 0);
  elsif jsonb_array_length(coalesce(p_lines, '[]')) > 0 then
    insert into public.invoices (client_id, vehicle_label, service_date, mileage, rental_id, created_by)
    values (v_rental.client_id, v_vehicle.plate || ' · ' || v_vehicle.brand || ' ' || v_vehicle.model,
            public.paris_date(v_rental.returned_at),
            (select mileage from public.rental_inspections where rental_id = p_rental_id and phase = 'return'),
            p_rental_id, auth.uid())
    returning id into v_invoice_id;
  end if;

  if jsonb_array_length(coalesce(p_lines, '[]')) > 0 then
    for v_line in select * from jsonb_array_elements(p_lines) loop
      if btrim(coalesce(v_line ->> 'description', '')) = '' then
        raise exception 'Chaque ligne a besoin d’une désignation' using errcode = '22023';
      end if;
      insert into public.invoice_lines (invoice_id, position, line_type, description, unit_price, discount_percent, quantity,
                                        vat_rate)
      values (v_invoice_id, v_position, 'rental', btrim(v_line ->> 'description'),
              round((v_line ->> 'unit_price')::numeric, 2), coalesce((v_line ->> 'discount_percent')::numeric, 0),
              (v_line ->> 'quantity')::numeric,
              coalesce(v_vat, 20));
      v_position := v_position + 1;
    end loop;
  end if;

  perform set_config('rts.rental_transition', 'on', true);
  update public.rentals set status = 'closed', closed_at = now(),
    invoice_id = coalesce(v_invoice_id, v_rental.departure_invoice_id) where id = p_rental_id;
  perform set_config('rts.rental_transition', '', true);
  return coalesce(v_invoice_id, v_rental.departure_invoice_id);
end;
$function$;
