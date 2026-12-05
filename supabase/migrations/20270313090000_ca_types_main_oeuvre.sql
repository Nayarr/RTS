-- =============================================================================
-- CA par type de main d'œuvre : les types ajoutés dans Réglages › Taux horaires comptés à part
-- =============================================================================
-- Une ligne d'un type ajouté (électricité, peinture…) gardait seulement la catégorie du véhicule :
-- son CA partait dans « PL » ou « VUL » et le type n'apparaissait jamais dans les statistiques.
-- La ligne garde maintenant le type choisi (labor_rate_id), qui suit la ligne du devis à l'OR et
-- à la facture, et le CA de la main d'œuvre est ventilé par taux horaire, de base ou ajouté.
-- Pas de clé étrangère : une facture émise ne se modifie plus, et supprimer un type ne doit pas
-- toucher ses lignes ; la ligne d'un type supprimé retombe dans la catégorie du véhicule.

alter table public.quote_lines add column labor_rate_id uuid;
alter table public.ro_lines add column labor_rate_id uuid;
alter table public.invoice_lines add column labor_rate_id uuid;

comment on column public.quote_lines.labor_rate_id is
  'Type de main d''œuvre ajouté par la direction (labor_rates.id) ; vide pour un taux de base.';
comment on column public.ro_lines.labor_rate_id is
  'Type de main d''œuvre ajouté par la direction (labor_rates.id) ; vide pour un taux de base.';
comment on column public.invoice_lines.labor_rate_id is
  'Type de main d''œuvre ajouté par la direction (labor_rates.id) ; vide pour un taux de base.';

-- Type de la ligne : repris de la ligne d'origine (devis → OR → facture, OR → devis) s'il n'est
-- pas donné ; seulement un type ajouté qui existe ; effacé quand la catégorie de la ligne change
-- (la pastille de catégorie la ramène à un taux de base).
create function public.lines_labor_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source record;
begin
  if tg_op = 'UPDATE' then
    if new.labor_category is distinct from old.labor_category
       and new.labor_rate_id is not distinct from old.labor_rate_id then
      new.labor_rate_id := null;
    end if;
  elsif new.labor_rate_id is null then
    if tg_table_name = 'invoice_lines' then
      select l.labor_rate_id, l.labor_category into v_source from public.ro_lines l where l.id = new.source_ro_line_id;
      if v_source.labor_rate_id is null then
        select l.labor_rate_id, l.labor_category into v_source
        from public.quote_lines l where l.id = new.source_quote_line_id;
      end if;
    elsif tg_table_name = 'ro_lines' then
      select l.labor_rate_id, l.labor_category into v_source
      from public.quote_lines l where l.id = new.source_quote_line_id;
    else
      select l.labor_rate_id, l.labor_category into v_source from public.ro_lines l where l.id = new.source_ro_line_id;
    end if;
    if v_source.labor_category is not distinct from new.labor_category then
      new.labor_rate_id := v_source.labor_rate_id;
    end if;
  end if;

  if new.labor_rate_id is not null and (
       new.line_type <> 'labor'
       or not exists (select 1 from public.labor_rates r where r.id = new.labor_rate_id and r.category is null)) then
    new.labor_rate_id := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.lines_labor_rate() from public, anon, authenticated;

create trigger quote_lines_labor_rate before insert or update of labor_rate_id, labor_category, line_type
  on public.quote_lines for each row execute function public.lines_labor_rate();
create trigger ro_lines_labor_rate before insert or update of labor_rate_id, labor_category, line_type
  on public.ro_lines for each row execute function public.lines_labor_rate();
create trigger invoice_lines_labor_rate before insert or update of labor_rate_id, labor_category, line_type
  on public.invoice_lines for each row execute function public.lines_labor_rate();

-- Copies d'un devis ou d'une facture : le type suit la ligne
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

select pg_temp.patch_function('public.duplicate_quote(uuid)',
  'labor_category, package_id', 'labor_category, labor_rate_id, package_id');
select pg_temp.patch_function('public.duplicate_invoice(uuid)',
  'labor_category, package_id', 'labor_category, labor_rate_id, package_id');

-- CA de la main d'œuvre par taux horaire : les quatre catégories de base et les types ajoutés,
-- même à 0 €. Une ligne sans type compte dans sa catégorie (sans catégorie : poids lourds).
drop function public.labor_revenue_by_category(integer);

create function public.labor_revenue_by_category(p_months integer default 12)
returns table (rate_id uuid, category public.labor_category, label text, amount_ht numeric, hours numeric)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_first date := (date_trunc('month', public.paris_date(now()))
                   - make_interval(months => greatest(p_months, 1) - 1))::date;
begin
  if not public.can_read_accounting() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  with lines as (
    select coalesce(added.id, base.id) as rate_id,
           il.net_ht, coalesce(il.billed_hours, il.quantity) as hours
    from public.invoice_lines il
    join public.invoices i on i.id = il.invoice_id
    left join public.labor_rates added on added.id = il.labor_rate_id and added.category is null
    left join public.labor_rates base on base.category = coalesce(il.labor_category, 'pl'::public.labor_category)
    where i.status = 'issued' and il.line_type = 'labor'
      and i.issued_at >= (v_first::timestamp at time zone 'Europe/Paris') and i.issued_at >= public.go_live_at()
  )
  select r.id, r.category, r.label,
         coalesce(sum(l.net_ht), 0)::numeric(12,2),
         coalesce(sum(l.hours), 0)::numeric(10,2)
  from public.labor_rates r
  left join lines l on l.rate_id = r.id
  group by r.id, r.category, r.label, r.sort_order
  order by r.sort_order, r.label;
end;
$$;

revoke execute on function public.labor_revenue_by_category(integer) from public, anon;
grant execute on function public.labor_revenue_by_category(integer) to authenticated;
