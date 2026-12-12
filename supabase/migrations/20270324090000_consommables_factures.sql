-- =============================================================================
-- Consommables de nouveau facturés (huile, liquides, AdBlue, ampoules…)
--
-- La direction revient sur sa décision : les consommables notés sur l'OR (par le bureau ou le
-- mécano) repassent sur le brouillon de facture, au prix de vente, comme avant la migration
-- 20270323090000. Le stock est toujours décompté. Factures déjà créées : inchangées.
-- =============================================================================

create or replace function pg_temp.patch_function(p_signature text, p_old text, p_new text)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_new text := replace(v_def, p_old, p_new);
begin
  if v_new = v_def then
    raise exception '% : texte à remplacer introuvable (%)', p_signature, left(p_old, 60);
  end if;
  execute v_new;
end;
$$;

select pg_temp.patch_function('public.build_invoice_draft(uuid[])',
  $old$    -- Consommables (huile, liquides, ampoules…) : suivis en stock, jamais facturés
$old$,
  $new$    -- Consommables
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                      discount_percent, vat_rate, purchase_price, source_ro_consumable_id)
    select v_invoice_id, v_ro.id, v_base + 8000 + (row_number() over (order by c.created_at))::integer,
           'consumable', k.name || ' (' || c.quantity || ' ' || c.unit || ')', c.unit_sale_price, c.quantity,
           v_discount, v_vat, c.unit_purchase_price, c.id
    from public.ro_consumables c
    join public.consumables k on k.id = c.consumable_id
    where c.repair_order_id = v_ro.id;
$new$);

drop function pg_temp.patch_function(text, text, text);
