-- =============================================================================
-- Rendez-vous : plusieurs motifs et une note pour le technicien
-- =============================================================================
-- Les motifs restent dans appointments.reason, un par ligne, comme les tâches d'un OR
-- (repair_orders.requested_work) : un ancien rendez-vous à motif unique a donc un seul motif.
-- La note pour le technicien est une colonne à part, reprise par l'OR créé depuis le rendez-vous.

alter table public.appointments
  add column technician_note text
    constraint appointments_technician_note_length check (char_length(technician_note) <= 2000);

comment on column public.appointments.reason is
  'Motifs du rendez-vous, un par ligne (deviennent les tâches à faire de l''OR).';
comment on column public.appointments.technician_note is
  'Note pour le technicien : consigne reprise en haut de la fiche de l''OR créé depuis le rendez-vous.';

-- ---------------------------------------------------------------------------
-- Vue des rendez-vous : note ajoutée en fin de colonnes
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_def text := pg_get_viewdef('public.v_appointments_overview'::regclass);
  v_new text;
begin
  v_new := replace(v_def, 'r.number AS repair_order_number', 'r.number AS repair_order_number,
    a.technician_note');
  if v_new = v_def then
    raise exception 'v_appointments_overview : colonne repair_order_number introuvable';
  end if;
  execute 'create or replace view public.v_appointments_overview with (security_invoker = on) as ' || v_new;
end;
$migration$;

-- ---------------------------------------------------------------------------
-- Lignes d'une liste (motifs) : espaces retirés, lignes vides ôtées, null si rien
-- ---------------------------------------------------------------------------
create function public.clean_task_lines(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(string_agg(btrim(l.line), e'\n' order by l.ord), '')
  from unnest(regexp_split_to_array(coalesce(p_text, ''), e'\r?\n')) with ordinality as l(line, ord)
  where btrim(l.line) <> '';
$$;

comment on function public.clean_task_lines(text) is
  'Liste saisie une ligne par élément : lignes nettoyées, vides retirées, null si la liste est vide.';

-- Fonction interne : jamais appelable par un visiteur anonyme
revoke execute on function public.clean_task_lines(text) from public, anon;
grant execute on function public.clean_task_lines(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- save_appointment : motifs nettoyés (lignes vides retirées) et note
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_def text := pg_get_functiondef(
    'public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date)'::regprocedure
  );
  v_new text := v_def;
  v_old text;
begin
  -- Nouveau paramètre en dernier, facultatif : les appels existants (agent, contrats) restent valables
  v_old := v_new;
  v_new := replace(v_new, 'p_end_date date DEFAULT NULL::date)', 'p_end_date date DEFAULT NULL::date, p_technician_note text DEFAULT NULL::text)');
  if v_new = v_old then raise exception 'save_appointment : signature introuvable'; end if;

  v_old := v_new;
  v_new := replace(v_new, 'reason, technician_id, maintenance_contract_id, created_by)',
                          'reason, technician_id, maintenance_contract_id, created_by, technician_note)');
  if v_new = v_old then raise exception 'save_appointment : colonnes de l''insertion introuvables'; end if;

  v_old := v_new;
  v_new := replace(v_new, 'nullif(btrim(p_reason), ''''), p_technician_id, p_maintenance_contract_id, auth.uid())',
                          'public.clean_task_lines(p_reason), p_technician_id, p_maintenance_contract_id, auth.uid(),
            nullif(btrim(p_technician_note), ''''))');
  if v_new = v_old then raise exception 'save_appointment : valeurs de l''insertion introuvables'; end if;

  v_old := v_new;
  v_new := replace(v_new, 'reason = nullif(btrim(p_reason), ''''),',
                          'reason = public.clean_task_lines(p_reason),
        technician_note = nullif(btrim(p_technician_note), ''''),');
  if v_new = v_old then raise exception 'save_appointment : mise à jour introuvable'; end if;

  drop function public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date);
  execute v_new;
end;
$migration$;

revoke all on function public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date, text)
  from public, anon;
grant execute on function public.save_appointment(text, text, public.vehicle_type, date, time, time, text, uuid, uuid, uuid, date, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- OR créé depuis le rendez-vous : la note devient la note pour le technicien
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_def text := pg_get_functiondef('public.create_repair_order_from_appointment(uuid, boolean)'::regprocedure);
  v_new text := v_def;
  v_old text;
begin
  v_old := v_new;
  v_new := replace(v_new, 'created_by, inspection_required)', 'created_by, inspection_required, technician_note)');
  if v_new = v_old then raise exception 'create_repair_order_from_appointment : colonnes introuvables'; end if;

  v_old := v_new;
  v_new := replace(v_new, 'auth.uid(), coalesce(p_inspection_required, false))',
                          'auth.uid(), coalesce(p_inspection_required, false), nullif(btrim(v_appt.technician_note), ''''))');
  if v_new = v_old then raise exception 'create_repair_order_from_appointment : valeurs introuvables'; end if;

  execute v_new;
end;
$migration$;
