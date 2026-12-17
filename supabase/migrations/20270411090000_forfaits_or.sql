-- =============================================================================
-- Forfaits à la création d'un OR, montrés avec leur prix au client qui signe
--
--   * create_repair_order : paramètre p_package_ids (forfaits du catalogue, dans l'ordre choisi).
--     Chaque forfait devient une ligne « forfait » des travaux effectués, comme pour un OR issu
--     d'un devis : intitulé et contenu, prix du catalogue, temps du barème facturé, temps réel saisi
--     par le technicien.
--     Les intitulés des forfaits ouvrent la liste des tâches de l'OR (requested_work).
--   * add_mission_lines : une ligne de la liste déjà portée par un forfait de l'OR n'est pas
--     recréée en tâche de main d'œuvre sans prix.
--   * duplicate_repair_order : la copie reprend les forfaits de l'OR d'origine.
--   * repair_order_packages_summary : forfaits (intitulé, prix HT), autres tâches et taux de TVA
--     du client, pour la borne et la page de signature par e-mail.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Tâches de la mission : sans les lignes déjà portées par un forfait de l'OR
-- ---------------------------------------------------------------------------
create or replace function public.add_mission_lines(p_repair_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_system text := current_setting('rts.system', true);
begin
  perform set_config('rts.system', 'on', true);
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description)
  select r.id, 'done', m.ord, 'labor', m.description
  from public.repair_orders r
  cross join lateral public.mission_lines(r.requested_work) m
  where r.id = p_repair_order_id
    and not exists (
      select 1 from public.ro_lines l
      where l.repair_order_id = r.id and l.line_type = 'package'
        and split_part(l.description, E'\n', 1) = m.description);
  perform set_config('rts.system', coalesce(v_system, ''), true);
end;
$$;

revoke execute on function public.add_mission_lines(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Création au bureau : tâches libres et forfaits
-- ---------------------------------------------------------------------------
drop function public.create_repair_order(text, public.vehicle_type, text, text, integer, uuid, date, time, time, uuid, boolean, date);

create function public.create_repair_order(
  p_plate text,
  p_vehicle_type public.vehicle_type,
  p_client_name text,
  p_requested_work text,
  p_mileage integer default null,
  p_technician_id uuid default null,
  p_planned_date date default null,
  p_planned_start time default null,
  p_planned_end time default null,
  p_signature_file_id uuid default null,
  p_inspection_required boolean default false,
  p_planned_end_date date default null,
  p_package_ids uuid[] default null
)
returns public.repair_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client_id uuid;
  v_vehicle public.vehicles;
  v_ro public.repair_orders;
  v_planned_date date :=
    -- Date prévue gardée même sans heure (OR « flexible » ce jour-là) ; avec une heure sans date : aujourd'hui.
    case when p_planned_start is not null then coalesce(p_planned_date, current_date) else p_planned_date end;
  v_end_date date;
  v_package_count integer := coalesce(cardinality(p_package_ids), 0);
  v_found integer;
  v_package_names text;
  v_work text;
  v_system text;
begin
  perform public.assert_office();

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

  insert into public.repair_orders (
    vehicle_id, client_id, vehicle_type, requested_work, mileage, technician_id,
    planned_date, planned_start, planned_end, planned_end_date,
    customer_signature_file_id, created_by, inspection_required)
  values (
    v_vehicle.id, coalesce(v_client_id, v_vehicle.client_id), p_vehicle_type, v_work, p_mileage,
    p_technician_id,
    v_planned_date, p_planned_start, p_planned_end, v_end_date,
    p_signature_file_id, auth.uid(), coalesce(p_inspection_required, false))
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
  return v_ro;
end;
$$;

revoke execute on function public.create_repair_order(text, public.vehicle_type, text, text, integer, uuid, date, time, time, uuid, boolean, date, uuid[])
  from public, anon;
grant execute on function public.create_repair_order(text, public.vehicle_type, text, text, integer, uuid, date, time, time, uuid, boolean, date, uuid[])
  to authenticated;

-- ---------------------------------------------------------------------------
-- Ce que le client signe : forfaits et prix, autres tâches, taux de TVA du client
-- ---------------------------------------------------------------------------
create function public.repair_order_packages_summary(p_repair_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with packages as (
    select l.position, split_part(l.description, E'\n', 1) as name,
           round(coalesce(l.unit_price, 0) * l.quantity * (1 - l.discount_percent / 100), 2) as price
    from public.ro_lines l
    where l.repair_order_id = p_repair_order_id and l.kind = 'done' and l.line_type = 'package'
      and l.visibility <> 'workshop'
  )
  select jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('name', p.name, 'price', p.price) order by p.position)
              from packages p),
    -- Tâches de l'OR qui ne sont pas des forfaits : facturées au temps passé
    'tasks', coalesce((select jsonb_agg(m.description order by m.ord)
                       from public.mission_lines(r.requested_work) m
                       where not exists (select 1 from packages p where p.name = m.description)), '[]'::jsonb),
    -- Client exonéré (autoliquidation, hors UE) : pas de TVA
    'vat_rate', case when public.client_vat_exemption(r.client_id) is not null then 0
                     else (select s.default_vat_rate from public.company_settings s limit 1) end)
  from public.repair_orders r
  where r.id = p_repair_order_id and exists (select 1 from packages);
