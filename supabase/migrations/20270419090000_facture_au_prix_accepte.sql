-- =============================================================================
-- La facture suit le devis accepté
--   * Ligne de l'OR présente au devis accepté : facturée au prix et à la remise acceptés par le client.
--     Les lignes ajoutées à l'OR après l'accord gardent leur prix et la remise du client.
--   * Travaux et pièces repris par l'OR créé depuis le devis : facturés sur ce nouvel OR seulement.
--   * Une ligne de devis n'est facturée qu'une fois : l'émission est refusée si elle l'est déjà.
--   * Un devis ne crée qu'un OR ; un devis refusé se rouvre d'abord.
--   * Devis complémentaire d'un OR facturé : ni envoi ni réponse.
-- =============================================================================

-- Conditions acceptées par le client pour une ligne d'OR ; aucune ligne si elle n'est pas à un devis accepté.
create function public.accepted_quote_terms(p_ro_line_id uuid)
returns table (unit_price numeric, discount_percent numeric)
language sql
stable
security definer
set search_path = ''
as $$
  -- Ligne venue du devis : elle en porte déjà le prix, modifiable ensuite par le bureau sur l'OR
  select case when ql.id = l.source_quote_line_id then coalesce(l.unit_price, ql.unit_price) else ql.unit_price end,
         case when ql.id = l.source_quote_line_id then l.discount_percent else ql.discount_percent end
  from public.ro_lines l
  join public.quote_lines ql on ql.id = l.source_quote_line_id or ql.source_ro_line_id = l.id
  join public.quotes q on q.id = ql.quote_id
  where l.id = p_ro_line_id and ql.line_type = l.line_type and q.status = 'accepted'
    and public.complement_line_decision(ql, q.status) = 'accepted'
  order by (ql.id = l.source_quote_line_id) desc nulls last, q.accepted_at desc nulls last, q.created_at desc
  limit 1;
$$;
revoke execute on function public.accepted_quote_terms(uuid) from public, anon, authenticated;

-- Travail à prévoir du devis accepté, repris par l'OR créé depuis ce devis.
create function public.ro_line_moved_by_quote(p_ro_line_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ro_lines l
    join public.quote_lines ql on ql.source_ro_line_id = l.id
    join public.quotes q on q.id = ql.quote_id
    where l.id = p_ro_line_id and ql.section = 'planned' and q.status = 'accepted'
      and q.resulting_repair_order_id <> l.repair_order_id);
$$;
revoke execute on function public.ro_line_moved_by_quote(uuid) from public, anon, authenticated;

-- Première ligne d'une facture déjà facturée ailleurs au titre de la même ligne de devis accepté
-- (autre facture encore due, ou autre OR de la même facture). Les lignes offertes ne comptent pas.
create function public.quote_line_billed_twice(p_invoice_id uuid)
returns table (description text, invoice_number text)
language sql
stable
security definer
set search_path = ''
as $$
  select split_part(il.description, E'\n', 1), i.number
  from public.invoice_lines il
  join public.ro_lines l on l.id = il.source_ro_line_id
  join public.quote_lines ql on ql.id = l.source_quote_line_id or ql.source_ro_line_id = l.id
  join public.quotes q on q.id = ql.quote_id and q.status = 'accepted'
  join public.ro_lines l2 on l2.source_quote_line_id = ql.id or l2.id = ql.source_ro_line_id
  join public.invoice_lines il2 on il2.source_ro_line_id = l2.id
  join public.invoices i on i.id = il2.invoice_id
  where il.invoice_id = p_invoice_id and il.net_ht > 0 and il2.net_ht > 0
    and ((i.id = p_invoice_id and l2.id <> l.id)
         or (i.id <> p_invoice_id and i.status = 'issued'
             and coalesce((select sum(c.total_ttc) from public.credit_notes c where c.invoice_id = i.id), 0)
                 < i.total_ttc - 0.01))
  order by il.position
  limit 1;
$$;
revoke execute on function public.quote_line_billed_twice(uuid) from public, anon, authenticated;

