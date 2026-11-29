-- =============================================================================
-- Performance : écart d'estimation borné entre 0 et 100 %
-- =============================================================================
-- L'écart était divisé par le temps badgé : 2 h estimées pour 0,3 h badgée donnaient 567 %.
-- Il est maintenant divisé par le plus grand des deux temps (0 % = estimation exacte,
-- 100 % = aucun rapport). Seuls les badgeages terminés du technicien de l'OR comptent :
-- le temps d'un collègue ou un badgeage resté ouvert ne faussent plus l'écart.
do $migration$
declare
  v_def text := pg_get_functiondef('public.technician_performance(date, date)'::regprocedure);
  v_new text;
begin
  v_new := replace(
    v_def,
    'round(avg(abs(f.estimated - f.worked) / f.worked * 100)',
    'round(avg(abs(f.estimated - f.worked) / greatest(f.estimated, f.worked) * 100)'
  );
  if v_new = v_def then
    raise exception 'technician_performance : calcul de l''écart introuvable';
  end if;
  v_def := v_new;
  v_new := replace(
    v_def,
    'from public.time_entries t where t.repair_order_id = ro.id) as worked',
    'from public.time_entries t
            where t.repair_order_id = ro.id and t.technician_id = ro.technician_id
              and t.ended_at is not null) as worked'
  );
  if v_new = v_def then
    raise exception 'technician_performance : temps badgé de l''OR introuvable';
  end if;
  execute v_new;
end;
$migration$;

comment on function public.technician_performance(date, date) is
  'Performance des techniciens. estimate_deviation_percent : écart moyen entre l''estimation et le temps badgé '
  'par le technicien de l''OR, rapporté au plus grand des deux (entre 0 et 100).';
