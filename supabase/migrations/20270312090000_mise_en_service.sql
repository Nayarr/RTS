-- =============================================================================
-- Date de mise en service : les stats et l'export ignorent la période d'essai
-- =============================================================================
-- Avant la mise en service, l'appli a servi aux essais : factures émises puis annulées par avoirs,
-- paiements annulés. Ces documents restent dans l'historique (OR, véhicules, clients, journal fiscal),
-- mais le pilotage, les statistiques et l'export comptable partent de la date de mise en service :
-- factures émises avant cette date, leurs avoirs et leurs paiements (même datés après) sont ignorés.
-- Sans date réglée, rien n'est ignoré.

alter table public.company_settings add column go_live_on date;

comment on column public.company_settings.go_live_on is
  'Date de mise en service : factures émises avant, avec leurs avoirs et paiements, hors stats et export.';

-- Début de la mise en service (minuit, heure de Paris) ; -infinity sans date réglée.
create function public.go_live_at()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.go_live_on::timestamp at time zone 'Europe/Paris' from public.company_settings s
     where s.go_live_on is not null limit 1),
    '-infinity'::timestamptz);
$$;

revoke execute on function public.go_live_at() from public, anon;
grant execute on function public.go_live_at() to authenticated, service_role;

-- Facture comptée dans les stats et l'export (émise à partir de la mise en service).
create function public.invoice_in_reporting(p_invoice_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.invoices i where i.id = p_invoice_id and i.issued_at >= public.go_live_at());
$$;

revoke execute on function public.invoice_in_reporting(uuid) from public, anon;
grant execute on function public.invoice_in_reporting(uuid) to authenticated, service_role;

-- Remplacements vérifiés dans la définition en base d'une fonction ou d'une vue
create function pg_temp.patch_function(p_signature text, p_old text, p_new text)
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

create function pg_temp.patch_view(p_view text, p_old text, p_new text)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_viewdef(('public.' || p_view)::regclass);
  v_new text := replace(v_def, p_old, p_new);
begin
  if v_new = v_def then
    raise exception '% : texte à remplacer introuvable (%)', p_view, left(p_old, 60);
  end if;
  execute format('create or replace view public.%I with (security_invoker = on) as %s', p_view, v_new);
end;
$$;

-- Lignes de facture chiffrées : CA mensuel (v_monthly_revenue), rapport mensuel, rentabilité
select pg_temp.patch_view('v_invoice_line_economics',
  'WHERE ((i.status = ''issued''::invoice_status) AND (il.line_type <> ''text''::line_type));',
  'WHERE ((i.status = ''issued''::invoice_status) AND (il.line_type <> ''text''::line_type)'
  || ' AND (i.issued_at >= go_live_at()));');

-- Statistiques des pièces : ventes à partir de la mise en service
select pg_temp.patch_view('v_part_stats',
  'WHERE ((il.part_id = p.id) AND (i.status = ''issued''::invoice_status))) s ON (true))',
  'WHERE ((il.part_id = p.id) AND (i.status = ''issued''::invoice_status)'
  || ' AND (i.issued_at >= go_live_at()))) s ON (true))');

-- Statistiques mensuelles : avoirs des factures comptées seulement
select pg_temp.patch_function('public.monthly_statistics(integer)',
  'where cn.issued_at >= (v_first::timestamp at time zone ''Europe/Paris'')',
  'where cn.issued_at >= (v_first::timestamp at time zone ''Europe/Paris'')'
  || ' and public.invoice_in_reporting(cn.invoice_id)');

-- CA par type de main d'œuvre
select pg_temp.patch_function('public.labor_revenue_by_category(integer)',
  'and i.issued_at >= (v_first::timestamp at time zone ''Europe/Paris'')',
  'and i.issued_at >= (v_first::timestamp at time zone ''Europe/Paris'') and i.issued_at >= public.go_live_at()');

-- Performance des techniciens
select pg_temp.patch_function('public.technician_performance(date, date)',
  'and (v_from is null or i.issued_at >= v_from)',
  'and i.issued_at >= public.go_live_at() and (v_from is null or i.issued_at >= v_from)');

-- Trésorerie : encaissements et délai de paiement des factures comptées
select pg_temp.patch_function('public.treasury_overview()',
  'from public.payments p where p.paid_on >= v_month',
  'from public.payments p where p.paid_on >= v_month and public.invoice_in_reporting(p.invoice_id)');
select pg_temp.patch_function('public.treasury_overview()',
  'where b.payment_status = ''paid'' and b.last_paid_on is not null',
  'where b.payment_status = ''paid'' and b.last_paid_on is not null and b.issued_at >= public.go_live_at()');

-- Rapport mensuel : avoirs et encaissements des factures comptées
select pg_temp.patch_function('public.monthly_report(date)',
  'where cn.issued_at >= v_from and cn.issued_at < v_to;',
  'where cn.issued_at >= v_from and cn.issued_at < v_to and public.invoice_in_reporting(cn.invoice_id);');
select pg_temp.patch_function('public.monthly_report(date)',
  'where p.paid_on >= v_start and p.paid_on < v_end),',
  'where p.paid_on >= v_start and p.paid_on < v_end and public.invoice_in_reporting(p.invoice_id)),');
