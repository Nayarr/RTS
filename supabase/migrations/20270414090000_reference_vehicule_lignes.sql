-- =============================================================================
-- Référence véhicule gardée sur les lignes de pièce (devis, OR, facture)
--
-- Saisie à l'ajout d'une pièce, elle était perdue quand la pièce n'était pas encore dans la base.
--   * quote_lines, ro_lines, invoice_lines : colonne vehicle_ref.
--   * Les copies entre documents (devis, OR, facture, duplication) la reprennent.
--   * Pièce posée sur un OR : la référence complète la fiche de la pièce si elle n'en a pas.
-- =============================================================================

alter table public.quote_lines add column vehicle_ref text;
alter table public.ro_lines add column vehicle_ref text;
alter table public.invoice_lines add column vehicle_ref text;
comment on column public.quote_lines.vehicle_ref is 'Véhicule de la pièce (ex. Volvo FH 500), saisi sur la ligne.';
comment on column public.ro_lines.vehicle_ref is 'Véhicule de la pièce (ex. Volvo FH 500), saisi sur la ligne.';
comment on column public.invoice_lines.vehicle_ref is 'Véhicule de la pièce (ex. Volvo FH 500), saisi sur la ligne.';

-- ---------------------------------------------------------------- Pièce posée sur un OR
create or replace function public.ro_lines_part_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.line_type = 'part'
     and (tg_op = 'INSERT'
          or new.part_id is distinct from old.part_id
          or new.oem_ref is distinct from old.oem_ref
          or new.manufacturer_ref is distinct from old.manufacturer_ref
          or new.brand is distinct from old.brand
          or new.line_type is distinct from old.line_type) then
    new.part_id := coalesce(
      public.part_link(new.part_id, new.description, new.oem_ref, new.brand, new.manufacturer_ref),
      new.part_id);
  end if;
  -- Référence véhicule saisie : complète la pièce qui n'en a pas (jamais remplacée)
  if new.line_type = 'part' and new.part_id is not null and nullif(btrim(new.vehicle_ref), '') is not null then
    update public.parts set vehicle_ref = btrim(new.vehicle_ref)
    where id = new.part_id and not is_tire and nullif(btrim(vehicle_ref), '') is null;
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------- Copies entre documents
create or replace function public.build_invoice_draft(p_repair_order_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_client_count integer;
  v_client_id uuid;
  v_invoice_id uuid;
  v_ro record;
  v_vat numeric;
  v_rate numeric;
  v_discount numeric;
  v_grouped boolean := cardinality(p_repair_order_ids) > 1;
  v_base integer;
begin
  perform public.assert_billing();

  if p_repair_order_ids is null or cardinality(p_repair_order_ids) = 0 then
    raise exception 'Aucun OR sélectionné' using errcode = '22023';
  end if;
  if (select count(*) from public.repair_orders where id = any (p_repair_order_ids)) <> cardinality(p_repair_order_ids) then
    raise exception 'OR introuvable' using errcode = 'P0002';
  end if;

  select count(distinct client_id), min(client_id::text)::uuid into v_client_count, v_client_id
  from public.repair_orders where id = any (p_repair_order_ids);
  if exists (select 1 from public.repair_orders where id = any (p_repair_order_ids) and client_id is null) then
    raise exception 'Renseigne le client de l''OR avant de facturer' using errcode = 'P0001';
  end if;
  if v_client_count <> 1 then
    raise exception 'Les OR d''une facture groupée doivent appartenir au même client' using errcode = 'P0001';
  end if;

  -- Un brouillon existe déjà pour cet OR seul : on le reprend.
  if not v_grouped then
    select i.id into v_invoice_id
    from public.invoices i
    join public.invoice_repair_orders iro on iro.invoice_id = i.id
    where i.status = 'draft' and iro.repair_order_id = p_repair_order_ids[1]
      and (select count(*) from public.invoice_repair_orders x where x.invoice_id = i.id) = 1
    limit 1;
    if v_invoice_id is not null then
      return v_invoice_id;
    end if;
  end if;

  for v_ro in select id from public.repair_orders where id = any (p_repair_order_ids) loop
    perform public.apply_package_keywords(v_ro.id);
  end loop;

  select default_vat_rate into v_vat from public.company_settings;
  select coalesce(discount_percent, 0) into v_discount from public.clients where id = v_client_id;

  insert into public.invoices (client_id, vehicle_label, mileage)
  select v_client_id,
         case when v_grouped then 'Plusieurs véhicules (' || cardinality(p_repair_order_ids) || ')' else v.plate end,
         case when v_grouped then null else r.mileage end
  from public.repair_orders r join public.vehicles v on v.id = r.vehicle_id
  where r.id = p_repair_order_ids[1]
  returning id into v_invoice_id;

  insert into public.invoice_repair_orders (invoice_id, repair_order_id)
  select v_invoice_id, unnest(p_repair_order_ids);

  for v_ro in
    select r.*, v.plate, t.ord
    from unnest(p_repair_order_ids) with ordinality as t(id, ord)
    join public.repair_orders r on r.id = t.id
    join public.vehicles v on v.id = r.vehicle_id
    order by t.ord
  loop
    v_base := (v_ro.ord::integer - 1) * 10000;
    v_rate := public.labor_rate_for(v_client_id, v_ro.vehicle_type);

    -- En-tête de l'OR (facture groupée)
    if v_grouped then
      insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description)
      values (v_invoice_id, v_ro.id, v_base, 'text',
              v_ro.number || ' · ' || v_ro.plate || coalesce(' · ' || v_ro.mileage || ' km', ''));
    end if;

    -- Travaux effectués
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                      discount_percent, vat_rate, labor_category, standard_hours, billed_hours, package_id,
                                      source_ro_line_id)
    select v_invoice_id, v_ro.id, v_base + 100 + l.position, l.line_type, l.description,
           case
             when l.line_type = 'package' then l.unit_price
             when l.line_type = 'labor' and h.hours is not null then coalesce(accepted.unit_price, l.unit_price, v_rate)
             else l.unit_price
           end,
           case when l.line_type = 'labor' and h.hours is not null then h.hours else l.quantity end,
           case when l.line_type = 'text' then 0 else greatest(l.discount_percent, v_discount) end,
           v_vat,
           case when l.line_type in ('labor', 'package') then coalesce(l.labor_category, v_ro.vehicle_type::text::public.labor_category) end,
           l.standard_hours, coalesce(accepted.hours, l.billed_hours, h.hours), l.package_id, l.id
    from public.ro_lines l
    left join lateral public.accepted_quote_labor(l.id) accepted on true
    cross join lateral (
      -- Le devis accepté passe devant, puis le barème, et seulement ensuite le temps du mécano
      select coalesce(accepted.hours, nullif(l.billed_hours, 0), nullif(l.standard_hours, 0),
                      nullif(l.estimated_hours, 0)) as hours
    ) h
    where l.repair_order_id = v_ro.id and l.kind = 'done' and l.line_type <> 'part'
      -- Tâche de l'atelier couverte par des forfaits : facturée par les forfaits
      and l.visibility <> 'workshop'
      and (btrim(l.description) <> '' or l.unit_price is not null);

    -- Travaux conseillés refusés par le client (devis complémentaire) : mention sans montant
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description)
    select v_invoice_id, v_ro.id, v_base + 2900, 'text', m.mention
    from (select public.refused_work_mention(v_ro.id) as mention) m
    where m.mention is not null;

    -- Pièces de l'OR
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                      discount_percent, vat_rate, part_id, supplier_id, purchase_price, shipping_cost,
                                      brand, manufacturer_ref, oem_ref, vehicle_ref, source_ro_line_id)
    select v_invoice_id, v_ro.id, v_base + 3000 + l.position, 'part', l.description, l.unit_price, l.quantity,
           greatest(l.discount_percent, v_discount), v_vat, l.part_id, l.supplier_id, l.purchase_price, l.shipping_cost,
           l.brand, l.manufacturer_ref, l.oem_ref, l.vehicle_ref, l.id
    from public.ro_lines l
    where l.repair_order_id = v_ro.id and l.line_type = 'part';

    -- Sous-traitance refacturée
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                      discount_percent, vat_rate, supplier_id, purchase_price, source_subcontract_id)
    select v_invoice_id, v_ro.id, v_base + 5000 + (row_number() over (order by s.sent_on, s.created_at))::integer,
           'subcontract', 'Sous-traitance : ' || s.service, s.resale_price_ht, 1, v_discount, v_vat,
           s.supplier_id, s.cost_ht, s.id
    from public.subcontracts s
    where s.repair_order_id = v_ro.id;

    -- Déplacement (dépannage extérieur) : une ligne, prix de la zone ou du temps de trajet
    if v_ro.intervention_type = 'roadside' then
      insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity, discount_percent, vat_rate)
      select v_invoice_id, v_ro.id, v_base + 7000, 'travel',
             t.label || coalesce(' · ' || nullif(v_ro.roadside_address, ''), ''),
             coalesce(t.price, 0), 1, v_discount, v_vat
      from public.roadside_travel(v_ro.roadside_km, v_ro.roadside_minutes, v_ro.roadside_price_ht) t;
    end if;

    -- Consommables
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                      discount_percent, vat_rate, purchase_price, source_ro_consumable_id)
    select v_invoice_id, v_ro.id, v_base + 8000 + (row_number() over (order by c.created_at))::integer,
           'consumable', k.name || ' (' || c.quantity || ' ' || c.unit || ')', c.unit_sale_price, c.quantity,
           v_discount, v_vat, c.unit_purchase_price, c.id
    from public.ro_consumables c
    join public.consumables k on k.id = c.consumable_id
    where c.repair_order_id = v_ro.id;
  end loop;

  return v_invoice_id;
