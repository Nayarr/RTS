-- =============================================================================
-- Relevé d'heures : absences et retards comptés seulement quand ils en sont
-- =============================================================================
-- Des absences sortaient de nulle part :
--   - jours fériés comptés comme des jours travaillés (11 novembre, Noël…) ;
--   - fiche créée avant les débuts de la personne à la borne : chaque jour sans badgeage comptait,
--     alors que personne ne badgeait encore. On part maintenant du premier badgeage de la fiche ; une
--     fiche qui n'a jamais badgé n'a pas d'absence.
-- Et des retards aussi : arrivée un jour non travaillé (repos, semaine d'école, férié), en congé, ou
-- d'un compte qui ne badge pas. Les notifications les ignoraient déjà, le relevé les comptait.

-- ---------------------------------------------------------------------------
-- Jours fériés (France métropolitaine) : 8 dates fixes, et 3 qui dépendent de Pâques
-- ---------------------------------------------------------------------------
create function public.is_public_holiday(p_day date)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_year integer := extract(year from p_day)::integer;
  -- Dimanche de Pâques (calcul grégorien anonyme)
  a integer := v_year % 19;
  b integer := v_year / 100;
  c integer := v_year % 100;
  d integer;
  e integer;
  f integer;
  v_easter date;
begin
  -- Mois × 100 + jour : 1er janvier, 1er et 8 mai, 14 juillet, 15 août, 1er et 11 novembre, 25 décembre
  if extract(month from p_day) * 100 + extract(day from p_day)
     in (101, 501, 508, 714, 815, 1101, 1111, 1225) then
    return true;
  end if;
  d := (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
  e := (32 + 2 * (b % 4) + 2 * (c / 4) - d - c % 4) % 7;
  f := (a + 11 * d + 22 * e) / 451;
  v_easter := make_date(v_year, (d + e - 7 * f + 114) / 31, (d + e - 7 * f + 114) % 31 + 1);
  -- Lundi de Pâques, Ascension, lundi de Pentecôte
  return p_day in (v_easter + 1, v_easter + 39, v_easter + 50);
end;
$$;
revoke execute on function public.is_public_holiday(date) from public, anon;
grant execute on function public.is_public_holiday(date) to authenticated, service_role;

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

-- Jour férié : atelier fermé, comme le dimanche
select pg_temp.patch_function('public.technician_scheduled(uuid, date)',
  'when extract(isodow from p_day) = 7',
  'when extract(isodow from p_day) = 7 or public.is_public_holiday(p_day)');

-- Absence sans motif : à partir du premier badgeage de la fiche (avant, la personne ne se servait pas
-- encore de la borne). Le jour reste « travaillé » : un congé validé y compte toujours.
select pg_temp.patch_function('public.technician_schedule(date, date)',
  '         t.clock_required',
  '         t.clock_required and coalesce(
           d::date >= (select min(c.work_date) from public.clock_events c where c.technician_id = t.id), false)');

-- ---------------------------------------------------------------------------
-- Retards : jamais un jour non travaillé, en congé, ni pour un compte qui ne badge pas
-- ---------------------------------------------------------------------------
-- La vue s'exécute avec les droits de la personne connectée
grant execute on function public.attendance_day_off(uuid, date) to authenticated;

do $migration$
declare
  v_def text := pg_get_viewdef('public.v_daily_attendance'::regclass);
  v_old text := '> (expected + tolerance)) THEN';
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'v_daily_attendance : condition du retard introuvable';
  end if;
  execute 'create or replace view public.v_daily_attendance with (security_invoker = on) as '
    || replace(v_def, v_old,
               '> (expected + tolerance)) AND NOT public.attendance_day_off(technician_id, work_date) THEN');
end;
$migration$;

drop function pg_temp.patch_function(text, text, text);
