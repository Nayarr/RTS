-- =============================================================================
-- Agent Direction : créer un client, un OR ou un devis
--
-- L'agent prépare, la direction valide (execute_agent_action), puis la création passe par les mêmes
-- fonctions que l'appli (create_repair_order, create_quote, build_quote_from_repair_order) : mêmes
-- contrôles, mêmes numéros. Un client ne se crée jamais au détour d'un OR ou d'un devis : il doit
-- déjà exister (ou sa création préparée être validée avant). Le devis reste un brouillon.
-- =============================================================================
alter table public.agent_actions drop constraint agent_actions_kind_check;
alter table public.agent_actions add constraint agent_actions_kind_check check (kind in (
  'appointment', 'ro_work', 'assign_technician', 'send_mail', 'send_mailing', 'vehicle_deadline',
  'schedule_order', 'appointment_change', 'order_to_invoice', 'invoice_draft', 'part_received',
  'new_client', 'new_order', 'new_quote'));

create function public.agent_create_record(p_kind text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_name text := btrim(coalesce(p_payload ->> 'client_name', ''));
  v_plate text := coalesce(p_payload ->> 'plate', '');
  v_client public.clients;
  v_vehicle public.vehicles;
  v_ro public.repair_orders;
  v_quote public.quotes;
  v_package public.service_packages;
  v_line jsonb;
  v_position integer := 0;
  v_rate numeric;
  v_vat numeric;
begin
  if not public.is_direction() then
    raise exception 'Réservé à la direction' using errcode = '42501';
  end if;

  if p_kind = 'new_client' then
    if exists (select 1 from public.clients where name_key = public.normalize_key(v_name)) then
      raise exception 'Le client « % » existe déjà', v_name using errcode = 'P0001';
    end if;
    if p_payload ->> 'siret' is not null and not public.is_valid_siret(p_payload ->> 'siret') then
      raise exception 'SIRET invalide' using errcode = '22023';
    end if;
    insert into public.clients (name, kind, civility, first_name, last_name, contact_name, email, phone,
                                billing_address, siret, notes)
    values (v_name, coalesce(p_payload ->> 'client_kind', 'pro')::public.client_kind, p_payload ->> 'civility',
            p_payload ->> 'first_name', p_payload ->> 'last_name', p_payload ->> 'contact_name',
            p_payload ->> 'email', p_payload ->> 'phone', p_payload ->> 'billing_address', p_payload ->> 'siret',
            p_payload ->> 'notes')
    returning * into v_client;
    return jsonb_build_object('client_id', v_client.id, 'link', '/clients/' || v_client.id);
  end if;

  -- Devis d'un OR : repris de ses travaux et de ses pièces
  if p_kind = 'new_quote' and p_payload ->> 'repair_order_id' is not null then
    select * into v_quote from public.quotes
     where id = public.build_quote_from_repair_order((p_payload ->> 'repair_order_id')::uuid);
    return jsonb_build_object('quote_id', v_quote.id, 'number', v_quote.number, 'link', '/devis/' || v_quote.id);
  end if;

  -- OR ou devis : client et véhicule
  if v_name <> '' then
    select * into v_client from public.clients where name_key = public.normalize_key(v_name);
    if not found then
      raise exception 'Le client « % » n''existe pas : valide d''abord sa création', v_name using errcode = 'P0002';
    end if;
  end if;
  if public.normalize_key(v_plate) <> '' then
    select * into v_vehicle from public.vehicles where plate_key = public.normalize_key(v_plate);
    if v_vehicle.client_id <> v_client.id then
      raise exception 'Le véhicule % est à un autre client', v_vehicle.plate using errcode = 'P0001';
    end if;
    if v_vehicle.id is null and v_client.id is null then
      raise exception 'Nouveau véhicule : indique le client' using errcode = '22023';
    end if;
  end if;

  if p_kind = 'new_order' then
    v_ro := public.create_repair_order(
      p_plate => v_plate,
      p_vehicle_type => coalesce(v_vehicle.vehicle_type, (p_payload ->> 'vehicle_type')::public.vehicle_type),
      p_client_name => v_client.name,
      p_requested_work => p_payload ->> 'requested_work',
      p_mileage => (p_payload ->> 'mileage')::integer,
      p_technician_id => (p_payload ->> 'technician_id')::uuid,
      p_planned_date => (p_payload ->> 'date')::date,
      p_planned_start => (p_payload ->> 'start_time')::time,
      p_planned_end => (p_payload ->> 'end_time')::time);
    insert into public.ro_events (repair_order_id, label, actor_id)
    values (v_ro.id, 'OR préparé par l''Agent Direction, validé par la direction', auth.uid());
    return jsonb_build_object('repair_order_id', v_ro.id, 'number', v_ro.number, 'link', '/or/' || v_ro.id);
  end if;

  if p_kind <> 'new_quote' then
    raise exception 'Création inconnue' using errcode = '22023';
  end if;
  v_quote := public.create_quote(
    p_client_name => v_client.name,
    p_plate => v_plate,
    p_vehicle_type => coalesce(v_vehicle.vehicle_type, (p_payload ->> 'vehicle_type')::public.vehicle_type, 'pl'));
  v_rate := public.labor_rate_for(v_quote.client_id, v_quote.vehicle_type);
  select default_vat_rate into v_vat from public.company_settings;

  for v_line in select value from jsonb_array_elements(coalesce(p_payload -> 'lines', '[]'::jsonb)) loop
    v_package := null;
    if v_line ->> 'type' = 'package' then
      select * into v_package from public.service_packages
       where id = (v_line ->> 'package_id')::uuid and is_active;
      if not found then
        raise exception 'Forfait introuvable' using errcode = 'P0002';
      end if;
    end if;
    insert into public.quote_lines (quote_id, section, position, line_type, description, unit_price, quantity,
                                    discount_percent, vat_rate, labor_category, estimated_hours, standard_hours,
                                    package_id)
    values (
      v_quote.id, 'planned', v_position, (v_line ->> 'type')::public.line_type,
      case when v_package.id is not null then concat_ws(e'\n', v_package.name, v_package.details)
           else v_line ->> 'description' end,
      case v_line ->> 'type'
        when 'labor' then coalesce((v_line ->> 'unit_price')::numeric, v_rate)
        when 'package' then v_package.price
        else (v_line ->> 'unit_price')::numeric
      end,
      coalesce((v_line ->> 'quantity')::numeric, 1),
      coalesce(v_client.discount_percent, 0), coalesce(v_vat, 20),
      case when v_line ->> 'type' in ('labor', 'package')
           then coalesce(v_package.category, v_quote.vehicle_type::text::public.labor_category) end,
      case when v_line ->> 'type' = 'labor' then (v_line ->> 'quantity')::numeric end,
      v_package.standard_hours, v_package.id);
    v_position := v_position + 1;
  end loop;
  return jsonb_build_object('quote_id', v_quote.id, 'number', v_quote.number, 'link', '/devis/' || v_quote.id);
end;
$$;

comment on function public.agent_create_record(text, jsonb) is
  'Création préparée par l''Agent Direction (client, OR, devis), appelée par execute_agent_action après validation.';
revoke execute on function public.agent_create_record(text, jsonb) from public, anon, authenticated;

-- execute_agent_action : les trois créations, et le numéro obtenu ajouté au résumé
do $migration$
declare
  v_def text := pg_get_functiondef('public.execute_agent_action(uuid)'::regprocedure);
  v_old text;
  v_new text;
begin
  v_old := '    else -- invoice_draft';
  v_new := $new$    elsif v_action.kind in ('new_client', 'new_order', 'new_quote') then
      v_result := public.agent_create_record(v_action.kind, v_payload);

    else -- invoice_draft$new$;
  if position(v_old in v_def) = 0 then
    raise exception 'Texte introuvable dans execute_agent_action : %', v_old;
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := $old$set status = 'done', decided_at = now(), result = v_result$old$;
  v_new := $new$set status = 'done', decided_at = now(), result = v_result,
           summary = left(summary || coalesce(' : ' || (v_result ->> 'number'), ''), 500)$new$;
  if position(v_old in v_def) = 0 then
    raise exception 'Texte introuvable dans execute_agent_action : %', v_old;
  end if;
  execute replace(v_def, v_old, v_new);
end;
$migration$;
