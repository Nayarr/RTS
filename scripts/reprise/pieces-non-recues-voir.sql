-- =============================================================================
-- Factures émises dont une pièce n'est pas « Reçue » (À commander ou Commandée). Lecture seule.
--
--   npx supabase db query --linked -f scripts/reprise/pieces-non-recues-voir.sql
-- =============================================================================

select i.number as facture,
       (i.issued_at at time zone 'Europe/Paris')::date as emise_le,
       i.client_name as client,
       r.number as ordre_reparation,
       split_part(l.description, chr(10), 1) as piece,
       l.quantity as quantite,
       case l.order_status when 'ordered' then 'Commandée' else 'À commander' end as statut
from public.ro_lines l
join public.repair_orders r on r.id = l.repair_order_id
join public.invoice_lines il on il.source_ro_line_id = l.id
join public.invoices i on i.id = il.invoice_id
where i.status = 'issued' and l.line_type = 'part' and l.order_status is distinct from 'received'
order by i.issued_at, i.number, l.position;