$$;

revoke execute on function public.repair_order_packages_summary(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Fonctions existantes reprises telles quelles, avec seulement ces ajouts. Un texte introuvable
-- fait échouer la migration.
--   - borne de signature et page du lien e-mail : forfaits de l'OR à côté du dépannage ;
--   - copie d'un OR : ses forfaits sont repris avant les tâches.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_oid oid;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      ('kiosk_signature_json', '''roadside'', public.roadside_summary(v_ro.id)',
       '''roadside'', public.roadside_summary(v_ro.id),' || chr(10)
         || '    ''packages'', public.repair_order_packages_summary(v_ro.id)'),
      ('kiosk_pending_signature', '''roadside'', public.roadside_summary(v_ro.id)',
       '''roadside'', public.roadside_summary(v_ro.id),' || chr(10)
         || '    ''packages'', public.repair_order_packages_summary(v_ro.id)'),
      ('public_find_document', '''roadside'', public.roadside_summary(v_ro.id)',
       '''roadside'', public.roadside_summary(v_ro.id),' || chr(10)
         || '      ''packages'', public.repair_order_packages_summary(v_ro.id)'),
      ('duplicate_repair_order', 'perform public.add_mission_lines(v_id);',
       'perform set_config(''rts.system'', ''on'', true);' || chr(10)
         || '  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, standard_hours,' || chr(10)
         || '                               billed_hours, labor_category, unit_price, quantity, discount_percent,' || chr(10)
         || '                               package_id, visibility)' || chr(10)
         || '  select v_id, ''done'', l.position, ''package'', l.description, l.standard_hours, l.billed_hours,' || chr(10)
         || '         l.labor_category, l.unit_price, l.quantity, l.discount_percent, l.package_id, l.visibility' || chr(10)
         || '  from public.ro_lines l' || chr(10)
         || '  where l.repair_order_id = p_repair_order_id and l.kind = ''done'' and l.line_type = ''package'';' || chr(10)
         || '  perform set_config(''rts.system'', '''', true);' || chr(10)
         || '  perform public.add_mission_lines(v_id);')
    ) as t(fn, old_text, new_text)
  loop
    select p.oid into strict v_oid
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fn;

    v_def := pg_get_functiondef(v_oid);
    v_new := replace(v_def, r.old_text, r.new_text);
    if v_new = v_def then
      raise exception '% : texte introuvable (%)', r.fn, r.old_text;
    end if;
    execute v_new;
  end loop;
end;
$$;