end;
$function$;

create or replace function public.create_repair_order_from_quote(p_quote_id uuid, p_technician_id uuid DEFAULT NULL::uuid, p_planned_date date DEFAULT NULL::date, p_planned_start time without time zone DEFAULT NULL::time without time zone, p_planned_end time without time zone DEFAULT NULL::time without time zone, p_inspection_required boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.quotes;
  v_ro_id uuid;
  v_summary text;
  v_standalone boolean;
begin
  perform public.assert_office();
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;

  v_standalone := v_quote.repair_order_id is null;
  if not v_standalone then
    if v_quote.status <> 'accepted' then
      raise exception 'Le devis doit être accepté avant de créer l''OR' using errcode = 'P0001';
    end if;
    if v_quote.resulting_repair_order_id is not null then
      raise exception 'Un OR a déjà été créé pour ce devis' using errcode = 'P0001';
    end if;
  end if;
  if v_quote.vehicle_id is null then
    raise exception 'Renseigne l''immatriculation avant de créer l''OR' using errcode = 'P0001';
  end if;
  if v_quote.merged_into_repair_order_id is not null then
    raise exception 'Ce devis a déjà été rattaché à un OR' using errcode = 'P0001';
  end if;
  if p_planned_end is not null and (p_planned_start is null or p_planned_end <= p_planned_start) then
    raise exception 'L''heure de fin doit être après l''heure de début' using errcode = '22023';
  end if;

  select string_agg(split_part(description, E'\n', 1), E'\n' order by position) into v_summary
  from public.quote_lines where quote_id = p_quote_id and section = 'planned'
    -- Tâches à faire : main d'œuvre et forfaits ; les pièces restent dans les pièces de l'OR,
    -- les forfaits « devis et facture seulement » ne sont pas des tâches du technicien
    and line_type not in ('text', 'consumable', 'part', 'travel')
    and not public.package_is_quote_only(coalesce(package_id, public.tyre_package_for(description, v_quote.vehicle_type)));

  -- Technicien et date posés dès la création : la notification au technicien annonce le début prévu.
  insert into public.repair_orders (vehicle_id, client_id, vehicle_type, technician_id, requested_work,
                                    planned_date, planned_start, planned_end,
                                    origin_repair_order_id, origin_quote_id, inspection_required)
  values (v_quote.vehicle_id, v_quote.client_id, v_quote.vehicle_type, p_technician_id,
          coalesce(nullif(v_summary, ''), 'Travaux issus du devis ' || coalesce(v_quote.number, '')),
          case when p_planned_start is not null then coalesce(p_planned_date, current_date) else p_planned_date end,
          p_planned_start, p_planned_end,
          v_quote.repair_order_id, v_quote.id, coalesce(p_inspection_required, false))
  returning id into v_ro_id;

  -- Dépannage porté par le devis : cet OR le facturera (une seule ligne, à sa facture)
  if v_quote.roadside_address is not null then
    update public.repair_orders
       set intervention_type = 'roadside', roadside_address = v_quote.roadside_address,
           roadside_km = v_quote.roadside_km, roadside_minutes = v_quote.roadside_minutes,
           roadside_price_ht = v_quote.roadside_price_ht
     where id = v_ro_id;
  end if;

  perform set_config('rts.system', 'on', true);
  -- Travaux du devis -> travaux effectués : facturés au temps du devis, temps réel à saisir par le technicien
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, standard_hours,
                               billed_hours, labor_category, unit_price, quantity, discount_percent, package_id,
                               source_quote_line_id, visibility)
  select v_ro_id, 'done', ql.position, ql.line_type, ql.description,
         -- Temps réel : saisi par le technicien (exigé avant « Travaux terminés »)
         null,
         ql.standard_hours,
         -- Facturation : le temps du devis accepté, quel que soit le temps réel
         -- (main d'œuvre : les heures acceptées par le client sont la quantité du devis)
         case when ql.line_type = 'labor'
              then coalesce(nullif(ql.quantity, 0), ql.billed_hours, ql.standard_hours, ql.estimated_hours)
              when ql.line_type = 'package'
              then coalesce(ql.billed_hours, ql.standard_hours, ql.estimated_hours) end,
         ql.labor_category, ql.unit_price, ql.quantity, ql.discount_percent, coalesce(ql.package_id, public.tyre_package_for(ql.description, v_quote.vehicle_type)),
         ql.id,
         case when public.package_is_quote_only(coalesce(ql.package_id, public.tyre_package_for(ql.description, v_quote.vehicle_type)))
              then 'quote' else 'all' end
  from public.quote_lines ql
  where ql.quote_id = p_quote_id and ql.section = 'planned' and ql.line_type in ('labor', 'package', 'text');
  -- Forfaits des pneus (devis seulement) : une tâche « Remplacement Pneus … » par position pour le
  -- technicien, avec le barème de la position, non refacturée (les forfaits le sont)
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, standard_hours, labor_category,
                               visibility)
  select v_ro_id, 'done', min(ql.position), 'labor', 'Remplacement Pneus ' || t.pos,
         case when t.pos = 'arrière' and v_quote.vehicle_type <> 'vul' then 1 else 0.5 end,
         min(ql.labor_category::text)::public.labor_category, 'workshop'
  from public.quote_lines ql
  join public.service_packages p
    on p.id = coalesce(ql.package_id, public.tyre_package_for(ql.description, v_quote.vehicle_type)) and p.quote_only and p.trigger_fields && array[
         'pneus.avant_etat', 'pneus.milieu_etat', 'pneus.arriere_etat', 'pneus.essieu_etat']
  cross join lateral (select substring(split_part(ql.description, E'\n', 1) from '\(([^)]+)\)$') as pos) t
  where ql.quote_id = p_quote_id and ql.section = 'planned' and t.pos is not null
  group by t.pos;
  -- Pièces : à commander, comme avant
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity, unit_price,
                               discount_percent, part_id, supplier_id, purchase_price, shipping_cost, brand,
                               manufacturer_ref, oem_ref, vehicle_ref, order_status, source_quote_line_id)
  select v_ro_id, 'planned', ql.position, ql.line_type, ql.description, ql.quantity, ql.unit_price,
         ql.discount_percent, ql.part_id, ql.supplier_id, ql.purchase_price, ql.shipping_cost, ql.brand,
         ql.manufacturer_ref, ql.oem_ref, ql.vehicle_ref, 'to_order'::public.part_order_status, ql.id
  from public.quote_lines ql
  where ql.quote_id = p_quote_id and ql.section = 'planned' and ql.line_type = 'part';
  perform set_config('rts.system', '', true);

  if v_standalone then
    update public.quotes set repair_order_id = v_ro_id where id = p_quote_id;
  else
    update public.quotes set resulting_repair_order_id = v_ro_id where id = p_quote_id;
    insert into public.ro_events (repair_order_id, label, actor_id)
    select v_quote.repair_order_id,
           'Devis accepté · nouvel OR ' || r.number || ' créé', auth.uid()
    from public.repair_orders r where r.id = v_ro_id;
  end if;
  return v_ro_id;
