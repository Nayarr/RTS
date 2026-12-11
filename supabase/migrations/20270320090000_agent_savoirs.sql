-- =============================================================================
-- Agent Direction : recherche dans l'historique des OR (« a-t-on déjà eu cette panne ? »)
--
-- Cherche les mots dans la demande, les travaux et les pièces des OR, sans tenir compte des accents
-- ni des accords. Un OR sort s'il contient au moins la moitié des mots ; les plus ressemblants
-- d'abord, puis les plus récents. Droits de la personne connectée (règles d'accès des OR).
-- =============================================================================
create or replace function public.search_repair_history(
  p_query text,
  p_brand text default null,
  p_plate text default null,
  p_limit integer default 8
)
returns jsonb
language sql
stable
security invoker
set search_path to ''
as $$
  with mots as (
    select coalesce(array_agg(distinct m.mot), '{}') as liste
    from unnest(tsvector_to_array(to_tsvector('french', extensions.unaccent(lower(coalesce(p_query, '')))))) as m(mot)
    where length(m.mot) > 2
  ),
  fiches as (
    select r.id, r.number, r.created_at, r.status, r.mileage, r.requested_work,
           v.plate, v.brand, v.model, c.name as client_name,
           (select jsonb_agg(l.description order by l.kind desc, l.position) from public.ro_lines l
             where l.repair_order_id = r.id and l.line_type not in ('part', 'text') and btrim(l.description) <> ''
               and l.kind = 'done') as travaux,
           (select jsonb_agg(l.description order by l.position) from public.ro_lines l
             where l.repair_order_id = r.id and l.line_type = 'part' and btrim(l.description) <> '') as pieces,
           tsvector_to_array(to_tsvector('french', extensions.unaccent(lower(
             r.requested_work || ' ' || coalesce(
               (select string_agg(l.description, ' ') from public.ro_lines l where l.repair_order_id = r.id), '')
           )))) as contenu
    from public.repair_orders r
    join public.vehicles v on v.id = r.vehicle_id
    left join public.clients c on c.id = r.client_id
    where (coalesce(btrim(p_brand), '') = '' or v.brand ilike '%' || btrim(p_brand) || '%')
      and (public.normalize_key(coalesce(p_plate, '')) = '' or v.plate_key = public.normalize_key(p_plate))
  ),
  notes as (
    select f.*, (select count(*) from unnest(m.liste) as x(mot) where x.mot = any (f.contenu)) as communs,
           cardinality(m.liste) as demandes
    from fiches f cross join mots m
  ),
  trouves as (
    select * from notes where demandes > 0 and communs >= greatest(1, ceil(demandes / 2.0))
  )
  select jsonb_build_object(
    'nombre', (select count(*) from trouves),
    'tous_les_mots', (select count(*) from trouves where communs = demandes),
    'vehicules', (select count(distinct plate) from trouves),
    'ordres', coalesce((
      select jsonb_agg(jsonb_build_object(
        'numero', o.number, 'date', (o.created_at at time zone 'Europe/Paris')::date, 'statut', o.status,
        'immatriculation', o.plate, 'marque', o.brand, 'modele', o.model, 'km', o.mileage,
        'client', o.client_name, 'demande', o.requested_work, 'travaux_faits', o.travaux, 'pieces', o.pieces
      ) order by o.communs desc, (o.travaux is not null) desc, o.created_at desc)
      from (
        select * from trouves order by communs desc, (travaux is not null) desc, created_at desc
        limit least(greatest(coalesce(p_limit, 8), 1), 20)
      ) o
    ), '[]'::jsonb)
  );
$$;

comment on function public.search_repair_history(text, text, text, integer) is
  'Historique des pannes pour l''Agent Direction : OR dont la demande, les travaux ou les pièces contiennent les mots.';
revoke execute on function public.search_repair_history(text, text, text, integer) from public, anon;
grant execute on function public.search_repair_history(text, text, text, integer) to authenticated;
