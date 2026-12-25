-- =============================================================================
-- Types de revenu dans les statistiques : Parking, Location véhicule, Vente véhicule
--   * Une seule règle de classement par ligne de facture (invoice_line_revenue_type), calculée : les factures
--     déjà émises sont classées aussi, rien à saisir.
--   * Parking (contrats au mois et frais de stationnement d'un OR) : sort de la main d'œuvre.
--   * Location et vente de véhicule : déjà dans le total HT, elles ont maintenant leur montant à part.
--   * main d'œuvre + pièces + parking + location + vente = total HT des factures. Le total HT ne change pas.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Classement d'une ligne
-- ---------------------------------------------------------------------------
create function public.invoice_line_revenue_type(
  p_line_type public.line_type,
  p_description text,
  p_repair_order_id uuid,
  p_rental_id uuid,
  p_parking_contract_id uuid
)
returns text
language sql
immutable
parallel safe
as $$
  select case
    when p_line_type = 'vehicle' then 'vehicle_sale'
    when p_line_type = 'rental' then 'rental'
    -- Facture d'un contrat : toutes ses lignes, frais compris, sauf les travaux d'un OR ajoutés dessus
    when p_repair_order_id is null and p_rental_id is not null then 'rental'
    when p_repair_order_id is null and p_parking_contract_id is not null then 'parking'
    -- Frais de stationnement d'un OR et copie d'une facture de parking : aucun lien, seul le libellé le dit.
    -- Le libellé doit commencer ainsi : « Frein de stationnement » reste à l'atelier.
    when p_line_type in ('labor', 'package')
         and p_description ~* '^\s*(frais\s+de\s+(stationnement|parking|gardiennage)|location\s+de\s+places?\s+de\s+(parking|stationnement)|stationnement|parking)\M'
      then 'parking'
    else 'workshop'
  end;
$$;
comment on function public.invoice_line_revenue_type(public.line_type, text, uuid, uuid, uuid) is
  'Type de revenu d''une ligne de facture : workshop (atelier), parking, rental (location véhicule), vehicle_sale (vente véhicule).';
revoke execute on function public.invoice_line_revenue_type(public.line_type, text, uuid, uuid, uuid) from public, anon;
grant execute on function public.invoice_line_revenue_type(public.line_type, text, uuid, uuid, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Montants par ligne : chaque ligne compte dans un seul type
-- ---------------------------------------------------------------------------
-- Vente à la TVA sur la marge : HT = prix de vente moins la TVA sur la marge (convention inchangée).
create or replace view public.v_invoice_line_economics with (security_invoker = on) as
select
  il.invoice_id,
  i.number as invoice_number,
  i.issued_at,
  i.client_id,
  il.repair_order_id,
  il.line_type,
  n.net_ht,
  case when t.revenue_type = 'workshop' and il.line_type in ('labor', 'package', 'travel') then n.net_ht else 0 end as labor_ht,
  case when t.revenue_type = 'workshop' and il.line_type in ('part', 'consumable', 'subcontract') then n.net_ht else 0 end as parts_ht,
  case when t.revenue_type = 'workshop' and il.line_type in ('part', 'consumable', 'subcontract')
       then n.net_ht
            - coalesce(il.purchase_price, 0) * case when il.line_type = 'subcontract' then 1 else il.quantity end
            - coalesce(il.shipping_cost, 0)
       else 0 end as parts_margin_ht,
  case when t.revenue_type = 'workshop' then coalesce(il.billed_hours, il.standard_hours, 0) else 0 end as billed_hours,
  t.revenue_type,
  case when t.revenue_type = 'parking' then n.net_ht else 0 end as parking_ht,
  case when t.revenue_type = 'rental' then n.net_ht else 0 end as rental_ht,
  case when t.revenue_type = 'vehicle_sale' then n.net_ht else 0 end as vehicle_sale_ht
from public.invoice_lines il
join public.invoices i on i.id = il.invoice_id
cross join lateral (
  select (il.net_ht - case when i.vat_scheme = 'margin' then i.total_vat else 0 end)::numeric(12,2) as net_ht
) n
cross join lateral (
  select public.invoice_line_revenue_type(il.line_type, il.description, il.repair_order_id, i.rental_id,
                                          i.parking_contract_id) as revenue_type
) t
where i.status = 'issued' and il.line_type <> 'text'
  and i.issued_at >= public.go_live_at() and not i.stats_excluded;

create or replace view public.v_monthly_revenue with (security_invoker = on) as
select
  date_trunc('month', e.issued_at at time zone 'Europe/Paris')::date as month,
  count(distinct e.invoice_id) as invoice_count,
  sum(e.labor_ht) as labor_ht,
  sum(e.parts_ht) as parts_ht,
  sum(e.parts_margin_ht) as parts_margin_ht,
  sum(e.net_ht) as total_ht,
  sum(e.parking_ht) as parking_ht,
  sum(e.rental_ht) as rental_ht,
  sum(e.vehicle_sale_ht) as vehicle_sale_ht
from public.v_invoice_line_economics e
group by 1;

-- Mois par mois (outil « evolution_mensuelle » de l'agent)
drop function public.monthly_statistics(integer);
create function public.monthly_statistics(p_months integer default 12)
returns table (
  month date,
  invoice_count bigint,
  labor_ht numeric,
  parts_ht numeric,
  parts_margin_ht numeric,
  parking_ht numeric,
  rental_ht numeric,
  vehicle_sale_ht numeric,
  credit_notes_ht numeric,
  total_ht numeric
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_first date := (date_trunc('month', public.paris_date(now()))
                   - make_interval(months => greatest(p_months, 1) - 1))::date;
begin
  if not public.can_read_accounting() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  with months as (
    select m::date as month
    from generate_series(v_first, date_trunc('month', public.paris_date(now()))::date, interval '1 month') m
  ),
  credits as (
    select date_trunc('month', cn.issued_at at time zone 'Europe/Paris')::date as month, sum(cn.amount_ht) as amount
    from public.credit_notes cn
    where cn.issued_at >= (v_first::timestamp at time zone 'Europe/Paris') and public.invoice_in_stats(cn.invoice_id)
    group by 1
  )
  select
    m.month,
    coalesce(r.invoice_count, 0),
    coalesce(r.labor_ht, 0),
    coalesce(r.parts_ht, 0),
    coalesce(r.parts_margin_ht, 0),
    coalesce(r.parking_ht, 0),
    coalesce(r.rental_ht, 0),
    coalesce(r.vehicle_sale_ht, 0),
    coalesce(c.amount, 0),
    coalesce(r.total_ht, 0) - coalesce(c.amount, 0)
  from months m
  left join public.v_monthly_revenue r on r.month = m.month
  left join credits c on c.month = m.month
  order by m.month;
end;
$$;
revoke execute on function public.monthly_statistics(integer) from public, anon;
grant execute on function public.monthly_statistics(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Statistiques : un jour ou un mois par ligne
-- ---------------------------------------------------------------------------
drop function public.period_statistics(date, date, text);
create function public.period_statistics(p_from date, p_to date, p_step text default 'day')
returns table (
  bucket date,
  invoice_count bigint,
  labor_ht numeric,
  parts_ht numeric,
  parts_margin_ht numeric,
  parking_ht numeric,
  rental_ht numeric,
  vehicle_sale_ht numeric,
  credit_notes_ht numeric,
  total_ht numeric,
  workshop_count bigint,
  parking_count bigint,
  rental_count bigint,
  vehicle_sale_count bigint
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Europe/Paris';
  v_to timestamptz := p_to::timestamp at time zone 'Europe/Paris';
begin
  if not public.can_read_accounting() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;
  if p_step not in ('day', 'month') or p_to <= p_from or p_to - p_from > 400 then
    raise exception 'Période invalide' using errcode = '22023';
  end if;

  return query
  with buckets as (
    select b::date as bucket
    from generate_series(date_trunc(p_step, p_from::timestamp), p_to::timestamp - interval '1 day',
                         ('1 ' || p_step)::interval) b
  ),
  revenue as (
    select date_trunc(p_step, e.issued_at at time zone 'Europe/Paris')::date as bucket,
           count(distinct e.invoice_id) as invoice_count,
           sum(e.labor_ht) as labor_ht, sum(e.parts_ht) as parts_ht, sum(e.parts_margin_ht) as parts_margin_ht,
           sum(e.parking_ht) as parking_ht, sum(e.rental_ht) as rental_ht, sum(e.vehicle_sale_ht) as vehicle_sale_ht,
           sum(e.net_ht) as net_ht,
           -- Factures de chaque type : une facture qui en mêle deux compte dans les deux
           count(distinct e.invoice_id) filter (where e.labor_ht <> 0 or e.parts_ht <> 0) as workshop_count,
           count(distinct e.invoice_id) filter (where e.parking_ht <> 0) as parking_count,
           count(distinct e.invoice_id) filter (where e.rental_ht <> 0) as rental_count,
           count(distinct e.invoice_id) filter (where e.vehicle_sale_ht <> 0) as vehicle_sale_count
    from public.v_invoice_line_economics e
    where e.issued_at >= v_from and e.issued_at < v_to
    group by 1
  ),
  credits as (
    select date_trunc(p_step, cn.issued_at at time zone 'Europe/Paris')::date as bucket, sum(cn.amount_ht) as amount
    from public.credit_notes cn
    where cn.issued_at >= v_from and cn.issued_at < v_to and public.invoice_in_stats(cn.invoice_id)
    group by 1
  )
  select b.bucket, coalesce(r.invoice_count, 0), coalesce(r.labor_ht, 0), coalesce(r.parts_ht, 0),
         coalesce(r.parts_margin_ht, 0), coalesce(r.parking_ht, 0), coalesce(r.rental_ht, 0),
         coalesce(r.vehicle_sale_ht, 0), coalesce(c.amount, 0), coalesce(r.net_ht, 0) - coalesce(c.amount, 0),
         coalesce(r.workshop_count, 0), coalesce(r.parking_count, 0), coalesce(r.rental_count, 0),
         coalesce(r.vehicle_sale_count, 0)
  from buckets b
  left join revenue r on r.bucket = b.bucket
  left join credits c on c.bucket = b.bucket
  order by b.bucket;
end;
$$;
revoke execute on function public.period_statistics(date, date, text) from public, anon;
grant execute on function public.period_statistics(date, date, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Factures et avoirs d'une période
-- ---------------------------------------------------------------------------
drop function public.period_documents(date, date);
create function public.period_documents(p_from date, p_to date)
returns table (
  invoice_id uuid,
  number text,
  is_credit_note boolean,
  client_name text,
  labor_ht numeric,
  parts_ht numeric,
  parts_margin_ht numeric,
  parking_ht numeric,
  rental_ht numeric,
  vehicle_sale_ht numeric,
  total_ht numeric
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Europe/Paris';
  v_to timestamptz := p_to::timestamp at time zone 'Europe/Paris';
begin
  if not public.can_read_accounting() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  select x.invoice_id, x.number, x.is_credit_note, x.client_name, x.labor_ht, x.parts_ht, x.parts_margin_ht,
         x.parking_ht, x.rental_ht, x.vehicle_sale_ht, x.total_ht
  from (
    select i.id as invoice_id, i.number, false as is_credit_note, coalesce(i.client_name, c.name) as client_name,
           sum(e.labor_ht) as labor_ht, sum(e.parts_ht) as parts_ht, sum(e.parts_margin_ht) as parts_margin_ht,
           sum(e.parking_ht) as parking_ht, sum(e.rental_ht) as rental_ht, sum(e.vehicle_sale_ht) as vehicle_sale_ht,
           sum(e.net_ht) as total_ht, i.issued_at
    from public.v_invoice_line_economics e
    join public.invoices i on i.id = e.invoice_id
    left join public.clients c on c.id = i.client_id
    where e.issued_at >= v_from and e.issued_at < v_to
    group by i.id, c.name
    union all
    select i.id, cn.number, true, coalesce(i.client_name, c.name), 0, 0, 0, 0, 0, 0, -cn.amount_ht, cn.issued_at
    from public.credit_notes cn
    join public.invoices i on i.id = cn.invoice_id
    left join public.clients c on c.id = i.client_id
    where cn.issued_at >= v_from and cn.issued_at < v_to and public.invoice_in_stats(cn.invoice_id)
  ) x
  order by x.issued_at desc, x.number desc;
end;
$$;
revoke execute on function public.period_documents(date, date) from public, anon;
grant execute on function public.period_documents(date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Rentabilité : avoirs déduits au prorata, dans chaque type
-- ---------------------------------------------------------------------------
drop function public.invoiced_ro_lines(date, date);
create function public.invoiced_ro_lines(p_from date, p_to date)
returns table (
  repair_order_id uuid,
  issued_at timestamptz,
  labor_ht numeric,
  parts_ht numeric,
  parts_margin_ht numeric,
  billed_hours numeric,
  parking_ht numeric,
  rental_ht numeric,
  vehicle_sale_ht numeric
)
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
    e.billed_hours,
    round(e.parking_ht * k.share, 2),
    round(e.rental_ht * k.share, 2),
    round(e.vehicle_sale_ht * k.share, 2)
  from public.v_invoice_line_economics e
  join (
    select i.id, public.invoice_kept_share(i.id, i.total_ttc) as share
    from public.invoices i where i.status = 'issued'
  ) k on k.id = e.invoice_id
  where k.share > 0
    and (p_from is null or e.issued_at >= (p_from::timestamp at time zone 'Europe/Paris'))
    and (p_to is null or e.issued_at < (p_to::timestamp at time zone 'Europe/Paris'));
$$;
revoke execute on function public.invoiced_ro_lines(date, date) from public, anon;
grant execute on function public.invoiced_ro_lines(date, date) to authenticated, service_role;

drop function public.profitability_report(date, date);
create function public.profitability_report(p_from date default null, p_to date default null)
returns table (
  client_id uuid,
  client_name text,
  vehicle_id uuid,
  plate text,
  ro_count bigint,
  labor_ht numeric,
  parts_ht numeric,
  parts_margin_ht numeric,
  parking_ht numeric,
  rental_ht numeric,
  vehicle_sale_ht numeric,
  billed_hours numeric,
  worked_hours numeric,
  client_unpaid_ttc numeric
)
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.can_read_accounting() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  with per_ro as (
    select l.repair_order_id,
           sum(l.labor_ht) as labor_ht, sum(l.parts_ht) as parts_ht,
           sum(l.parts_margin_ht) as parts_margin_ht, sum(l.billed_hours) as billed_hours,
           sum(l.parking_ht) as parking_ht, sum(l.rental_ht) as rental_ht,
           sum(l.vehicle_sale_ht) as vehicle_sale_ht
    from public.invoiced_ro_lines(p_from, p_to) l
    where l.repair_order_id is not null
    group by l.repair_order_id
  ),
  worked as (
    select t.repair_order_id,
           sum(extract(epoch from (coalesce(t.ended_at, now()) - t.started_at))) / 3600 as hours
    from public.time_entries t
    where t.repair_order_id in (select repair_order_id from per_ro)
    group by t.repair_order_id
  ),
  unpaid as (
    select b.client_id, sum(b.balance_due) as amount
    from public.v_invoice_balances b
    where b.balance_due > 0.01
    group by b.client_id
  )
  select
    ro.client_id,
    coalesce(c.name, '-'),
    ro.vehicle_id,
    v.plate,
    count(*),
    sum(p.labor_ht),
    sum(p.parts_ht),
    sum(p.parts_margin_ht),
    sum(p.parking_ht),
    sum(p.rental_ht),
    sum(p.vehicle_sale_ht),
    sum(p.billed_hours),
    round(coalesce(sum(w.hours), 0), 2),
    coalesce(max(u.amount), 0)
  from per_ro p
  join public.repair_orders ro on ro.id = p.repair_order_id
  join public.vehicles v on v.id = ro.vehicle_id
  left join public.clients c on c.id = ro.client_id
  left join worked w on w.repair_order_id = p.repair_order_id
  left join unpaid u on u.client_id = ro.client_id
  group by ro.client_id, c.name, ro.vehicle_id, v.plate
  order by sum(p.labor_ht + p.parts_ht + p.parking_ht + p.rental_ht + p.vehicle_sale_ht) desc, v.plate;
end;
$$;
revoke execute on function public.profitability_report(date, date) from public, anon;
grant execute on function public.profitability_report(date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Main d'œuvre par taux horaire, performance des techniciens, rapport mensuel
-- ---------------------------------------------------------------------------
do $$
declare
  v_fn regprocedure;
  v_def text;
  v_new text;
begin
  -- CA de la main d'œuvre par taux : la même main d'œuvre que dans les statistiques
  foreach v_fn in array array['public.period_labor_revenue(date, date)', 'public.labor_revenue_by_category(integer)']::regprocedure[]
  loop
    -- Fins de ligne Windows (migration envoyée depuis Windows) retirées : le texte cherché est en LF
    v_def := replace(pg_get_functiondef(v_fn), chr(13), '');
    v_new := replace(v_def,
      E'where i.status = ''issued'' and il.line_type = ''labor''\n',
      E'where i.status = ''issued'' and il.line_type = ''labor''\n'
      || E'      and public.invoice_line_revenue_type(il.line_type, il.description, il.repair_order_id, i.rental_id,\n'
      || E'                                           i.parking_contract_id) = ''workshop''\n');
    if v_new = v_def then
      raise exception '% : texte à remplacer introuvable', v_fn;
    end if;
    execute v_new;
  end loop;

  -- Technicien : seul l'atelier compte en main d'œuvre et en heures ; marge de vente inchangée
  v_def := replace(pg_get_functiondef('public.technician_performance(date, date)'::regprocedure), chr(13), '');
  v_new := replace(v_def,
    E'    select il.id, il.line_type, i.issued_at,\n',
    E'    select il.id, il.line_type, i.issued_at,\n'
    || E'           public.invoice_line_revenue_type(il.line_type, il.description, il.repair_order_id, i.rental_id,\n'
    || E'                                            i.parking_contract_id) as revenue_type,\n');
  if v_new = v_def then
    raise exception 'technician_performance : lignes facturées introuvables';
  end if;
  v_def := v_new;
  v_new := replace(v_def,
    'case when l.line_type in (''labor'', ''package'', ''travel'') then l.net_ht',
    'case when l.revenue_type = ''workshop'' and l.line_type in (''labor'', ''package'', ''travel'') then l.net_ht');
  if v_new = v_def then
    raise exception 'technician_performance : main d''œuvre introuvable';
  end if;
  v_def := v_new;
  v_new := replace(v_def,
    'case when l.line_type in (''labor'', ''package'', ''travel'') then l.hours',
    'case when l.revenue_type = ''workshop'' and l.line_type in (''labor'', ''package'', ''travel'') then l.hours');
  if v_new = v_def then
    raise exception 'technician_performance : heures introuvables';
  end if;
  execute v_new;

  -- Rapport mensuel : trois montants de plus
  v_def := replace(pg_get_functiondef('public.monthly_report(date)'::regprocedure), chr(13), '');
  v_new := replace(v_def,
    E'         coalesce(sum(e.parts_margin_ht), 0) as parts_margin_ht,\n',
    E'         coalesce(sum(e.parts_margin_ht), 0) as parts_margin_ht,\n'
    || E'         coalesce(sum(e.parking_ht), 0) as parking_ht,\n'
    || E'         coalesce(sum(e.rental_ht), 0) as rental_ht,\n'
    || E'         coalesce(sum(e.vehicle_sale_ht), 0) as vehicle_sale_ht,\n');
  if v_new = v_def then
    raise exception 'monthly_report : sommes introuvables';
  end if;
  v_def := v_new;
  v_new := replace(v_def,
    E'      ''parts_margin_ht'', v_sales.parts_margin_ht,\n',
    E'      ''parts_margin_ht'', v_sales.parts_margin_ht,\n'
    || E'      ''parking_ht'', v_sales.parking_ht,\n'
    || E'      ''rental_ht'', v_sales.rental_ht,\n'
    || E'      ''vehicle_sale_ht'', v_sales.vehicle_sale_ht,\n');
  if v_new = v_def then
    raise exception 'monthly_report : chiffres introuvables';
  end if;
  execute v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Agent Direction : le type de revenu de chaque ligne du CA
-- ---------------------------------------------------------------------------
create or replace view agent_lecture.chiffre_affaires as
select e.invoice_id as facture_id, e.invoice_number as numero, (e.issued_at at time zone 'Europe/Paris')::date as jour,
       e.client_id, e.repair_order_id as ordre_id, e.line_type::text as type, e.net_ht as ca_ht,
       e.labor_ht as main_oeuvre_ht, e.parts_ht as pieces_ht, e.parts_margin_ht as marge_pieces_ht,
       e.billed_hours as heures_facturees,
       case e.revenue_type when 'parking' then 'parking' when 'rental' then 'location'
                           when 'vehicle_sale' then 'vente_vehicule' else 'atelier' end as activite
from agent_sources.invoice_line_economics() e
union all
select n.invoice_id, n.number, (n.issued_at at time zone 'Europe/Paris')::date, i.client_id, null, 'avoir',
       -n.amount_ht, 0, 0, 0, 0, 'avoir'
from public.credit_notes n join public.invoices i on i.id = n.invoice_id
where public.invoice_in_stats(n.invoice_id);
