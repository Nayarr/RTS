-- =============================================================================
-- Pilotage › Statistiques : jour, semaine, mois ou année, avec retour dans le temps
--
-- Mêmes règles que monthly_statistics (factures émises depuis la mise en service, hors factures
-- sorties des statistiques, avoirs déduits à leur date), sur une période choisie : du p_from (inclus)
-- au p_to (exclu), jours de Paris.
-- =============================================================================

-- Une ligne par jour (ou par mois) de la période, même sans facture
create function public.period_statistics(p_from date, p_to date, p_step text default 'day')
returns table (
  bucket date, invoice_count bigint, labor_ht numeric, parts_ht numeric,
  parts_margin_ht numeric, credit_notes_ht numeric, total_ht numeric)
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
           sum(e.labor_ht) as labor_ht, sum(e.parts_ht) as parts_ht,
           sum(e.parts_margin_ht) as parts_margin_ht, sum(e.net_ht) as net_ht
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
         coalesce(r.parts_margin_ht, 0), coalesce(c.amount, 0), coalesce(r.net_ht, 0) - coalesce(c.amount, 0)
  from buckets b
  left join revenue r on r.bucket = b.bucket
  left join credits c on c.bucket = b.bucket
  order by b.bucket;
end;
$$;

-- CA de la main d'œuvre par type, sur la période
create function public.period_labor_revenue(p_from date, p_to date)
returns table (rate_id uuid, category public.labor_category, label text, amount_ht numeric, hours numeric)
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.can_read_accounting() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  with lines as (
    select coalesce(added.id, base.id) as rate_id,
           il.net_ht, coalesce(il.billed_hours, il.quantity) as hours
    from public.invoice_lines il
    join public.invoices i on i.id = il.invoice_id
    left join public.labor_rates added on added.id = il.labor_rate_id and added.category is null
    left join public.labor_rates base on base.category = coalesce(il.labor_category, 'pl'::public.labor_category)
    where i.status = 'issued' and il.line_type = 'labor'
      and i.issued_at >= (p_from::timestamp at time zone 'Europe/Paris')
      and i.issued_at < (p_to::timestamp at time zone 'Europe/Paris')
      and i.issued_at >= public.go_live_at() and not i.stats_excluded
  )
  select r.id, r.category, r.label,
         coalesce(sum(l.net_ht), 0)::numeric(12,2),
         coalesce(sum(l.hours), 0)::numeric(10,2)
  from public.labor_rates r
  left join lines l on l.rate_id = r.id
  group by r.id, r.category, r.label, r.sort_order
  order by r.sort_order, r.label;
end;
$$;

-- Factures et avoirs de la période, un par ligne (vue Jour)
create function public.period_documents(p_from date, p_to date)
returns table (
  invoice_id uuid, number text, is_credit_note boolean, client_name text,
  labor_ht numeric, parts_ht numeric, parts_margin_ht numeric, total_ht numeric)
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
  select x.invoice_id, x.number, x.is_credit_note, x.client_name,
         x.labor_ht, x.parts_ht, x.parts_margin_ht, x.total_ht
  from (
    select i.id as invoice_id, i.number, false as is_credit_note, coalesce(i.client_name, c.name) as client_name,
           sum(e.labor_ht) as labor_ht, sum(e.parts_ht) as parts_ht,
           sum(e.parts_margin_ht) as parts_margin_ht, sum(e.net_ht) as total_ht, i.issued_at
    from public.v_invoice_line_economics e
    join public.invoices i on i.id = e.invoice_id
    left join public.clients c on c.id = i.client_id
    where e.issued_at >= v_from and e.issued_at < v_to
    group by i.id, c.name
    union all
    select i.id, cn.number, true, coalesce(i.client_name, c.name), 0, 0, 0, -cn.amount_ht, cn.issued_at
    from public.credit_notes cn
    join public.invoices i on i.id = cn.invoice_id
    left join public.clients c on c.id = i.client_id
    where cn.issued_at >= v_from and cn.issued_at < v_to and public.invoice_in_stats(cn.invoice_id)
  ) x
  order by x.issued_at desc, x.number desc;
end;
$$;

revoke execute on function public.period_statistics(date, date, text) from public, anon;
revoke execute on function public.period_labor_revenue(date, date) from public, anon;
revoke execute on function public.period_documents(date, date) from public, anon;
grant execute on function public.period_statistics(date, date, text) to authenticated;
grant execute on function public.period_labor_revenue(date, date) to authenticated;
grant execute on function public.period_documents(date, date) to authenticated;
