-- =============================================================================
-- Avoirs et copies de factures
--   * Avoir de toute une facture : les pneus vendus reviennent en stock si le bureau le demande.
--   * Vente à la TVA sur la marge : avoir réparti entre HT et TVA comme la facture ; pas de copie.
--   * Copie d'une facture ou d'un devis : « Fournitures et recyclage » une seule fois, exonération de TVA gardée.
--   * Contrat d'entretien : un mois n'est facturé qu'une fois, copie comprise.
--   * OR facturé à 0 € : pas de seconde facture à 0 €.
--   * Rentabilité et performance : factures annulées par un avoir retirées, avoirs partiels déduits.
--   * Exonération retirée d'un brouillon : chaque ligne reprend son taux de TVA.
-- =============================================================================

-- ------------------------------------------------------------ Avoirs : TVA sur la marge et pneus
alter table public.credit_notes
  add column margin_vat numeric(12,2),
  add column restock_tires boolean not null default false;
comment on column public.credit_notes.margin_vat is
  'TVA sur la marge reprise par l''avoir (vente d''un véhicule d''occasion) ; vide pour les autres avoirs.';
comment on column public.credit_notes.restock_tires is
  'Avoir de toute la facture : les pneus vendus reviennent en stock.';
alter table public.credit_notes
  alter column total_vat set expression as (coalesce(margin_vat, round(amount_ht * vat_rate / 100, 2)));
alter table public.credit_notes
  alter column total_ttc set expression as (amount_ht + coalesce(margin_vat, round(amount_ht * vat_rate / 100, 2)));

-- Passe après credit_notes_before_insert (ordre alphabétique), qui verrouille la facture et contrôle le total.
-- Le bureau saisit le prix TTC à créditer, comme sur la facture.
create function public.credit_notes_margin_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
  v_ttc numeric := new.amount_ht;
  v_credited_ttc numeric;
  v_credited_vat numeric;
begin
  if public.is_migration_context() then
    return new;
  end if;
  new.margin_vat := null;
  select * into v_invoice from public.invoices where id = new.invoice_id;
  if v_invoice.vat_scheme <> 'margin' then
    return new;
  end if;
  if new.vat_rate <> 0 then
    raise exception 'TVA sur la marge : indique le montant TTC, avec une TVA à 0 %%' using errcode = 'P0001';
  end if;
  select coalesce(sum(total_ttc), 0), coalesce(sum(total_vat), 0) into v_credited_ttc, v_credited_vat
  from public.credit_notes where invoice_id = new.invoice_id;
  -- Dernier avoir : tout le reste de la TVA, sans écart d'arrondi
  new.margin_vat := case
    when v_credited_ttc + v_ttc >= v_invoice.total_ttc - 0.01 then greatest(v_invoice.total_vat - v_credited_vat, 0)
    else round(v_invoice.total_vat * v_ttc / v_invoice.total_ttc, 2) end;
  new.amount_ht := v_ttc - new.margin_vat;
  return new;
end;
$$;
revoke execute on function public.credit_notes_margin_vat() from public, anon, authenticated;
create trigger credit_notes_margin_vat
  before insert on public.credit_notes
  for each row execute function public.credit_notes_margin_vat();

create function public.credit_notes_restock_tires()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Avoir partiel : le stock ne bouge pas (correction à la main dans le stock des pneus)
  if (select coalesce(sum(c.total_ttc), 0) from public.credit_notes c where c.invoice_id = new.invoice_id)
     < (select i.total_ttc - 0.01 from public.invoices i where i.id = new.invoice_id) then
    return null;
  end if;
  insert into public.tire_movements (tire_id, quantity, reason, repair_order_id, note, created_by)
  select m.tire_id, -m.quantity, 'correction', m.repair_order_id, 'Avoir ' || new.number || ' : pneus remis en stock',
         new.created_by
  from public.tire_movements m
  where m.invoice_id = new.invoice_id and m.reason = 'sale' and m.quantity < 0;
  return null;
