-- =============================================================================
-- Factures hors statistiques : sorties de tous les indicateurs par la direction
-- =============================================================================
-- Facture de formation, geste exceptionnel… : elle reste une vraie facture (numéro, PDF, paiement, sommes
-- dues, trésorerie, export comptable, journal fiscal), mais ne compte ni dans le CA, ni dans la main
-- d'œuvre, ni dans la marge des pièces, ni dans la rentabilité, ni dans la performance. Réversible.

alter table public.invoices add column stats_excluded boolean not null default false;
comment on column public.invoices.stats_excluded is
  'Hors statistiques (set_invoice_stats_excluded, direction) : ne compte dans aucun indicateur.';

-- Qui l'a sortie des statistiques ou remise, quand, pourquoi
create table public.invoice_stats_changes (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.invoices (id) on delete cascade,
  excluded    boolean not null,
  reason      text check (char_length(reason) <= 500),
  changed_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  changed_at  timestamptz not null default now()
);
create index invoice_stats_changes_invoice_idx on public.invoice_stats_changes (invoice_id);
create index invoice_stats_changes_changed_by_idx on public.invoice_stats_changes (changed_by);
comment on table public.invoice_stats_changes is 'Factures sorties des statistiques ou remises.';

alter table public.invoice_stats_changes enable row level security;
revoke all on public.invoice_stats_changes from public, anon, authenticated;
grant select on public.invoice_stats_changes to authenticated;
create policy invoice_stats_changes_select on public.invoice_stats_changes for select to authenticated
  using ((select public.can_bill()));

-- Le bureau écrit dans les factures : la colonne ne change que par les fonctions ci-dessous
create function public.invoices_stats_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.is_migration_context() or coalesce(current_setting('rts.stats_change', true), '') = 'on' then
    return new;
  end if;
  if new.stats_excluded is distinct from (case when tg_op = 'UPDATE' then old.stats_excluded else false end) then
    raise exception 'Seule la direction sort une facture des statistiques' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_stats_guard() from public, anon, authenticated;

create trigger invoices_stats_guard before insert or update on public.invoices
  for each row execute function public.invoices_stats_guard();

