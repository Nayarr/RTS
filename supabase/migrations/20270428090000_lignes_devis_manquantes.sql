-- =============================================================================
-- Brouillon de facture : lignes du devis accepté qui n'y sont pas
--   * Une ligne acceptée par le client disparaît de la facture si le technicien la retire de l'OR (« non fait »)
--     ou si elle n'est pas arrivée sur l'OR : le bureau n'en savait rien.
--   * Elles sont listées sur le brouillon et s'ajoutent au prix du devis, au choix du bureau (jamais d'office :
--     le travail n'a peut-être pas été fait).
--   * Devis fait depuis l'OR dont l'OR n'est pas encore créé : signalé, sans ajout (ce nouvel OR les facturera).
-- =============================================================================

create function public.invoice_missing_quote_lines(p_invoice_id uuid)
returns table (
  quote_line_id uuid, quote_id uuid, quote_number text, repair_order_id uuid, repair_order_number text,
  line_type public.line_type, description text, unit_price numeric, quantity numeric, discount_percent numeric,
  net_ht numeric, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_billing();

  return query
  with accepted as (
    select ql.*, q.number as q_number, q.created_at as q_created, r.id as ro_id, r.number as ro_number,
           q.repair_order_id as origin_ro_id,
           -- Devis fait depuis cet OR, sans OR créé pour ses travaux
           coalesce(q.repair_order_id = r.id and r.origin_quote_id is distinct from q.id
                    and q.merged_into_repair_order_id is null and q.parent_quote_id is null, false) as no_order
    from public.invoices i
    join public.invoice_repair_orders iro on iro.invoice_id = i.id
    join public.repair_orders r on r.id = iro.repair_order_id
    cross join lateral public.accepted_quotes_billed_by(r.id) q
    join public.quote_lines ql on ql.quote_id = q.id
    where i.id = p_invoice_id and i.status = 'draft'
      -- Travaux déjà faits avant le devis : réglés par « facturer ou offrir ». Fournitures et déplacement : à part.
      and ql.section = 'planned' and ql.line_type not in ('text', 'consumable', 'travel') and ql.net_ht > 0
      and public.complement_line_decision(ql, q.status) = 'accepted'
      -- Devis de l'ancienne appli : ses lignes ne sont pas reliées à celles de l'OR
      and (q.legacy_id is null
           or exists (select 1 from public.quote_lines x join public.ro_lines l on l.source_quote_line_id = x.id
                      where x.quote_id = q.id))
  ),
  -- Lignes de ce brouillon et des autres factures encore dues de ces OR
  billed as (
    select il.invoice_id, il.repair_order_id, il.source_quote_line_id, il.source_ro_line_id,
           l.source_quote_line_id as ro_quote_line_id,
           lower(btrim(split_part(il.description, E'\n', 1))) as label
    from public.invoice_lines il
    join public.invoices i on i.id = il.invoice_id
    left join public.ro_lines l on l.id = il.source_ro_line_id
    where (il.invoice_id = p_invoice_id
           or il.repair_order_id in (select a.ro_id from accepted a union select a.origin_ro_id from accepted a))
      and (i.status = 'draft'
           or coalesce((select sum(c.total_ttc) from public.credit_notes c where c.invoice_id = i.id), 0)
              < i.total_ttc - 0.01)
  )
  select a.id, a.quote_id, a.q_number, a.ro_id, a.ro_number, a.line_type, a.description, a.unit_price, a.quantity,
         a.discount_percent, a.net_ht,
         case when a.no_order then 'no_order'
              when exists (select 1 from public.ro_events e
                           where e.repair_order_id = a.ro_id
                             and e.label = 'Travail retiré par le technicien (non fait) : '
                                           || split_part(a.description, E'\n', 1))
                   and not exists (select 1 from public.ro_lines l where l.source_quote_line_id = a.id)
                then 'removed'
              else 'missing' end
  from accepted a
  where not exists (
    select 1 from billed b
    where b.source_quote_line_id = a.id
       or b.ro_quote_line_id = a.id
       or b.source_ro_line_id = a.source_ro_line_id
       -- Ligne ressaisie à la main ou facture dupliquée : même libellé, sans lien avec une ligne de devis
       or (b.source_quote_line_id is null and b.ro_quote_line_id is null
           and (b.repair_order_id = a.ro_id or b.invoice_id = p_invoice_id)
           and b.label = lower(btrim(split_part(a.description, E'\n', 1)))))
  order by a.ro_number, a.q_created, a.position;
end;
$$;

-- Ajout au brouillon, aux conditions du devis ; la ligne reste ensuite modifiable. Renvoie le nombre de lignes.
create function public.add_missing_quote_lines(p_invoice_id uuid, p_quote_line_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.invoice_status;
  v_line record;
  v_after integer;
  v_count integer := 0;
begin
  perform public.assert_billing();
  select status into v_status from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;
  if v_status <> 'draft' then
    raise exception 'Facture émise : elle ne se modifie plus' using errcode = 'P0001';
  end if;

  for v_line in
    select m.repair_order_id as ro_id, ql.*
    from public.invoice_missing_quote_lines(p_invoice_id) m
    join public.quote_lines ql on ql.id = m.quote_line_id
    where m.quote_line_id = any (p_quote_line_ids) and m.reason <> 'no_order'
    order by ql.position
  loop
    -- Après les lignes du même genre de l'OR, sinon avant ses fournitures, sinon à la fin
    select coalesce(
             max(il.position) filter (where il.repair_order_id = v_line.ro_id
                                        and (il.line_type = 'part') = (v_line.line_type = 'part')
                                        and il.line_type not in ('text', 'consumable', 'travel', 'subcontract')),
             max(il.position) filter (where il.repair_order_id = v_line.ro_id and il.line_type <> 'consumable'),
             max(il.position) filter (where il.line_type <> 'consumable'), -1)
      into v_after
    from public.invoice_lines il where il.invoice_id = p_invoice_id;
    update public.invoice_lines set position = position + 1
    where invoice_id = p_invoice_id and position > v_after;

    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                      discount_percent, vat_rate, labor_category, labor_rate_id, standard_hours,
                                      billed_hours, package_id, part_id, supplier_id, purchase_price, shipping_cost,
                                      brand, manufacturer_ref, oem_ref, vehicle_ref, source_quote_line_id,
                                      source_ro_line_id)
    values (p_invoice_id, v_line.ro_id, v_after + 1, v_line.line_type, v_line.description, v_line.unit_price,
            v_line.quantity, v_line.discount_percent, v_line.vat_rate, v_line.labor_category, v_line.labor_rate_id,
            v_line.standard_hours,
            case when v_line.line_type = 'labor' then v_line.quantity
                 when v_line.line_type = 'package'
                   then coalesce(v_line.billed_hours, v_line.standard_hours, v_line.estimated_hours) end,
            v_line.package_id, v_line.part_id, v_line.supplier_id, v_line.purchase_price, v_line.shipping_cost,
            v_line.brand, v_line.manufacturer_ref, v_line.oem_ref, v_line.vehicle_ref, v_line.id,
            -- Encore sur l'OR (enlevée du brouillon, ou restée « à prévoir ») : reliée à sa ligne
            (select l.id from public.ro_lines l
             where l.repair_order_id = v_line.ro_id and l.line_type = v_line.line_type
               and (l.source_quote_line_id = v_line.id or l.id = v_line.source_ro_line_id)
             order by l.source_quote_line_id is null limit 1));
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'Ces lignes du devis sont déjà facturées ou ne peuvent pas être ajoutées' using errcode = 'P0001';
  end if;
  return v_count;
end;
$$;

revoke execute on function public.invoice_missing_quote_lines(uuid), public.add_missing_quote_lines(uuid, uuid[])
  from public, anon;
grant execute on function public.invoice_missing_quote_lines(uuid), public.add_missing_quote_lines(uuid, uuid[])
  to authenticated;

-- Pneus réservés : une ligne du devis ajoutée au brouillon n'est plus comptée au devis, elle l'est sur la facture.
create or replace function public.tire_reserved_quantities(p_line_id uuid default null)
returns table (tire_id uuid, reserved integer)
language sql
stable
security definer
set search_path = ''
as $$
  select r.tire_id, sum(r.quantity)::integer
  from (
    -- Devis en cours (lignes ajoutées au devis, pas encore passées sur un OR ni sur une facture)
    select t.id as tire_id, ql.quantity
    from public.quote_lines ql
    join public.quotes q on q.id = ql.quote_id
    join public.tires t on t.part_id = ql.part_id and (p_line_id is null or t.line_id = p_line_id)
    where q.status in ('draft', 'in_progress', 'sent', 'accepted')
      and ql.source_ro_line_id is null
      and coalesce(ql.done_line_decision, 'billed') = 'billed'
      and not exists (select 1 from public.ro_lines rl where rl.source_quote_line_id = ql.id)
      and not exists (select 1 from public.invoice_lines il where il.source_quote_line_id = ql.id)
    union all
    -- OR pas encore facturé
    select t.id, rl.quantity
    from public.ro_lines rl
    join public.repair_orders r on r.id = rl.repair_order_id
    join public.tires t on t.part_id = rl.part_id and (p_line_id is null or t.line_id = p_line_id)
    where r.status <> 'invoiced'
      and not exists (select 1 from public.invoice_lines il
                      join public.invoices i on i.id = il.invoice_id
                      where il.source_ro_line_id = rl.id and i.status = 'issued')
    union all
    -- Facture à émettre, pneu ajouté sur la facture (à la main, ou depuis le devis accepté)
    select t.id, il.quantity
    from public.invoice_lines il
    join public.invoices i on i.id = il.invoice_id
    join public.tires t on t.part_id = il.part_id and (p_line_id is null or t.line_id = p_line_id)
    where i.status = 'draft' and il.source_ro_line_id is null
  ) r
  where public.is_office() or public.is_system_context() or auth.uid() is null
  group by r.tire_id;
$$;