end;
$$;
revoke execute on function public.credit_notes_restock_tires() from public, anon, authenticated;
create trigger credit_notes_restock_tires
  after insert on public.credit_notes
  for each row when (new.restock_tires) execute function public.credit_notes_restock_tires();

-- ------------------------------------------------------------ Exonération de TVA : taux d'origine gardé
alter table public.invoice_lines add column vat_rate_before_exempt numeric(5,2);
comment on column public.invoice_lines.vat_rate_before_exempt is
  'Taux de la ligne avant l''exonération de la facture, repris si l''exonération est retirée.';

create or replace function public.invoice_lines_vat_exempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.invoices where id = new.invoice_id and vat_exempt and status = 'draft') then
    if new.vat_rate <> 0 then
      new.vat_rate_before_exempt := new.vat_rate;
    end if;
    new.vat_rate := 0;
  end if;
  return new;
end;
$$;

create or replace function public.set_invoice_vat_exempt(p_invoice_id uuid, p_exempt boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
  v_client public.clients;
  v_settings public.company_settings;
begin
  perform public.assert_billing();
  select * into v_invoice from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;
  if v_invoice.status <> 'draft' then
    raise exception 'Une facture émise ne change plus de TVA (faire un avoir)' using errcode = 'P0001';
  end if;
  select * into v_client from public.clients where id = v_invoice.client_id;
  select * into v_settings from public.company_settings;

  update public.invoices
     set vat_exempt = p_exempt,
         client_vat_number = case when p_exempt then v_client.vat_number end,
         vat_exempt_mention = case
           when not p_exempt then null
           else coalesce(public.client_vat_exemption(v_client.id),
                         case when v_client.vat_number is not null
                                   and public.is_eu_vat_prefix(left(v_client.vat_number, 2))
                                   and left(v_client.vat_number, 2) <> 'FR'
                              then v_settings.vat_exempt_mention_eu
                              else v_settings.vat_exempt_mention_other end)
         end
   where id = p_invoice_id;
  update public.invoice_lines
     set vat_rate = case when p_exempt then 0
                         when v_invoice.vat_exempt then coalesce(vat_rate_before_exempt, v_settings.default_vat_rate)
                         else vat_rate end,
         vat_rate_before_exempt = case when p_exempt then coalesce(nullif(vat_rate, 0), vat_rate_before_exempt) end
   where invoice_id = p_invoice_id;
end;
$$;

-- ------------------------------------------------------------ Copies
create or replace function public.duplicate_invoice(p_invoice_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
  v_id uuid;
begin
  perform public.assert_billing();
  select * into v_invoice from public.invoices where id = p_invoice_id;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;
  if v_invoice.vat_scheme = 'margin' then
    raise exception 'Vente à la TVA sur la marge : cette facture ne se duplique pas' using errcode = 'P0001';
  end if;

  insert into public.invoices (client_id, vehicle_label, mileage, maintenance_contract_id, service_date, vat_exempt,
                               vat_exempt_mention, client_vat_number, created_by)
  values (v_invoice.client_id, v_invoice.vehicle_label, v_invoice.mileage, v_invoice.maintenance_contract_id,
          -- Contrat : le mois facturé, contrôlé à l'émission
          case when v_invoice.maintenance_contract_id is not null then v_invoice.service_date end,
          v_invoice.vat_exempt, v_invoice.vat_exempt_mention,
          case when v_invoice.vat_exempt then v_invoice.client_vat_number end, auth.uid())
  returning id into v_id;
  -- « Fournitures et recyclage » vient avec les lignes copiées
  delete from public.invoice_lines where invoice_id = v_id;

  insert into public.invoice_repair_orders (invoice_id, repair_order_id)
  select v_id, repair_order_id from public.invoice_repair_orders where invoice_id = p_invoice_id;

  insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, quantity,
                                    unit_price, discount_percent, vat_rate, labor_category, labor_rate_id, package_id, part_id,
                                    purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref, supplier_id,
                                    standard_hours, billed_hours, source_ro_line_id)
  select v_id, repair_order_id, position, line_type, description, quantity, unit_price, discount_percent,
         coalesce(vat_rate_before_exempt, vat_rate),
         labor_category, labor_rate_id, package_id, part_id, purchase_price, shipping_cost, brand, manufacturer_ref, oem_ref, vehicle_ref,
         supplier_id, standard_hours, billed_hours, source_ro_line_id
  from public.invoice_lines where invoice_id = p_invoice_id
  order by position;
  return v_id;
end;
$$;

create or replace function public.duplicate_quote(p_quote_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
  -- « Fournitures et recyclage » vient avec les lignes copiées
  delete from public.quote_lines where quote_id = v_id;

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
$$;

-- ------------------------------------------------------------ Émission : contrat du mois et OR à 0 €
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
  v_other text;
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
  if v_invoice.maintenance_contract_id is not null then
    select i.number into v_other
    from public.invoices i
    where i.maintenance_contract_id = v_invoice.maintenance_contract_id and i.status = 'issued'
      and date_trunc('month', i.service_date) = date_trunc('month', coalesce(v_invoice.service_date, v_today))
      and coalesce((select sum(c.total_ttc) from public.credit_notes c where c.invoice_id = i.id), 0)
          < i.total_ttc - 0.01
    limit 1;
    if found then
      raise exception 'Contrat déjà facturé pour ce mois (%) : change la date de prestation ou fais un avoir', v_other
        using errcode = 'P0001';
    end if;
  end if;
  -- Facture à 0 € (SAV, geste commercial) : aucun avoir possible, une seconde facture à 0 € ne sert à rien
  if v_ht + v_vat = 0 then
    select i.number into v_other
    from public.invoice_repair_orders mine
    join public.invoice_repair_orders iro on iro.repair_order_id = mine.repair_order_id
    join public.invoices i on i.id = iro.invoice_id
    where mine.invoice_id = p_invoice_id and i.id <> p_invoice_id and i.status = 'issued' and i.total_ttc = 0
    limit 1;
    if found then
      raise exception 'OR déjà facturé à 0 € (%)', v_other using errcode = 'P0001';
    end if;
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

-- ------------------------------------------------------------ Rentabilité et performance : avoirs déduits
-- Part de chaque facture qui reste due ou payée après ses avoirs (1 sans avoir, 0 si elle est annulée).
create function public.invoice_kept_share(p_invoice_id uuid, p_total_ttc numeric)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case when p_total_ttc > 0 and c.credited >= p_total_ttc - 0.01 then 0
              when p_total_ttc > 0 then 1 - c.credited / p_total_ttc
              else 1 end
  from (select coalesce(sum(total_ttc), 0) as credited from public.credit_notes where invoice_id = p_invoice_id) c;
$$;
revoke execute on function public.invoice_kept_share(uuid, numeric) from public, anon;
grant execute on function public.invoice_kept_share(uuid, numeric) to authenticated, service_role;

create or replace function public.invoiced_ro_lines(p_from date, p_to date)
returns TABLE(repair_order_id uuid, issued_at timestamp with time zone, labor_ht numeric, parts_ht numeric, parts_margin_ht numeric, billed_hours numeric)
language sql
stable
set search_path = ''
as $$
  select
    coalesce(e.repair_order_id, (
      select min(iro.repair_order_id::text)::uuid from public.invoice_repair_orders iro
      where iro.invoice_id = e.invoice_id
      having count(*) = 1
    )),
    e.issued_at,
    round(e.labor_ht * k.share, 2),
    round(e.parts_ht * k.share, 2),
    -- Avoir partiel : le prix d'achat reste payé
    round(e.parts_margin_ht - e.parts_ht * (1 - k.share), 2),
    e.billed_hours
  from public.v_invoice_line_economics e
  join (
    select i.id, public.invoice_kept_share(i.id, i.total_ttc) as share
    from public.invoices i where i.status = 'issued'
  ) k on k.id = e.invoice_id
  where k.share > 0
    and (p_from is null or e.issued_at >= (p_from::timestamp at time zone 'Europe/Paris'))
    and (p_to is null or e.issued_at < (p_to::timestamp at time zone 'Europe/Paris'));
$$;

create or replace function public.technician_performance(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
returns TABLE(technician_id uuid, name text, color text, labor_ht numeric, sales_margin_ht numeric, ro_count bigint, billed_hours numeric, worked_hours numeric, presence_hours numeric, estimate_deviation_percent numeric, average_lead_days numeric, sav_count bigint, sav_hours numeric, sav_cost_ht numeric, excluded_hours numeric)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Europe/Paris';
  v_to timestamptz := p_to::timestamp at time zone 'Europe/Paris';
begin
  if not public.is_direction() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  with issued as (
    select il.id, il.line_type, i.issued_at,
           coalesce(il.repair_order_id, (
             select min(iro.repair_order_id::text)::uuid from public.invoice_repair_orders iro
             where iro.invoice_id = i.id
             having count(*) = 1
           )) as repair_order_id,
           round((il.net_ht - case when i.vat_scheme = 'margin' then i.total_vat else 0 end) * k.share, 2) as net_ht,
           il.purchase_price, il.quantity, il.shipping_cost,
           coalesce(il.billed_hours, il.standard_hours, 0) as hours
    from public.invoice_lines il
    join public.invoices i on i.id = il.invoice_id
    -- Avoirs déduits ; une facture entièrement annulée ne compte plus
    cross join lateral (select public.invoice_kept_share(i.id, i.total_ttc) as share) k
    where i.status = 'issued' and k.share > 0 and il.line_type <> 'text'
      and i.issued_at >= public.go_live_at() and not i.stats_excluded and (v_from is null or i.issued_at >= v_from)
      and (v_to is null or i.issued_at < v_to)
  ),
  attributed as (
    select coalesce(e.technician_id,
                    (select t.id from public.technicians t where t.profile_id = e.profile_id limit 1),
                    case when e.invoice_line_id is null then ro.technician_id end) as technician_id,
           l.repair_order_id,
           case when l.line_type in ('labor', 'package', 'travel') then l.net_ht else 0 end as labor_ht,
           case when l.line_type in ('labor', 'package', 'travel') then l.hours else 0 end as billed_hours,
           case when l.line_type in ('part', 'consumable', 'subcontract')
                then l.net_ht - coalesce(l.purchase_price, 0)
                       * case when l.line_type = 'subcontract' then 1 else l.quantity end
                     - coalesce(l.shipping_cost, 0)
                else 0 end as sales_margin_ht
    from issued l
    left join public.invoice_line_employees e on e.invoice_line_id = l.id
    left join public.repair_orders ro on ro.id = l.repair_order_id
    -- Facture d'un SAV (0 €) : comptée dans « SAV causés » du responsable, pas ligne par ligne
    where ro.sav_of_repair_order_id is null
  ),
  per_tech as (
    select a.technician_id, sum(a.labor_ht) as labor_ht, sum(a.sales_margin_ht) as sales_margin_ht,
           sum(a.billed_hours) as billed_hours,
           count(distinct a.repair_order_id) as ro_count
    from attributed a
    where a.technician_id is not null
    group by a.technician_id
  ),
  per_ro as (
    select l.repair_order_id, min(l.issued_at) as invoiced_at
    from issued l
    where l.repair_order_id is not null
    group by l.repair_order_id
  ),
  ro_facts as (
    select ro.technician_id,
           extract(epoch from (p.invoiced_at - ro.created_at)) / 86400 as lead_days,
           (select sum(l.estimated_hours) from public.ro_lines l
            where l.repair_order_id = ro.id and l.kind = 'planned' and l.line_type = 'labor') as estimated,
           (select sum(extract(epoch from (coalesce(t.ended_at, now()) - t.started_at))) / 3600
            from public.time_entries t
            where t.repair_order_id = ro.id and t.technician_id = ro.technician_id
              and t.ended_at is not null) as worked
    from per_ro p
    join public.repair_orders ro on ro.id = p.repair_order_id
    where ro.technician_id is not null and ro.sav_of_repair_order_id is null
  ),
  facts as (
    select f.technician_id,
           round(avg(abs(f.estimated - f.worked) / greatest(f.estimated, f.worked) * 100)
                 filter (where f.estimated > 0 and f.worked > 0), 1) as deviation,
           round(avg(f.lead_days), 1) as lead_days
    from ro_facts f
    group by f.technician_id
  ),
  period_entries as (
    select t.technician_id, t.repair_order_id, r.sav_responsible_technician_id, r.client_id, r.vehicle_type,
           extract(epoch from (coalesce(t.ended_at, now()) - t.started_at)) / 3600 as hours,
           r.sav_of_repair_order_id is not null as is_sav,
           coalesce(r.id in (select public.orders_out_of_stats()), false) as is_excluded
    from public.time_entries t
    left join public.repair_orders r on r.id = t.repair_order_id
    where (v_from is null or t.started_at >= v_from)
      and (v_to is null or t.started_at < v_to)
  ),
  -- Temps badgé : sans le temps passé sur un SAV (le rattrapage ne pénalise pas celui qui le fait)
  badged as (
    select e.technician_id, sum(e.hours) as hours
    from period_entries e
    where e.technician_id is not null and not e.is_sav and not e.is_excluded
    group by e.technician_id
  ),
  -- OR dont la facture est hors statistiques
  excluded as (
    select e.technician_id, sum(e.hours) as hours
    from period_entries e
    where e.technician_id is not null and e.is_excluded
    group by e.technician_id
  ),
  sav_time as (
    select e.sav_responsible_technician_id as technician_id, sum(e.hours) as hours,
           sum(e.hours * public.labor_rate_for(e.client_id, e.vehicle_type)) as cost
    from period_entries e
    where e.is_sav and not e.is_excluded and e.sav_responsible_technician_id is not null
    group by e.sav_responsible_technician_id
  ),
  -- SAV ouverts sur la période : nombre et coût d'achat des pièces et de la sous-traitance
  sav_orders as (
    select r.sav_responsible_technician_id as technician_id, count(*) as orders,
           sum((select coalesce(sum(coalesce(l.purchase_price, 0) * l.quantity + coalesce(l.shipping_cost, 0)), 0)
                from public.ro_lines l where l.repair_order_id = r.id and l.line_type = 'part')
               + (select coalesce(sum(s.cost_ht), 0) from public.subcontracts s where s.repair_order_id = r.id))
             as parts_cost
    from public.repair_orders r
    where r.sav_of_repair_order_id is not null and r.sav_responsible_technician_id is not null
      and r.id not in (select public.orders_out_of_stats())
      and (v_from is null or r.created_at >= v_from)
      and (v_to is null or r.created_at < v_to)
    group by r.sav_responsible_technician_id
  ),
  presence as (
    select a.technician_id, sum(a.worked_seconds) / 3600.0 as hours
    from public.v_daily_attendance a
    where (p_from is null or a.work_date >= p_from) and (p_to is null or a.work_date < p_to)
    group by a.technician_id
  )
  select
    tech.id,
    tech.display_name,
    tech.color,
    coalesce(pt.labor_ht, 0),
    round(coalesce(pt.sales_margin_ht, 0), 2),
    coalesce(pt.ro_count, 0),
    coalesce(pt.billed_hours, 0),
    round(coalesce(b.hours, 0), 2),
    round(pr.hours, 2),
    fa.deviation,
    fa.lead_days,
    coalesce(so.orders, 0),
    round(coalesce(st.hours, 0), 2),
    round(coalesce(st.cost, 0) + coalesce(so.parts_cost, 0), 2),
    round(coalesce(ex.hours, 0), 2)
  from public.technicians tech
  left join per_tech pt on pt.technician_id = tech.id
  left join facts fa on fa.technician_id = tech.id
  left join badged b on b.technician_id = tech.id
  left join sav_time st on st.technician_id = tech.id
  left join sav_orders so on so.technician_id = tech.id
  left join presence pr on pr.technician_id = tech.id
  left join excluded ex on ex.technician_id = tech.id
  where tech.is_active
  order by tech.sort_order, tech.display_name;
end;
$$;