create or replace function public.build_invoice_draft(p_repair_order_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
             when l.line_type = 'labor' and h.hours is not null
               then coalesce(accepted.unit_price, terms.unit_price, l.unit_price, v_rate)
             else coalesce(terms.unit_price, l.unit_price)
           end,
           case when l.line_type = 'labor' and h.hours is not null then h.hours else l.quantity end,
           case when l.line_type = 'text' then 0
                -- Remise acceptée au devis, sinon la meilleure de la ligne et du client
                else coalesce(terms.discount_percent, greatest(l.discount_percent, v_discount)) end,
           v_vat,
           case when l.line_type in ('labor', 'package') then coalesce(l.labor_category, v_ro.vehicle_type::text::public.labor_category) end,
           l.standard_hours, coalesce(accepted.hours, l.billed_hours, h.hours), l.package_id, l.id
    from public.ro_lines l
    left join lateral public.accepted_quote_labor(l.id) accepted on true
    left join lateral public.accepted_quote_terms(l.id) terms on true
    cross join lateral (
      -- Le devis accepté passe devant, puis le barème, et seulement ensuite le temps du mécano
      select coalesce(accepted.hours, nullif(l.billed_hours, 0), nullif(l.standard_hours, 0),
                      nullif(l.estimated_hours, 0)) as hours
    ) h
    where l.repair_order_id = v_ro.id and l.kind = 'done' and l.line_type <> 'part'
      -- Tâche de l'atelier couverte par des forfaits : facturée par les forfaits
      and l.visibility <> 'workshop'
      and not public.ro_line_moved_by_quote(l.id)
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
    select v_invoice_id, v_ro.id, v_base + 3000 + l.position, 'part', l.description, coalesce(terms.unit_price, l.unit_price), l.quantity,
           coalesce(terms.discount_percent, greatest(l.discount_percent, v_discount)), v_vat, l.part_id, l.supplier_id, l.purchase_price, l.shipping_cost,
           l.brand, l.manufacturer_ref, l.oem_ref, l.vehicle_ref, l.id
    from public.ro_lines l
    left join lateral public.accepted_quote_terms(l.id) terms on true
    where l.repair_order_id = v_ro.id and l.line_type = 'part'
      and not public.ro_line_moved_by_quote(l.id);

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
$$;

create or replace function public.issue_invoice(p_invoice_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
  v_client public.clients;
  v_terms integer;
  v_today date := public.paris_date(now());
  v_ht numeric;
  v_vat numeric;
  v_number text;
  v_twice record;
begin
  perform public.assert_billing();

  select * into v_invoice from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;
  if v_invoice.status <> 'draft' then
    raise exception 'Cette facture est déjà émise (%)', v_invoice.number using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = p_invoice_id and line_type <> 'text') then
    raise exception 'La facture est vide' using errcode = 'P0001';
  end if;

  select * into v_client from public.clients where id = v_invoice.client_id;
  select payment_terms_days into v_terms from public.company_settings;

  select coalesce(sum(net_ht), 0) into v_ht from public.invoice_lines where invoice_id = p_invoice_id;
  select coalesce(sum(round(g.base * g.vat_rate / 100, 2)), 0) into v_vat
  from (
    select vat_rate, sum(net_ht) as base
    from public.invoice_lines
    where invoice_id = p_invoice_id and line_type <> 'text'
    group by vat_rate
  ) g;

  -- TVA sur la marge : prix de vente TTC sur la ligne ; TVA calculée sur la marge, gardée pour la comptabilité
  if v_invoice.vat_scheme = 'margin' then
    v_vat := public.invoice_margin_vat(v_ht, v_invoice.margin_purchase_price, v_invoice.margin_vat_rate);
    v_ht := v_ht - v_vat;
  end if;

  perform set_config('rts.issuing', 'on', true);
  v_number := public.next_document_number('invoice');

  -- Après la prise du numéro : deux émissions simultanées passent l'une après l'autre
  select * into v_twice from public.quote_line_billed_twice(p_invoice_id);
  if found then
    raise exception '« % » vient d''un devis accepté et est déjà facturé (%) : retire la ligne en double', v_twice.description,
      coalesce(v_twice.invoice_number, 'deux OR de cette facture') using errcode = 'P0001';
  end if;

  update public.invoices set
    status = 'issued',
    number = v_number,
    issued_at = now(),
    service_date = coalesce(service_date, v_today),
    -- Kilométrage de l'OR au moment de l'émission (facture d'un seul OR)
    mileage = coalesce((select max(r.mileage) from public.repair_orders r
                        join public.invoice_repair_orders iro on iro.repair_order_id = r.id
                        where iro.invoice_id = p_invoice_id
                        having count(*) = 1), mileage),
    due_date = public.invoice_due_date(v_client.account_type, v_client.direct_debit_day, v_today, v_terms),
    client_name = v_client.name,
    client_address = v_client.billing_address,
    client_siret = v_client.siret,
    client_country = v_client.country,
    client_foreign_id = v_client.foreign_id,
    client_email = v_client.email,
    total_ht = v_ht,
    total_vat = v_vat,
    total_ttc = v_ht + v_vat,
    issued_by = auth.uid()
  where id = p_invoice_id;

  update public.repair_orders r set status = 'invoiced'
  from public.invoice_repair_orders iro
  where iro.invoice_id = p_invoice_id and iro.repair_order_id = r.id;

  insert into public.ro_events (repair_order_id, label, actor_id)
  select iro.repair_order_id, 'Facture ' || v_number || ' émise', auth.uid()
  from public.invoice_repair_orders iro where iro.invoice_id = p_invoice_id;

  perform set_config('rts.issuing', '', true);
  return v_number;
end;
$$;

create or replace function public.create_repair_order_from_quote(p_quote_id uuid, p_technician_id uuid DEFAULT NULL::uuid, p_planned_date date DEFAULT NULL::date, p_planned_start time without time zone DEFAULT NULL::time without time zone, p_planned_end time without time zone DEFAULT NULL::time without time zone, p_inspection_required boolean DEFAULT false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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

  if exists (select 1 from public.repair_orders where origin_quote_id = p_quote_id) then
    raise exception 'Un OR a déjà été créé pour ce devis' using errcode = 'P0001';
  end if;

  if v_quote.status = 'refused' then
    raise exception 'Devis refusé : rouvre-le avant de créer l''OR' using errcode = 'P0001';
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
$$;

-- Devis complémentaire : ses travaux s'ajoutent à l'OR, impossible une fois l'OR facturé.
create function public.quotes_complement_order_billed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.parent_quote_id is not null and new.status is distinct from old.status
     and new.status in ('sent', 'accepted', 'refused')
     and not public.is_migration_context()
     and exists (select 1 from public.repair_orders
                 where id = new.complement_repair_order_id and status = 'invoiced') then
    raise exception 'L''OR de ce devis complémentaire est déjà facturé : fais un nouveau devis' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.quotes_complement_order_billed() from public, anon, authenticated;

create trigger quotes_complement_order_billed
  before update of status on public.quotes
  for each row execute function public.quotes_complement_order_billed();
