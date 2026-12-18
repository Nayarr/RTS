-- =============================================================================
-- Statistiques des pièces calculées en une seule passe
--
--   * v_part_stats : depuis le regroupement des fiches (20270403), chaque pièce relisait toutes
--     les lignes de facture et de devis pour retrouver celles de ses fiches regroupées
--     (coalesce(merged_into_id, id) ne passe par aucun index). Avec quelques milliers de pièces,
--     la requête dépassait le délai de Supabase et la page des pièces ne chargeait plus (erreur 500).
--     Les ventes et les devis sont maintenant agrégés une fois, par pièce gardée, puis joints.
--     Colonnes et résultats inchangés.
--   * Règles d'accès des pièces, fournisseurs, devis et factures : (select public.can_bill()) au
--     lieu de public.can_bill(). Le rôle est lu une fois par requête et non une fois par ligne
--     (chaque appel relit le profil). Mêmes droits qu'avant.
-- =============================================================================

alter policy invoices_office on public.invoices
  using ((select public.can_bill())) with check ((select public.can_bill()));
alter policy invoice_lines_office on public.invoice_lines
  using ((select public.can_bill())) with check ((select public.can_bill()));
alter policy quote_lines_office on public.quote_lines
  using ((select public.can_bill())) with check ((select public.can_bill()));

alter policy parts_select on public.parts using ((select public.is_office()));
alter policy parts_accountant_read on public.parts using ((select public.is_accountant()));
alter policy parts_insert on public.parts with check ((select public.is_office()));
alter policy parts_update on public.parts
  using ((select public.is_office())) with check ((select public.is_office()));
alter policy parts_delete on public.parts using ((select public.is_direction()));

alter policy suppliers_select on public.suppliers using ((select public.is_office()));
alter policy suppliers_accountant_read on public.suppliers using ((select public.is_accountant()));
alter policy suppliers_write on public.suppliers
  using ((select public.is_office())) with check ((select public.is_office()));

create or replace view public.v_part_stats
with (security_invoker = on) as
select
  p.id,
  p.designation,
  p.vehicle_ref,
  p.manufacturer_ref,
  p.brand,
  p.oem_ref,
  p.supplier_id,
  sp.name as supplier_name,
  p.purchase_price,
  p.shipping_cost,
  p.margin_kind,
  p.margin_value,
  p.sale_price,
  coalesce(s.invoices_count, 0) as invoices_count,
  coalesce(q.quotes_count, 0) as quotes_count,
  coalesce(s.quantity_sold, 0) as quantity_sold,
  coalesce(s.revenue_ht, 0) as revenue_ht,
  coalesce(s.margin_ht, 0) as margin_ht,
  s.last_sold_at
from public.parts p
left join public.suppliers sp on sp.id = p.supplier_id
left join (
  select coalesce(lp.merged_into_id, lp.id) as part_id,
         count(distinct il.invoice_id) as invoices_count,
         sum(il.quantity) as quantity_sold,
         sum(il.net_ht) as revenue_ht,
         sum(il.net_ht - coalesce(il.purchase_price, 0) * il.quantity - coalesce(il.shipping_cost, 0)) as margin_ht,
         max(i.issued_at) as last_sold_at
  from public.invoice_lines il
  join public.invoices i on i.id = il.invoice_id
  join public.parts lp on lp.id = il.part_id
  where i.status = 'issued'
    and i.issued_at >= public.go_live_at() and not i.stats_excluded
  group by coalesce(lp.merged_into_id, lp.id)
) s on s.part_id = p.id
left join (
  select coalesce(lp.merged_into_id, lp.id) as part_id,
         count(distinct ql.quote_id) as quotes_count
  from public.quote_lines ql
  join public.parts lp on lp.id = ql.part_id
  group by coalesce(lp.merged_into_id, lp.id)
) q on q.part_id = p.id
where p.is_active and not p.is_tire;

comment on view public.v_part_stats is 'Pièces les plus utilisées et marges réalisées (factures émises).';
