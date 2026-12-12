-- =============================================================================
-- Heures déclarées : comptées le jour où le technicien les saisit
--
-- Retour du client : un jour, LASSANA avait 2 h déclarées pour 5,3 h badgées sur son OR, alors
-- que l'OR affichait 6 h déclarées pour 5h40 badgées. Les lignes venues du devis sont créées le
-- jour de la transformation en OR, vides ; le technicien y met ses heures réelles le lendemain,
-- mais la charge de l'atelier les comptait au jour de création de la ligne.
-- - ro_lines.hours_declared_at : date de la dernière saisie du temps réel d'une tâche.
-- - Charge de l'atelier et détail des heures d'un technicien : comptés à cette date.
-- - Lignes existantes : date de leur dernière modification, la meilleure trace disponible.
-- =============================================================================

alter table public.ro_lines add column hours_declared_at timestamptz;
comment on column public.ro_lines.hours_declared_at is
  'Dernière saisie du temps réel de la tâche (estimated_hours) ; jour compté dans la charge de l''atelier.';

select set_config('rts.system', 'on', true);
update public.ro_lines
   set hours_declared_at = updated_at
 where kind = 'done' and coalesce(estimated_hours, 0) > 0;
select set_config('rts.system', '', true);

create function public.ro_lines_stamp_hours()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.hours_declared_at := case when coalesce(new.estimated_hours, 0) > 0 then coalesce(new.created_at, now()) end;
  elsif new.estimated_hours is distinct from old.estimated_hours then
    new.hours_declared_at := case when coalesce(new.estimated_hours, 0) > 0 then now() end;
  else
    new.hours_declared_at := old.hours_declared_at;
  end if;
  return new;
end;
$$;
comment on function public.ro_lines_stamp_hours() is
  'Date la saisie du temps réel d''une ligne d''OR ; personne ne la change à la main.';
-- Après le garde du technicien (ordre alphabétique) : il ne voit pas ce champ changer
revoke execute on function public.ro_lines_stamp_hours() from public, anon, authenticated;
create trigger ro_lines_stamp_hours
  before insert or update on public.ro_lines
  for each row execute function public.ro_lines_stamp_hours();

-- ---------------------------------------------------------------------------
-- Charge de l'atelier et détail des heures : jour de saisie du temps réel
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_fn regprocedure;
  v_def text;
  v_old text := 'public.paris_date(l.created_at)';
  v_new text := 'public.paris_date(coalesce(l.hours_declared_at, l.created_at))';
begin
  foreach v_fn in array array['public.workshop_workload(date,date)'::regprocedure,
                              'public.workshop_workload_detail(uuid,date,date)'::regprocedure] loop
    v_def := pg_get_functiondef(v_fn);
    if position(v_old in v_def) = 0 then
      raise exception 'Texte introuvable dans % : %', v_fn, v_old;
    end if;
    v_def := replace(v_def, v_old, v_new);
    if v_fn = 'public.workshop_workload_detail(uuid,date,date)'::regprocedure then
      if position('order by l.created_at, r.number' in v_def) = 0 then
        raise exception 'Tri introuvable dans %', v_fn;
      end if;
      v_def := replace(v_def, 'order by l.created_at, r.number',
                       'order by coalesce(l.hours_declared_at, l.created_at), r.number');
    end if;
    execute v_def;
  end loop;
end;
$migration$;
