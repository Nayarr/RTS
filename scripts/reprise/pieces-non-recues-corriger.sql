-- =============================================================================
-- Passe en « Reçue » les pièces des factures déjà émises (À commander ou Commandée)
--
--   npx supabase db query --linked -f scripts/reprise/pieces-non-recues-corriger.sql
--
-- Voir d'abord la liste : pieces-non-recues-voir.sql.
-- Seul le statut de commande de la pièce change sur l'OR ; les factures ne sont pas touchées.
-- L'historique de l'OR note « Pièce reçue » à la date du jour. Le relancer ne change rien.
-- =============================================================================

begin;

-- OR facturé : ses lignes sont verrouillées, sauf pour une reprise de données (cette transaction seulement)
select set_config('rts.migration', 'on', true);

with corrigees as (
  update public.ro_lines l set order_status = 'received'
  where l.line_type = 'part' and l.order_status is distinct from 'received'
    and exists (select 1 from public.invoice_lines il
                join public.invoices i on i.id = il.invoice_id
                where il.source_ro_line_id = l.id and i.status = 'issued')
  returning l.id
)
select count(*) as pieces_passees_en_recue from corrigees;

commit;
