-- =============================================================================
-- Échéance des clients en prélèvement le 5 ou le 15 : toujours le mois suivant
--
-- Le prélèvement d'une facture se fait le 5 ou le 15 du mois d'après, jamais du mois de la facture
-- (facture du 3 décembre en prélèvement le 5 : échéance au 5 janvier, et non au 5 décembre).
-- Les autres types de compte sont inchangés. Factures déjà émises : échéance inchangée.
-- =============================================================================

create or replace function public.invoice_due_date(p_account_type text, p_debit_day smallint, p_issued date, p_terms integer)
returns date
language sql
immutable
set search_path to ''
as $$
  select case
    when p_account_type = 'comptant' then p_issued
    when p_account_type = 'prelevement' and p_debit_day is not null then
      (date_trunc('month', p_issued) + interval '1 month')::date + (p_debit_day - 1)
    when p_account_type = 'quinzaine' then
      case when extract(day from p_issued) <= 15
           then date_trunc('month', p_issued)::date + 14
           else (date_trunc('month', p_issued) + interval '1 month')::date end
    else p_issued + p_terms
  end;
$$;
