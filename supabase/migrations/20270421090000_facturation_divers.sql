-- =============================================================================
-- Facturation : corrections diverses
--   * Travaux avant devis : la sous-traitance de l'OR est au brouillon de facture.
--   * Relance automatique : seulement les factures émises depuis la mise en service.
--   * Facture de départ d'une location : suppression du brouillon refusée avec un message clair.
--   * Retard de paiement : au jour de Paris, comme le reste de l'appli.
-- =============================================================================

create or replace function public.settle_pre_quote_work(p_repair_order_id uuid, p_decisions jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending jsonb;
  v_ro public.repair_orders;
  v_vat numeric;
  v_invoice_id uuid;
  v_number text;
  v_billed integer;
  v_offered integer;
  v_rows jsonb;
  v_hours numeric;
  v_rule boolean;
begin
  perform public.assert_billing();
  select * into v_ro from public.repair_orders where id = p_repair_order_id for update;
  v_pending := public.pre_quote_work(p_repair_order_id);
  if v_pending is null then
    raise exception 'Rien à décider : travaux déjà facturés ou offerts' using errcode = 'P0001';
  end if;
  v_hours := (v_pending ->> 'expertise_hours')::numeric;
  v_rule := v_hours > 1;

  -- Une entrée par ligne concernée : décision (imposée pour l'expertise de plus d'1 h), prix de la part
  -- facturée, prix de la part offerte (1re heure).
  -- k.first_hour : la ligne garde sa part de la 1re heure offerte (défaut, sauf "first_hour": false).
  -- k.decision : celle du bureau ; sans décision, celle de la règle (1re heure offerte, le reste facturé).
  -- k.hour_used : la 1re heure offerte s'applique vraiment (part facturée et part offerte, ou ligne
  -- entièrement dans la 1re heure et offerte).
  select coalesce(jsonb_agg(jsonb_build_object(
           'line_id', s.id, 'description', s.description, 'ord', s.ord,
           'forced', k.hour_used and k.decision = 'offered',
           'hour_used', k.hour_used,
           'decision', k.decision,
           'price', coalesce(d.price,
                             case when k.hour_used and k.decision = 'billed'
                                    then round(s.suggested_price * s.billed_hours / s.hours, 2)
                                  -- Offert sans prix saisi : prix proposé (valeur du geste visible sur la facture)
                                  when k.decision = 'offered' or (v_rule and s.is_labor)
                                    then round(s.suggested_price, 2) end),
           'offered_price', case when k.hour_used and k.decision = 'billed'
                                 then round(s.suggested_price * s.offered_hours / s.hours, 2) end)
           order by s.ord), '[]'::jsonb)
    into v_rows
  from public.pre_quote_work_split(p_repair_order_id) s
  left join jsonb_to_recordset(coalesce(p_decisions, '[]'::jsonb))
         as d(line_id uuid, decision public.done_line_decision, price numeric, first_hour boolean)
    on d.line_id = s.id
  cross join lateral (
    select v_rule and s.is_labor and s.offered_hours > 0 and coalesce(d.first_hour, true) as first_hour,
           coalesce(d.decision::text,
                    case when v_rule and s.is_labor
                         then case when s.billed_hours > 0 then 'billed' else 'offered' end end) as decision
  ) k0
  cross join lateral (
    select k0.decision,
           k0.first_hour and ((k0.decision = 'billed' and s.billed_hours > 0)
                              or (k0.decision = 'offered' and s.billed_hours = 0)) as hour_used
  ) k;
  -- Mention « 1re heure offerte » seulement si elle est appliquée sur au moins une ligne
  v_rule := exists (select 1 from jsonb_array_elements(v_rows) r where (r ->> 'hour_used')::boolean);

  if exists (select 1 from jsonb_array_elements(v_rows) r where r ->> 'decision' is null) then
    raise exception 'Choisis « facturer » ou « offrir » pour chaque ligne' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_rows) r
             where r ->> 'decision' = 'billed' and coalesce((r ->> 'price')::numeric, 0) <= 0) then
    raise exception 'Indique un prix pour chaque ligne à facturer' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_rows) r where (r ->> 'price')::numeric < 0) then
    raise exception 'Prix invalide' using errcode = '22023';
  end if;
  if v_ro.client_id is null then
    raise exception 'Renseigne le client de l''OR avant de facturer' using errcode = 'P0001';
  end if;

  select count(*) filter (where r ->> 'decision' = 'billed'), count(*) filter (where r ->> 'decision' = 'offered')
    into v_billed, v_offered from jsonb_array_elements(v_rows) r;

  -- Brouillon de facture dans tous les cas, même tout offert : le client verra le geste commercial.
  -- La direction le relit (Fournitures et recyclage offertes ou retirées à la main), puis l'émet elle-même.
  if exists (select 1 from public.invoice_repair_orders iro join public.invoices i on i.id = iro.invoice_id
             where iro.repair_order_id = p_repair_order_id and i.status = 'draft') then
    raise exception 'Un brouillon de facture existe déjà pour cet OR : termine-le ou supprime-le d''abord'
      using errcode = 'P0001';
  end if;
  begin

    select default_vat_rate into v_vat from public.company_settings;
    insert into public.invoices (client_id, vehicle_label, mileage)
    select v_ro.client_id, v.plate, v_ro.mileage from public.vehicles v where v.id = v_ro.vehicle_id
    returning id into v_invoice_id;
    insert into public.invoice_repair_orders (invoice_id, repair_order_id) values (v_invoice_id, p_repair_order_id);

    -- Lignes facturées au prix saisi ; lignes offertes visibles avec 100 % de remise.
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price,
                                      quantity, discount_percent, vat_rate, labor_category, source_ro_line_id)
    select v_invoice_id, p_repair_order_id, (r ->> 'ord')::integer * 10,
           'labor',
           case when r ->> 'decision' = 'billed' then r ->> 'description'
                when (r ->> 'forced')::boolean then (r ->> 'description') || ' · 1re heure d''expertise offerte'
                else (r ->> 'description') || ' · offert (geste commercial)' end,
           coalesce((r ->> 'price')::numeric, 0), 1,
           case when r ->> 'decision' = 'offered' then 100 else 0 end,
           v_vat, v_ro.vehicle_type::text::public.labor_category, (r ->> 'line_id')::uuid
    from jsonb_array_elements(v_rows) r;
    -- Ligne facturée en partie : sa part de la 1re heure offerte, juste en dessous.
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price,
                                      quantity, discount_percent, vat_rate, labor_category, source_ro_line_id)
    select v_invoice_id, p_repair_order_id, (r ->> 'ord')::integer * 10 + 1,
           'labor', (r ->> 'description') || ' · 1re heure d''expertise offerte',
           (r ->> 'offered_price')::numeric, 1, 100,
           v_vat, v_ro.vehicle_type::text::public.labor_category, (r ->> 'line_id')::uuid
    from jsonb_array_elements(v_rows) r
    where r ->> 'offered_price' is not null;

    -- Sous-traitance de l'OR, comme au brouillon de facture : le nouvel OR ne la reprend pas
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price,
                                      quantity, discount_percent, vat_rate, supplier_id, purchase_price,
                                      source_subcontract_id)
    select v_invoice_id, p_repair_order_id, 5000 + (row_number() over (order by s.sent_on, s.created_at))::integer,
           'subcontract', 'Sous-traitance : ' || s.service, s.resale_price_ht, 1,
           coalesce((select discount_percent from public.clients where id = v_ro.client_id), 0), v_vat,
           s.supplier_id, s.cost_ht, s.id
    from public.subcontracts s
    where s.repair_order_id = p_repair_order_id;

    -- Déplacement du dépannage : une ligne, comme au brouillon de facture
    if v_ro.intervention_type = 'roadside' then
      insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price,
                                        quantity, discount_percent, vat_rate)
      select v_invoice_id, p_repair_order_id, 7000, 'travel',
             t.label || coalesce(' · ' || nullif(v_ro.roadside_address, ''), ''), t.price, 1,
             coalesce((select discount_percent from public.clients where id = v_ro.client_id), 0), v_vat
      from public.roadside_travel(v_ro.roadside_km, v_ro.roadside_minutes, v_ro.roadside_price_ht) t
      where t.price is not null;
    end if;

  end;

  update public.repair_orders set pre_quote_work_settled_at = now() where id = p_repair_order_id;
  -- Décision notée sur les lignes du devis accepté (verrouillé : écriture système).
  perform set_config('rts.system', 'on', true);
  update public.quote_lines ql set done_line_decision = (r ->> 'decision')::public.done_line_decision
  from jsonb_array_elements(v_rows) r
  where ql.quote_id = (v_pending ->> 'quote_id')::uuid and ql.source_ro_line_id = (r ->> 'line_id')::uuid;
  perform set_config('rts.system', '', true);

  insert into public.ro_events (repair_order_id, label, actor_id)
  values (p_repair_order_id,
          'Travaux réalisés avant le devis : '
            || case when v_rule then 'expertise de ' || replace(rtrim(to_char(v_hours, 'FM990.99'), '.'), '.', ',')
                                 || ' h, 1re heure offerte ; '
                    else '' end
            || case when v_billed > 0 then v_billed || ' facturé(s)' else '' end
            || case when v_billed > 0 and v_offered > 0 then ', ' else '' end
            || case when v_offered > 0 then v_offered || ' offert(s)' else '' end
            || ' (brouillon de facture à émettre)',
          auth.uid());

  return jsonb_build_object('invoice_id', v_invoice_id, 'invoice_number', v_number,
                            'billed', v_billed, 'offered', v_offered, 'first_hour_offered', v_rule);