end;
$function$;

create or replace function public.quotes_complement_response()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ro public.repair_orders;
  v_next integer;
  v_accepted integer;
  v_refused integer;
  v_refused_labels text;
  v_body text;
begin
  if new.parent_quote_id is null or new.status not in ('accepted', 'refused')
     or old.status in ('accepted', 'refused') then
    return null;
  end if;
  select * into v_ro from public.repair_orders where id = new.complement_repair_order_id for update;
  if not found then
    return null;
  end if;

  perform set_config('rts.system', 'on', true);
  if new.responded_at is null then
    update public.quotes
       set responded_at = now(),
           response_channel = coalesce(response_channel, case when signature_file_id is not null then 'kiosk' else 'online' end)
     where id = new.id;
  end if;

  select coalesce(max(position), -1) + 1 into v_next
  from public.ro_lines where repair_order_id = v_ro.id and kind = 'done';

  -- Travail signalé par le technicien et accepté : il passe dans ses travaux effectués,
  -- facturé au temps du devis, temps réel à saisir
  update public.ro_lines l
     set kind = 'done', position = v_next + ql.position, line_type = ql.line_type, description = ql.description,
         estimated_hours = null, estimate_is_minimum = false, standard_hours = ql.standard_hours,
         billed_hours = case when ql.line_type = 'labor'
                             then coalesce(nullif(ql.quantity, 0), ql.billed_hours, ql.standard_hours, ql.estimated_hours)
                             when ql.line_type = 'package'
                             then coalesce(ql.billed_hours, ql.standard_hours, ql.estimated_hours) end,
         labor_category = ql.labor_category, unit_price = ql.unit_price, quantity = ql.quantity,
         discount_percent = ql.discount_percent, package_id = ql.package_id, source_quote_line_id = ql.id,
         approval_requested_at = null
    from public.quote_lines ql
   where ql.quote_id = new.id and ql.source_ro_line_id = l.id and l.repair_order_id = v_ro.id
     and ql.line_type in ('labor', 'package', 'text')
     and public.complement_line_decision(ql, new.status) = 'accepted';

  -- Autres travaux acceptés (ajoutés au devis par le bureau)
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, standard_hours,
                               billed_hours, labor_category, unit_price, quantity, discount_percent, package_id,
                               source_quote_line_id)
  select v_ro.id, 'done', v_next + ql.position, ql.line_type, ql.description, null, ql.standard_hours,
         case when ql.line_type = 'labor'
              then coalesce(nullif(ql.quantity, 0), ql.billed_hours, ql.standard_hours, ql.estimated_hours)
              when ql.line_type = 'package'
              then coalesce(ql.billed_hours, ql.standard_hours, ql.estimated_hours) end,
         ql.labor_category, ql.unit_price, ql.quantity, ql.discount_percent, ql.package_id, ql.id
  from public.quote_lines ql
  where ql.quote_id = new.id and ql.line_type in ('labor', 'package')
    and public.complement_line_decision(ql, new.status) = 'accepted'
    and not exists (select 1 from public.ro_lines l where l.source_quote_line_id = ql.id);

  -- Pièces acceptées : à commander, comme à la création d'un OR depuis un devis
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity, unit_price,
                               discount_percent, part_id, supplier_id, purchase_price, shipping_cost, brand,
                               manufacturer_ref, oem_ref, vehicle_ref, order_status, source_quote_line_id)
  select v_ro.id, 'planned', 1000 + ql.position, 'part', ql.description, ql.quantity, ql.unit_price,
         ql.discount_percent, ql.part_id, ql.supplier_id, ql.purchase_price, ql.shipping_cost, ql.brand,
         ql.manufacturer_ref, ql.oem_ref, ql.vehicle_ref, 'to_order'::public.part_order_status, ql.id
  from public.quote_lines ql
  where ql.quote_id = new.id and ql.line_type = 'part'
    and public.complement_line_decision(ql, new.status) = 'accepted';

  -- Travail signalé et refusé : retiré des « à prévoir » (la mention reste sur le devis, la facture
  -- et l'historique du véhicule)
  delete from public.ro_lines l
   using public.quote_lines ql
   where ql.quote_id = new.id and ql.source_ro_line_id = l.id and l.repair_order_id = v_ro.id
     and l.kind = 'planned' and public.complement_line_decision(ql, new.status) = 'refused';

  -- Travail signalé que le bureau n'a pas mis au devis : redevient un simple « à prévoir »
  update public.ro_lines set approval_requested_at = null
   where repair_order_id = v_ro.id and approval_requested_at is not null;
  perform set_config('rts.system', '', true);

  update public.repair_orders set awaiting_approval_since = null where id = v_ro.id;

  select count(*) filter (where public.complement_line_decision(ql, new.status) = 'accepted'),
         count(*) filter (where public.complement_line_decision(ql, new.status) = 'refused'),
         string_agg(split_part(ql.description, E'\n', 1), ', ' order by ql.position)
           filter (where public.complement_line_decision(ql, new.status) = 'refused')
    into v_accepted, v_refused, v_refused_labels
  from public.quote_lines ql
  where ql.quote_id = new.id and ql.line_type <> 'text';

  insert into public.ro_events (repair_order_id, label, actor_id)
  values (v_ro.id,
          'Devis complémentaire ' || coalesce(new.number, '') || ' : '
            || case when v_refused = 0 then 'accepté'
                    when v_accepted = 0 then 'refusé'
                    else v_accepted || ' ligne(s) acceptée(s), ' || v_refused || ' refusée(s)' end
            || ' · OR repris',
          auth.uid());
  if v_refused > 0 then
    insert into public.ro_events (repair_order_id, label, actor_id)
    values (v_ro.id, 'Travaux conseillés refusés par le client : ' || v_refused_labels, auth.uid());
  end if;

  v_body := case when v_refused = 0 then 'Le client a accepté le travail en plus. Tu peux reprendre.'
                 when v_accepted = 0 then 'Le client a refusé : ' || v_refused_labels || '. Ne le fais pas, tu peux reprendre le reste.'
                 else 'Accepté en partie. Refusé : ' || v_refused_labels || '. Tu peux reprendre.' end;
  perform public.notify_complement_technician(v_ro, v_body);
  return null;
end;
$function$;

create or replace function public.merge_quote_into_repair_order(p_quote_id uuid, p_repair_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.quotes;
  v_offset integer;
begin
  perform public.assert_office();
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;
  if v_quote.repair_order_id is not null or v_quote.merged_into_repair_order_id is not null then
    raise exception 'Seul un devis sans OR peut être rattaché' using errcode = 'P0001';
  end if;

  select coalesce(max(position) + 1, 0) into v_offset
  from public.ro_lines where repair_order_id = p_repair_order_id and kind = 'planned';

  perform set_config('rts.system', 'on', true);
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, standard_hours,
                               billed_hours, labor_category, unit_price, quantity, discount_percent, package_id, part_id,
                               supplier_id, purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref,
                               order_status, source_quote_line_id, visibility)
  select p_repair_order_id, 'planned', v_offset + ql.position, ql.line_type, ql.description, ql.estimated_hours,
         ql.standard_hours, ql.billed_hours, ql.labor_category, ql.unit_price, ql.quantity, ql.discount_percent,
         coalesce(ql.package_id, public.tyre_package_for(ql.description, v_quote.vehicle_type)), ql.part_id, ql.supplier_id, ql.purchase_price, ql.shipping_cost, ql.brand,
         ql.manufacturer_ref, ql.oem_ref, ql.vehicle_ref,
         case when ql.line_type = 'part' then 'to_order'::public.part_order_status end, ql.id,
         case when public.package_is_quote_only(coalesce(ql.package_id, public.tyre_package_for(ql.description, v_quote.vehicle_type)))
              then 'quote' else 'all' end
  from public.quote_lines ql
  where ql.quote_id = p_quote_id and ql.line_type in ('labor', 'package', 'part', 'text');
  perform set_config('rts.system', '', true);

  if v_quote.roadside_address is not null then
    update public.repair_orders
       set intervention_type = 'roadside', roadside_address = v_quote.roadside_address,
           roadside_km = v_quote.roadside_km, roadside_minutes = v_quote.roadside_minutes,
           roadside_price_ht = v_quote.roadside_price_ht
     where id = p_repair_order_id and intervention_type <> 'roadside';
  end if;

  update public.quotes set merged_into_repair_order_id = p_repair_order_id where id = p_quote_id;
  insert into public.ro_events (repair_order_id, label, actor_id)
  values (p_repair_order_id, 'Travaux repris depuis le devis ' || coalesce(v_quote.number, 'sans numéro'), auth.uid());
end;
$function$;

create or replace function public.duplicate_invoice(p_invoice_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice public.invoices;
  v_id uuid;
begin
  perform public.assert_billing();
  select * into v_invoice from public.invoices where id = p_invoice_id;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;

  insert into public.invoices (client_id, vehicle_label, mileage, maintenance_contract_id, created_by)
  values (v_invoice.client_id, v_invoice.vehicle_label, v_invoice.mileage, v_invoice.maintenance_contract_id,
          auth.uid())
  returning id into v_id;

  insert into public.invoice_repair_orders (invoice_id, repair_order_id)
  select v_id, repair_order_id from public.invoice_repair_orders where invoice_id = p_invoice_id;

  insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, quantity,
                                    unit_price, discount_percent, vat_rate, labor_category, labor_rate_id, package_id, part_id,
                                    purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref, supplier_id,
                                    standard_hours, billed_hours)
  select v_id, repair_order_id, position, line_type, description, quantity, unit_price, discount_percent, vat_rate,
         labor_category, labor_rate_id, package_id, part_id, purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref,
         supplier_id, standard_hours, billed_hours
  from public.invoice_lines where invoice_id = p_invoice_id
  order by position;
  return v_id;
end;
$function$;

create or replace function public.build_quote_from_repair_order(p_repair_order_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ro public.repair_orders;
  v_quote_id uuid;
  v_rate numeric;
  v_discount numeric;
  v_vat numeric;
begin
  perform public.assert_billing();
  select * into v_ro from public.repair_orders where id = p_repair_order_id;
  if not found then
    raise exception 'OR introuvable' using errcode = 'P0002';
  end if;

  perform public.apply_package_keywords(p_repair_order_id);

  select q.id into v_quote_id
  from public.quotes q
  where q.repair_order_id = p_repair_order_id
    and q.status not in ('accepted', 'refused')
    and q.merged_into_repair_order_id is null
  order by q.created_at desc
  limit 1;

  if v_quote_id is null then
    insert into public.quotes (repair_order_id, client_id, vehicle_id, vehicle_type)
    values (p_repair_order_id, v_ro.client_id, v_ro.vehicle_id, v_ro.vehicle_type)
    returning id into v_quote_id;
  end if;

  v_rate := public.labor_rate_for(v_ro.client_id, v_ro.vehicle_type);
  select coalesce(discount_percent, 0) into v_discount from public.clients where id = v_ro.client_id;
  v_discount := coalesce(v_discount, 0);
  select default_vat_rate into v_vat from public.company_settings;

  insert into public.quote_lines (
    quote_id, section, position, line_type, description, unit_price, quantity, discount_percent, vat_rate,
    labor_category, estimated_hours, standard_hours, billed_hours, package_id, part_id, supplier_id,
    purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref, source_ro_line_id)
  select
    v_quote_id,
    case l.kind when 'done' then 'done'::public.quote_section else 'planned' end,
    l.position,
    l.line_type,
    l.description,
    case
      when l.line_type = 'package' then l.unit_price
      when l.line_type = 'labor' then case when h.hours is not null then coalesce(l.unit_price, v_rate) else l.unit_price end
      when l.line_type = 'part' then l.unit_price
    end,
    case when l.line_type = 'labor' and h.hours is not null then h.hours else l.quantity end,
    case when l.line_type = 'text' then 0 else greatest(l.discount_percent, v_discount) end,
    v_vat,
    case when l.line_type in ('labor', 'package') then coalesce(l.labor_category, v_ro.vehicle_type::text::public.labor_category) end,
    l.estimated_hours, l.standard_hours, l.billed_hours, l.package_id, l.part_id, l.supplier_id,
    l.purchase_price, l.shipping_cost, l.brand, l.manufacturer_ref, l.oem_ref, l.vehicle_ref, l.id
  from public.ro_lines l
  cross join lateral (
    select coalesce(nullif(l.billed_hours, 0), nullif(l.standard_hours, 0), nullif(l.estimated_hours, 0)) as hours
  ) h
  where l.repair_order_id = p_repair_order_id
    -- Tâche de l'atelier couverte par des forfaits (remplacement des pneus) : pas au devis
    and l.visibility <> 'workshop'
    and not exists (select 1 from public.quote_lines ql where ql.quote_id = v_quote_id and ql.source_ro_line_id = l.id)
    -- Ligne retirée à la main du devis : elle ne revient pas
    and not (l.id = any (select unnest(q.removed_ro_line_ids) from public.quotes q where q.id = v_quote_id));

  -- Déplacement du dépannage : une ligne avec le lieu, comme à la facture
  if v_ro.intervention_type = 'roadside'
     and not exists (select 1 from public.quote_lines where quote_id = v_quote_id and line_type = 'travel')
     and not (select q.roadside_line_removed from public.quotes q where q.id = v_quote_id) then
    insert into public.quote_lines (quote_id, section, position, line_type, description, unit_price, quantity,
                                    discount_percent, vat_rate)
    select v_quote_id, 'planned',
           coalesce((select max(position) + 1 from public.quote_lines
                     where quote_id = v_quote_id and section = 'planned'), 0),
           'travel', t.label || coalesce(' · ' || nullif(v_ro.roadside_address, ''), ''), t.price, 1, v_discount, v_vat
    from public.roadside_travel(v_ro.roadside_km, v_ro.roadside_minutes, v_ro.roadside_price_ht) t
    where t.price is not null;
  end if;

  update public.quotes set status = 'in_progress'
   where id = v_quote_id and status = 'draft'
     and exists (select 1 from public.quote_lines where quote_id = v_quote_id);

  return v_quote_id;
end;
$function$;

create or replace function public.duplicate_quote(p_quote_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.quotes;
  v_id uuid;
begin
  perform public.assert_billing();
  select * into v_quote from public.quotes where id = p_quote_id;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;

  insert into public.quotes (client_id, vehicle_id, vehicle_type, repair_order_id, notes, created_by)
  values (v_quote.client_id, v_quote.vehicle_id, v_quote.vehicle_type, v_quote.repair_order_id, v_quote.notes,
          auth.uid())
  returning id into v_id;

  update public.quotes
     set roadside_address = v_quote.roadside_address, roadside_km = v_quote.roadside_km,
         roadside_minutes = v_quote.roadside_minutes, roadside_price_ht = v_quote.roadside_price_ht
   where id = v_id;

  insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price,
                                  discount_percent, vat_rate, labor_category, labor_rate_id, package_id, part_id, purchase_price,
                                  shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref, supplier_id, standard_hours,
                                  estimated_hours, billed_hours)
  select v_id, section, position, line_type, description, quantity, unit_price, discount_percent, vat_rate,
         labor_category, labor_rate_id, package_id, part_id, purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref,
         supplier_id, standard_hours, estimated_hours, billed_hours
  from public.quote_lines where quote_id = p_quote_id
  order by position;
  return v_id;
end;
$function$;
