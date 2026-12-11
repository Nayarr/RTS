-- =============================================================================
-- Facture : les heures du devis accepté, et la date de fin de l'OR
-- =============================================================================
-- 1) Devis accepté de 5 h, mécano qui finit en 2 h : la facture reprend les 5 h. C'était déjà le cas
--    quand l'OR est créé depuis le devis ; pas quand le devis est fait depuis l'OR (l'OR existe, le
--    devis chiffre ses travaux, le client accepte) : la ligne de l'OR ne savait rien du devis et la
--    facture retombait sur le temps du mécano. Les heures et le prix horaire acceptés passent devant.
-- 2) Date de la prestation : date de fin de l'OR, posée à la création de la facture (la plus récente
--    pour une facture groupée). Toujours modifiable sur le brouillon.

-- ---------------------------------------------------------------------------
-- 1) Heures et prix horaire acceptés par le client pour une ligne d'OR
-- ---------------------------------------------------------------------------
create function public.accepted_quote_labor(p_ro_line_id uuid)
returns table (hours numeric, unit_price numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select ql.quantity, ql.unit_price
  from public.ro_lines l
  join public.quote_lines ql on ql.id = l.source_quote_line_id or ql.source_ro_line_id = l.id
  join public.quotes q on q.id = ql.quote_id
  where l.id = p_ro_line_id and l.line_type = 'labor' and ql.line_type = 'labor'
    and q.status = 'accepted' and ql.quantity > 0
    -- Heure entamée au devis (0,5 h devient 1 h) : ce n'est pas un temps changé au devis
    and ql.quantity is distinct from
        ceil(coalesce(nullif(l.billed_hours, 0), nullif(l.standard_hours, 0), nullif(l.estimated_hours, 0)))
  order by q.accepted_at desc nulls last, q.created_at desc
  limit 1;
$$;
revoke execute on function public.accepted_quote_labor(uuid) from public, anon, authenticated;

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

-- Brouillon de facture
select pg_temp.patch_function('public.build_invoice_draft(uuid[])',
  $old$    cross join lateral (
      select coalesce(nullif(l.billed_hours, 0), nullif(l.standard_hours, 0), nullif(l.estimated_hours, 0)) as hours
    ) h$old$,
  $new$    left join lateral public.accepted_quote_labor(l.id) accepted on true
    cross join lateral (
      -- Le devis accepté passe devant, puis le barème, et seulement ensuite le temps du mécano
      select coalesce(accepted.hours, nullif(l.billed_hours, 0), nullif(l.standard_hours, 0),
                      nullif(l.estimated_hours, 0)) as hours
    ) h$new$);
select pg_temp.patch_function('public.build_invoice_draft(uuid[])',
  'when l.line_type = ''labor'' and h.hours is not null then coalesce(l.unit_price, v_rate)',
  'when l.line_type = ''labor'' and h.hours is not null then coalesce(accepted.unit_price, l.unit_price, v_rate)');
select pg_temp.patch_function('public.build_invoice_draft(uuid[])',
  'l.standard_hours, coalesce(l.billed_hours, h.hours), l.package_id, l.id',
  'l.standard_hours, coalesce(accepted.hours, l.billed_hours, h.hours), l.package_id, l.id');

-- Fenêtre « Travaux réalisés avant le devis » : une tâche reprise sans temps par le devis n'était pas
-- encore faite, même si le bureau l'a chiffrée sur le devis. La fenêtre la proposait au temps du mécano.
select pg_temp.patch_function('public.pre_quote_work_lines(uuid)',
  'and coalesce(qd.unit_price, 0) = 0)',
  'and coalesce(l.unit_price, 0) = 0)');

-- ---------------------------------------------------------------------------
-- 2) Date de la prestation : fin de l'OR
-- ---------------------------------------------------------------------------
create function public.invoice_service_date(p_invoice_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select max(public.paris_date(r.completed_at))
  from public.invoice_repair_orders iro
  join public.repair_orders r on r.id = iro.repair_order_id
  where iro.invoice_id = p_invoice_id;
$$;
revoke execute on function public.invoice_service_date(uuid) from public, anon, authenticated;

-- À la création de la facture (OR rattaché au brouillon). La date saisie à la main n'est jamais changée.
create function public.invoice_repair_orders_service_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.invoices i
     set service_date = public.invoice_service_date(i.id)
   where i.id in (select n.invoice_id from new_links n) and i.status = 'draft' and i.service_date is null
     and public.invoice_service_date(i.id) is not null;
  return null;
end;
$$;
revoke execute on function public.invoice_repair_orders_service_date() from public, anon, authenticated;
create trigger invoice_repair_orders_service_date
  after insert on public.invoice_repair_orders
  referencing new table as new_links
  for each statement execute function public.invoice_repair_orders_service_date();

-- Brouillon préparé avant la fin des travaux : la date suit quand l'OR se termine
create function public.repair_orders_service_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.invoices i
     set service_date = public.invoice_service_date(i.id)
   where i.status = 'draft'
     and i.id in (select iro.invoice_id from public.invoice_repair_orders iro where iro.repair_order_id = new.id)
     and (i.service_date is null or i.service_date = public.paris_date(old.completed_at))
     and public.invoice_service_date(i.id) is distinct from i.service_date
     and public.invoice_service_date(i.id) is not null;
  return null;
end;
$$;
revoke execute on function public.repair_orders_service_date() from public, anon, authenticated;
create trigger repair_orders_service_date
  after update of completed_at, status on public.repair_orders
  for each row when (new.completed_at is distinct from old.completed_at)
  execute function public.repair_orders_service_date();

-- Brouillons en cours sans date
select set_config('rts.system', 'on', true);
update public.invoices i
   set service_date = public.invoice_service_date(i.id)
 where i.status = 'draft' and i.service_date is null and public.invoice_service_date(i.id) is not null;
select set_config('rts.system', '', true);

drop function pg_temp.patch_function(text, text, text);