end;
$$;

create or replace function public.overdue_reminder_candidates(p_today date)
returns TABLE(invoice_id uuid, number text, client_id uuid, client_name text, email text, vehicle_label text, issued_at timestamp with time zone, due_date date, balance_due numeric, auto_count integer, last_sent timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select b.invoice_id, b.number, b.client_id, c.name, nullif(btrim(c.email), ''),
         b.vehicle_label, b.issued_at, b.due_date, b.balance_due,
         (select count(*) from public.invoice_reminders r
          where r.invoice_id = b.invoice_id and r.auto_level is not null)::integer,
         (select max(r.sent_at) from public.invoice_reminders r where r.invoice_id = b.invoice_id)
  from public.v_invoice_balances b
  join public.invoices i on i.id = b.invoice_id
  join public.clients c on c.id = b.client_id
  where i.status = 'issued'
    -- Factures d'essai (avant la mise en service) : jamais relancées
    and i.issued_at >= public.go_live_at()
    and b.balance_due >= 1
    and b.due_date is not null
    and b.due_date + public.overdue_reminder_grace_days(c.account_type, c.direct_debit_day) < p_today
    and not c.no_auto_reminders
    and not i.no_auto_reminders;
$$;

create or replace view public.v_invoice_balances with (security_invoker = on) as
 SELECT i.id AS invoice_id,
    i.number,
    i.client_id,
    i.client_name,
    i.vehicle_label,
    i.issued_at,
    i.due_date,
    i.total_ht,
    i.total_ttc,
    COALESCE(p.paid, 0::numeric) AS paid_ttc,
    COALESCE(cn.credited, 0::numeric) AS credited_ttc,
    GREATEST(i.total_ttc - COALESCE(p.paid, 0::numeric) - COALESCE(cn.credited, 0::numeric), 0::numeric) AS balance_due,
        CASE
            WHEN (i.total_ttc - COALESCE(p.paid, 0::numeric) - COALESCE(cn.credited, 0::numeric)) <= 0.01 THEN 'paid'::text
            WHEN i.due_date < public.paris_date(now()) THEN 'overdue'::text
            WHEN COALESCE(p.paid, 0::numeric) > 0::numeric THEN 'partial'::text
            ELSE 'pending'::text
        END AS payment_status,
    p.last_paid_on
   FROM public.invoices i
     LEFT JOIN LATERAL ( SELECT sum(payments.amount_ttc) AS paid,
            max(payments.paid_on) AS last_paid_on
           FROM public.payments
          WHERE payments.invoice_id = i.id) p ON true
     LEFT JOIN LATERAL ( SELECT sum(credit_notes.total_ttc) AS credited
           FROM public.credit_notes
          WHERE credit_notes.invoice_id = i.id) cn ON true
  WHERE i.status = 'issued'::public.invoice_status;

create function public.invoices_rental_departure_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  select number into v_number from public.rentals where departure_invoice_id = old.id limit 1;
  if found and not public.is_migration_context() then
    raise exception 'Facture de départ du contrat % : elle ne se supprime pas. Corrige ses lignes, ou émets-la puis fais un avoir',
      v_number using errcode = 'P0001';
  end if;
  return old;
end;
$$;
revoke execute on function public.invoices_rental_departure_guard() from public, anon, authenticated;
create trigger invoices_rental_departure_guard
  before delete on public.invoices
  for each row execute function public.invoices_rental_departure_guard();
