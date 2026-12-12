-- =============================================================================
-- Prélèvement le 5 ou le 15 : l'échéance tombe toujours le mois suivant la facture
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

select is(public.invoice_due_date('prelevement', 15::smallint, '2026-12-12', 30), '2027-01-15'::date,
          'Prélèvement le 15, facture du 12 décembre : échéance au 15 janvier (pas au 15 décembre)');
select is(public.invoice_due_date('prelevement', 5::smallint, '2026-12-12', 30), '2027-01-05'::date,
          'Prélèvement le 5, facture du 12 décembre : échéance au 5 janvier');
select is(public.invoice_due_date('prelevement', 5::smallint, '2026-12-01', 30), '2027-01-05'::date,
          'Facture du 1er : prélevée le 5 du mois suivant');
select is(public.invoice_due_date('prelevement', 15::smallint, '2027-01-31', 30), '2027-02-15'::date,
          'Facture du 31 janvier : prélevée le 15 février');
select is(public.invoice_due_date('prelevement', 15::smallint, '2027-03-15', 30), '2027-04-15'::date,
          'Facture du jour même du prélèvement : prélevée le mois suivant');
select is(public.invoice_due_date('quinzaine', null, '2027-03-10', 30), '2027-03-15'::date,
          'Règlement à quinzaine inchangé');

select * from finish();
rollback;