create function public.set_invoice_stats_excluded(p_invoice_id uuid, p_excluded boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current boolean;
begin
  if not public.is_direction() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;
  if p_excluded is null then
    raise exception 'Choix manquant' using errcode = '22023';
  end if;
  select stats_excluded into v_current from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;
  if v_current = p_excluded then
    return;
  end if;

  perform set_config('rts.stats_change', 'on', true);
  update public.invoices set stats_excluded = p_excluded where id = p_invoice_id;
  perform set_config('rts.stats_change', '', true);

  insert into public.invoice_stats_changes (invoice_id, excluded, reason)
  values (p_invoice_id, p_excluded, nullif(btrim(p_reason), ''));
end;
$$;
revoke execute on function public.set_invoice_stats_excluded(uuid, boolean, text) from public, anon;
grant execute on function public.set_invoice_stats_excluded(uuid, boolean, text) to authenticated;

-- Brouillon refait à partir des OR : supprimé puis recréé, il reste hors statistiques s'il l'était
create function public.rebuild_invoice_draft(p_invoice_id uuid, p_repair_order_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_excluded boolean;
  v_changes public.invoice_stats_changes[];
  v_id uuid;
begin
  perform public.assert_billing();
  select stats_excluded into v_excluded from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Facture introuvable' using errcode = 'P0002';
  end if;
  select array_agg(c order by c.changed_at) into v_changes
  from public.invoice_stats_changes c where c.invoice_id = p_invoice_id;

  -- Une facture émise est refusée ici (garde des factures)
  delete from public.invoices where id = p_invoice_id;
  v_id := public.build_invoice_draft(p_repair_order_ids);

  if v_excluded then
    perform set_config('rts.stats_change', 'on', true);
    update public.invoices set stats_excluded = true where id = v_id;
    perform set_config('rts.stats_change', '', true);
    insert into public.invoice_stats_changes (invoice_id, excluded, reason, changed_by, changed_at)
    select v_id, c.excluded, c.reason, c.changed_by, c.changed_at from unnest(v_changes) c;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.rebuild_invoice_draft(uuid, uuid[]) from public, anon;
grant execute on function public.rebuild_invoice_draft(uuid, uuid[]) to authenticated;

-- Facture comptée dans les indicateurs : après la mise en service, et pas sortie des statistiques
create function public.invoice_in_stats(p_invoice_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.invoices i
                 where i.id = p_invoice_id and i.issued_at >= public.go_live_at() and not i.stats_excluded);
$$;
revoke execute on function public.invoice_in_stats(uuid) from public, anon;
grant execute on function public.invoice_in_stats(uuid) to authenticated, service_role;

-- OR hors statistiques : une facture sortie des statistiques, et aucune autre facture émise comptée
create function public.orders_out_of_stats()
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select iro.repair_order_id
  from public.invoice_repair_orders iro
  join public.invoices i on i.id = iro.invoice_id
  group by iro.repair_order_id
  having bool_or(i.stats_excluded) and not bool_or(i.status = 'issued' and not i.stats_excluded);
$$;
revoke execute on function public.orders_out_of_stats() from public, anon;
grant execute on function public.orders_out_of_stats() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Calculs : remplacements vérifiés dans la définition en base
-- ---------------------------------------------------------------------------
create function pg_temp.hors_stats_swap(p_def text, p_old text, p_new text)
returns text
language plpgsql
as $$
begin
  if strpos(p_def, p_old) = 0 then
    raise exception 'Texte à remplacer introuvable : %', left(p_old, 80);
  end if;
  return replace(p_def, p_old, p_new);
end;
$$;

create function pg_temp.hors_stats_patch_function(p_signature text, p_old text, p_new text)
returns void
language plpgsql
as $$
begin
  execute pg_temp.hors_stats_swap(pg_get_functiondef(p_signature::regprocedure), p_old, p_new);
end;
$$;

create function pg_temp.hors_stats_patch_view(p_view text, p_old text, p_new text)
returns void
language plpgsql
as $$
begin
  execute format('create or replace view public.%I with (security_invoker = on) as %s', p_view,
                 pg_temp.hors_stats_swap(pg_get_viewdef(('public.' || p_view)::regclass), p_old, p_new));
end;
$$;

-- Facture émise : seule cette colonne s'ajoute à ce qui change encore (garde ci-dessus)
select pg_temp.hors_stats_patch_function('public.invoices_guard()', '''no_auto_reminders''', '''no_auto_reminders'', ''stats_excluded''');

select pg_temp.hors_stats_patch_view('v_invoices_overview', E'i.client_foreign_id\n', E'i.client_foreign_id,\n    i.stats_excluded\n');
-- CA mensuel, rapport mensuel, rentabilité par client et véhicule
select pg_temp.hors_stats_patch_view('v_invoice_line_economics', '(i.issued_at >= go_live_at())',
                          '(i.issued_at >= go_live_at()) AND (NOT i.stats_excluded)');
-- Ventes par pièce
select pg_temp.hors_stats_patch_view('v_part_stats', '(i.issued_at >= go_live_at())',
                          '(i.issued_at >= go_live_at()) AND (NOT i.stats_excluded)');
-- CA de la fiche client : sans ces factures ; le reste dû les garde
select pg_temp.hors_stats_patch_view('v_clients_overview', 'sum(t.total_ht) AS revenue_ht',
                          'sum(t.total_ht) FILTER (WHERE (NOT inv.stats_excluded)) AS revenue_ht');

-- Avoirs d'une facture hors statistiques : pas déduits du CA. Les encaissements restent comptés.
select pg_temp.hors_stats_patch_function('public.monthly_statistics(integer)',
  'public.invoice_in_reporting(cn.invoice_id)', 'public.invoice_in_stats(cn.invoice_id)');
select pg_temp.hors_stats_patch_function('public.monthly_report(date)',
  'public.invoice_in_reporting(cn.invoice_id)', 'public.invoice_in_stats(cn.invoice_id)');

select pg_temp.hors_stats_patch_function('public.labor_revenue_by_category(integer)',
  'and i.issued_at >= public.go_live_at()', 'and i.issued_at >= public.go_live_at() and not i.stats_excluded');

-- Performance : sans le CA de ces factures, ni les heures badgées ni les SAV de leurs OR. Ces heures sont
-- données à part (excluded_hours) : l'occupation les retire aussi de la présence.
do $$
declare
  v_def text := pg_get_functiondef('public.technician_performance(date, date)'::regprocedure);
begin
  v_def := pg_temp.hors_stats_swap(v_def, 'sav_cost_ht numeric)', 'sav_cost_ht numeric, excluded_hours numeric)');
  v_def := pg_temp.hors_stats_swap(v_def, 'and i.issued_at >= public.go_live_at()',
                        'and i.issued_at >= public.go_live_at() and not i.stats_excluded');
  v_def := pg_temp.hors_stats_swap(v_def, 'r.sav_of_repair_order_id is not null as is_sav',
    'r.sav_of_repair_order_id is not null as is_sav,
           coalesce(r.id in (select public.orders_out_of_stats()), false) as is_excluded');
  v_def := pg_temp.hors_stats_swap(v_def, 'where e.technician_id is not null and not e.is_sav
    group by e.technician_id
  ),', 'where e.technician_id is not null and not e.is_sav and not e.is_excluded
    group by e.technician_id
  ),
  -- OR dont la facture est hors statistiques
  excluded as (
    select e.technician_id, sum(e.hours) as hours
    from period_entries e
    where e.technician_id is not null and e.is_excluded
    group by e.technician_id
  ),');
  v_def := pg_temp.hors_stats_swap(v_def, 'where e.is_sav and e.sav_responsible_technician_id is not null',
                        'where e.is_sav and not e.is_excluded and e.sav_responsible_technician_id is not null');
  v_def := pg_temp.hors_stats_swap(v_def,
    'where r.sav_of_repair_order_id is not null and r.sav_responsible_technician_id is not null',
    'where r.sav_of_repair_order_id is not null and r.sav_responsible_technician_id is not null
      and r.id not in (select public.orders_out_of_stats())');
  v_def := pg_temp.hors_stats_swap(v_def, 'round(coalesce(st.cost, 0) + coalesce(so.parts_cost, 0), 2)',
    'round(coalesce(st.cost, 0) + coalesce(so.parts_cost, 0), 2),
    round(coalesce(ex.hours, 0), 2)');
  v_def := pg_temp.hors_stats_swap(v_def, 'left join presence pr on pr.technician_id = tech.id',
    'left join presence pr on pr.technician_id = tech.id
  left join excluded ex on ex.technician_id = tech.id');
  -- Une colonne de plus dans le résultat : la fonction est recréée
  drop function public.technician_performance(date, date);
  execute v_def;
end;
$$;
revoke execute on function public.technician_performance(date, date) from public, anon;
grant execute on function public.technician_performance(date, date) to authenticated, service_role;

-- Fonctions de la migration retirées : la session peut en appliquer d'autres ensuite
drop function pg_temp.hors_stats_patch_function(text, text, text);
drop function pg_temp.hors_stats_patch_view(text, text, text);
drop function pg_temp.hors_stats_swap(text, text, text);
