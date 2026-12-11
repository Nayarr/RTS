-- =============================================================================
-- Remplacement d'un extincteur ou des étiquettes angles morts : 0,3 h au lieu de 0,5 h
-- =============================================================================
-- Référentiel (forfaits), lignes ajoutées par la fiche de contrôle, donc devis et factures. Le temps
-- barème passe devant le temps saisi par le technicien : 0,3 h facturée même s'il met 0,5 h.
-- L'étiquette du contrôle hayon et les contrôles d'extincteurs ne changent pas.

create function public.is_short_replacement(p_description text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_description, '') ~* '(extincteur|angles?\s+morts?)'
     and coalesce(p_description, '') !~* '(contr[ôo]le|v[ée]rification|visite|recharge)';
$$;
revoke execute on function public.is_short_replacement(text) from public, anon, authenticated;

-- Forfaits du référentiel : le prix suit seulement s'il valait une demi-heure au taux de sa catégorie
update public.service_packages p
   set price = case when p.price = round(0.5 * r.rate, 2) then round(0.3 * r.rate, 2) else p.price end,
       standard_hours = 0.3
  from (select s.id, (select l.hourly_rate from public.labor_rates l
                      where l.category = coalesce(s.category, 'pl'::public.labor_category) limit 1) as rate
        from public.service_packages s) r
 where r.id = p.id and p.standard_hours = 0.5 and public.is_short_replacement(p.name);

-- Fiche de contrôle : barème de la ligne « Remplacement … » ajoutée au passage en HS
do $migration$
declare
  v_def text := pg_get_functiondef('public.sync_inspection_work(uuid, jsonb, jsonb)'::regprocedure);
  v_field text;
  v_old text;
begin
  foreach v_field in array array['controles.etiquettes', 'controles.extincteur1', 'controles.extincteur2',
                                 'controles.extincteur6'] loop
    v_old := substring(v_def from '\(''' || replace(v_field, '.', '\.') || ''',[^\n]*null\)');
    if v_old is null then
      raise exception 'sync_inspection_work : case % introuvable', v_field;
    end if;
    v_def := replace(v_def, v_old, regexp_replace(v_old, 'null\)$', '0.3)'));
  end loop;
  v_old := 'when v_field.key = any (v_tyre_fields) then 0.5 end,';
  if position(v_old in v_def) = 0 then
    raise exception 'sync_inspection_work : barème introuvable';
  end if;
  execute replace(v_def, v_old, 'when v_field.key = any (v_tyre_fields) then 0.5 else v_field.hours end,');
end;
$migration$;

-- OR pas encore facturés : mêmes lignes, hors devis déjà accepté (le client a accepté ce temps)
select set_config('rts.system', 'on', true);
update public.ro_lines l
   set standard_hours = 0.3
  from public.repair_orders r
 where r.id = l.repair_order_id and r.status <> 'invoiced'
   and l.line_type in ('labor', 'package') and l.source_quote_line_id is null
   and coalesce(l.standard_hours, 0.5) = 0.5 and coalesce(l.billed_hours, 0) = 0
   and l.description ilike 'Remplacement %' and public.is_short_replacement(l.description);
select set_config('rts.system', '', true);
