-- =============================================================================
-- « Fournitures et recyclage » : la facture reprend la ligne du devis accepté
--   * Avant : la ligne du devis n'allait ni sur l'OR ni sur la facture, qui repartait du montant des Réglages
--     (50 € acceptés par le client, 15 € au brouillon).
--   * Devis accepté : sa ligne, à son prix, sa quantité, sa remise et sa TVA ; ligne retirée du devis : aucune.
--   * Sans devis accepté : le montant des Réglages, comme avant.
-- Le brouillon reste modifiable (prix, remise, suppression). Factures et brouillons déjà créés : inchangés.
-- =============================================================================

-- Devis acceptés facturés par cet OR : celui qui l'a créé, celui qui lui est rattaché, le complémentaire, ou celui
-- fait depuis l'OR tant qu'aucun autre OR n'en a été créé (cet autre OR le facture alors).
create function public.accepted_quotes_billed_by(p_repair_order_id uuid)
returns setof public.quotes
language sql
stable
security definer
set search_path = ''
as $$
  select q.*
  from public.quotes q
  where q.status = 'accepted'
    and (q.resulting_repair_order_id = p_repair_order_id
         or q.merged_into_repair_order_id = p_repair_order_id
         or q.complement_repair_order_id = p_repair_order_id
         or (q.repair_order_id = p_repair_order_id and q.resulting_repair_order_id is null));
$$;
revoke execute on function public.accepted_quotes_billed_by(uuid) from public, anon, authenticated;

-- Brouillon neuf : la ligne des Réglages (sans OR) laisse la place à celles des devis acceptés.
create function public.apply_quote_supplies(p_invoice_id uuid, p_repair_order_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Aucun devis accepté : ligne des Réglages gardée. Devis repris de l'ancienne appli sans la ligne : pareil,
  -- elle n'y a jamais été proposée. Devis complémentaire sans la ligne : il ne dit rien du devis d'origine.
  if not exists (
    select 1
    from unnest(p_repair_order_ids) as t(id)
    cross join lateral public.accepted_quotes_billed_by(t.id) q
    where (q.parent_quote_id is null and q.legacy_id is null)
       or exists (select 1 from public.quote_lines ql
                  where ql.quote_id = q.id and ql.line_type = 'consumable'
                    and public.complement_line_decision(ql, q.status) = 'accepted')
  ) then
    return;
  end if;

  delete from public.invoice_lines
  where invoice_id = p_invoice_id and line_type = 'consumable'
    and repair_order_id is null and source_ro_consumable_id is null;

  insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                    discount_percent, vat_rate)
  select p_invoice_id, t.id,
         -- Après les travaux et les pièces de l'OR, avant l'OR suivant (facture groupée)
         (t.ord::integer - 1) * 10000 + 9000
           + (row_number() over (partition by t.id order by q.parent_quote_id is not null, q.created_at, ql.position))::integer,
         'consumable', ql.description, ql.unit_price, ql.quantity, ql.discount_percent, ql.vat_rate
  from unnest(p_repair_order_ids) with ordinality as t(id, ord)
  cross join lateral public.accepted_quotes_billed_by(t.id) q
  join public.quote_lines ql on ql.quote_id = q.id
  where ql.line_type = 'consumable'
    and public.complement_line_decision(ql, q.status) = 'accepted'
    -- Déjà reprise sur la facture de l'OR d'origine, avant la création de l'OR du devis : une seule fois
    and not exists (
      select 1
      from public.invoice_lines il
      join public.invoices i on i.id = il.invoice_id
      where i.id <> p_invoice_id and il.repair_order_id = q.repair_order_id and q.repair_order_id <> t.id
        and il.line_type = 'consumable' and il.source_ro_consumable_id is null
        and (i.status = 'draft'
             or coalesce((select sum(c.total_ttc) from public.credit_notes c where c.invoice_id = i.id), 0)
                < i.total_ttc - 0.01));
end;
$$;
revoke execute on function public.apply_quote_supplies(uuid, uuid[]) from public, anon, authenticated;

do $$
declare
  -- Fins de ligne Windows (migration envoyée depuis Windows) retirées : le texte cherché est en LF
  v_def text := replace(pg_get_functiondef('public.build_invoice_draft(uuid[])'::regprocedure), chr(13), '');
  v_new text := replace(v_def,
    E'  end loop;\n\n  return v_invoice_id;\n',
    E'  end loop;\n\n  -- « Fournitures et recyclage » : celle des devis acceptés remplace celle des Réglages\n'
    || E'  perform public.apply_quote_supplies(v_invoice_id, p_repair_order_ids);\n\n  return v_invoice_id;\n');
begin
  if v_new = v_def then
    raise exception 'build_invoice_draft : texte à remplacer introuvable';
  end if;
  execute v_new;
end;
$$;
