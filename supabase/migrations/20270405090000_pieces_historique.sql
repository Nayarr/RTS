-- =============================================================================
-- Pièces : chiffres des achats et alerte de hausse
--
-- - v_part_purchases : achats d'une pièce avec le fournisseur, l'OR et sa plaque (fiche de la pièce).
-- - v_part_figures : par pièce, nombre d'achats, premier achat, dernier achat, plus bas enregistré et
--   alerte de hausse : dernier prix plus haut que le précédent chez le même fournisseur, avec le
--   dernier prix le plus bas chez un autre fournisseur.
-- Lecture : bureau et comptable (droits des achats, security_invoker).
-- =============================================================================

create view public.v_part_purchases
with (security_invoker = on) as
select
  pp.id,
  pp.part_id,
  pp.purchased_on,
  pp.created_at,
  pp.supplier_id,
  s.name as supplier_name,
  pp.brand,
  pp.manufacturer_ref,
  pp.oem_ref,
  pp.unit_price,
  pp.quantity,
  pp.repair_order_id,
  ro.number as repair_order_number,
  v.plate
from public.part_purchases pp
left join public.suppliers s on s.id = pp.supplier_id
left join public.repair_orders ro on ro.id = pp.repair_order_id
left join public.vehicles v on v.id = ro.vehicle_id;

create view public.v_part_figures
with (security_invoker = on) as
with ranked as (
  select pp.*,
         s.name as supplier_name,
         row_number() over (partition by pp.part_id order by pp.purchased_on desc, pp.created_at desc) as rn,
         row_number() over (partition by pp.part_id order by pp.unit_price, pp.purchased_on desc, pp.created_at desc) as low_rn,
         row_number() over (partition by pp.part_id, pp.supplier_id
                            order by pp.purchased_on desc, pp.created_at desc) as supplier_rn
  from public.part_purchases pp
  left join public.suppliers s on s.id = pp.supplier_id
)
select
  p.id as part_id,
  count(r.id) as purchases_count,
  min(r.purchased_on) as first_purchase_on,
  max(r.unit_price) filter (where r.rn = 1) as last_price,
  max(r.purchased_on) filter (where r.rn = 1) as last_on,
  (array_agg(r.supplier_id) filter (where r.rn = 1))[1] as last_supplier_id,
  max(r.supplier_name) filter (where r.rn = 1) as last_supplier_name,
  max(r.brand) filter (where r.rn = 1) as last_brand,
  max(r.manufacturer_ref) filter (where r.rn = 1) as last_ref,
  max(r.unit_price) filter (where r.low_rn = 1) as lowest_price,
  max(r.purchased_on) filter (where r.low_rn = 1) as lowest_on,
  max(r.supplier_name) filter (where r.low_rn = 1) as lowest_supplier_name,
  max(r.brand) filter (where r.low_rn = 1) as lowest_brand,
  max(r.manufacturer_ref) filter (where r.low_rn = 1) as lowest_ref,
  prev.unit_price as previous_price,
  prev.purchased_on as previous_on,
  case when prev.unit_price > 0 and max(r.unit_price) filter (where r.rn = 1) > prev.unit_price
       then round((max(r.unit_price) filter (where r.rn = 1) / prev.unit_price - 1) * 100, 1) end as rise_percent,
  other.unit_price as other_price,
  other.supplier_name as other_supplier_name
from public.parts p
left join ranked r on r.part_id = p.id
-- Achat précédent chez le fournisseur du dernier achat
left join lateral (
  select x.unit_price, x.purchased_on from ranked x
  join ranked l on l.part_id = p.id and l.rn = 1
  where x.part_id = p.id and x.supplier_id is not distinct from l.supplier_id and x.supplier_rn = 2
) prev on true
-- Dernier prix le plus bas chez un autre fournisseur
left join lateral (
  select x.unit_price, x.supplier_name from ranked x
  join ranked l on l.part_id = p.id and l.rn = 1
  where x.part_id = p.id and x.supplier_rn = 1 and x.supplier_id is distinct from l.supplier_id
    and x.supplier_id is not null
  order by x.unit_price, x.purchased_on desc
  limit 1
) other on true
where p.merged_into_id is null and not p.is_tire
group by p.id, prev.unit_price, prev.purchased_on, other.unit_price, other.supplier_name;

revoke all on public.v_part_purchases, public.v_part_figures from anon;
grant select on public.v_part_purchases, public.v_part_figures to authenticated;
