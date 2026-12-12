-- =============================================================================
-- Mails reçus : actions proposées par l'agent d'après le mail et ses pièces jointes
--
-- Demande de la direction : d'après ce qu'il lit (liste de véhicules, bon de livraison, facture
-- fournisseur…), l'agent propose seul des mises à jour, mais une personne valide toujours : rien
-- ne s'applique sans le clic du bureau. Jamais de SQL libre : chaque type d'action passe par cette
-- migration, qui vérifie tout quand l'agent propose, puis de nouveau quand le bureau applique.
--
-- Types d'action :
--   deadline          échéance d'un véhicule (contrôle technique, hayon, tachygraphe, antipollution)
--   mileage           kilométrage relevé
--   vehicle           véhicule absent de la flotte du client, à créer
--   contact_email     nouvel e-mail de contact (fiche client, ou fiche fournisseur sans e-mail)
--   part_received     pièce livrée : pièce commandée sur un OR passée en « reçue » (ou ajoutée à
--                     l'OR choisi par le bureau)
--   consumable_stock  consommable livré : entrée en stock
--   supplier_invoice  facture fournisseur rangée dans les documents des OR concernés
--
-- Remplace, pour les nouveaux mails, les dates de contrôle proposées (20270107090000) : les mails
-- déjà triés gardent leur proposition d'avant.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Fiche véhicule : tachygraphe et dernier kilométrage relevé
-- ---------------------------------------------------------------------------
alter table public.vehicles
  add column tachograph_due_date date,
  add column mileage integer check (mileage >= 0 and mileage < 5000000),
  add column mileage_on date,
  add column mileage_source text check (char_length(mileage_source) <= 200);
comment on column public.vehicles.tachograph_due_date is 'Prochain contrôle du tachygraphe (tous les deux ans).';
comment on column public.vehicles.mileage is 'Dernier kilométrage relevé (fiche ou mail du client) ; les OR gardent le leur.';
comment on column public.vehicles.mileage_on is 'Jour du relevé du kilométrage de la fiche.';
comment on column public.vehicles.mileage_source is 'D''où vient le kilométrage de la fiche (« Fiche véhicule », « Mail de … »).';

-- Vue des véhicules : nouvelles colonnes ajoutées à la fin (les dépendances restent valides)
do $$
declare
  v_def text := pg_get_viewdef('public.v_vehicles_overview'::regclass);
  v_new text := regexp_replace(v_def, E'\n   FROM ',
    E',\n    v.tachograph_due_date,\n    v.mileage,\n    v.mileage_on,\n    v.mileage_source\n   FROM ');
begin
  if v_new = v_def then
    raise exception 'v_vehicles_overview : FROM introuvable';
  end if;
  execute 'create or replace view public.v_vehicles_overview with (security_invoker = on) as ' || v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Actions proposées
-- ---------------------------------------------------------------------------
create table public.inbox_mail_actions (
  id           uuid primary key default gen_random_uuid(),
  mail_id      uuid not null references public.inbox_emails (id) on delete cascade,
  position     integer not null,
  kind         text not null check (kind in ('deadline', 'mileage', 'vehicle', 'contact_email', 'part_received',
                                             'consumable_stock', 'supplier_invoice')),
  title        text not null check (char_length(title) between 1 and 300),
  detail       text not null default '' check (char_length(detail) <= 500),
  payload      jsonb not null check (jsonb_typeof(payload) = 'object'),
  -- blocked : écartée par la base (expliqué dans note), affichée pour information seulement
  status       text not null default 'proposed'
                 check (status in ('proposed', 'blocked', 'applied', 'dismissed', 'failed')),
  note         text check (char_length(note) <= 500),
  file_id      uuid references public.files (id) on delete set null,
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid references public.profiles (id) on delete set null,
  unique (mail_id, position)
);
create index inbox_mail_actions_mail_idx on public.inbox_mail_actions (mail_id, position);
create index inbox_mail_actions_file_idx on public.inbox_mail_actions (file_id) where file_id is not null;
create index inbox_mail_actions_decided_by_idx on public.inbox_mail_actions (decided_by) where decided_by is not null;
comment on table public.inbox_mail_actions is
  'Actions proposées par l''agent d''après un mail reçu : appliquées seulement après validation du bureau.';

alter table public.inbox_mail_actions enable row level security;
revoke all on public.inbox_mail_actions from public, anon, authenticated;
grant select on public.inbox_mail_actions to authenticated;
create policy inbox_mail_actions_select on public.inbox_mail_actions for select to authenticated
  using ((select public.is_office()));

-- ---------------------------------------------------------------------------
-- Textes affichés
-- ---------------------------------------------------------------------------
create function public.mail_action_date(p_date date)
returns text
language sql
immutable
set search_path = ''
as $$ select to_char(p_date, 'DD/MM/YYYY') $$;

create function public.mail_action_euros(p_amount numeric)
returns text
language sql
immutable
set search_path = ''
as $$ select replace(to_char(p_amount, 'FM999999990.00'), '.', ',') || ' €' $$;

create function public.mail_action_km(p_km integer)
returns text
language sql
immutable
set search_path = ''
as $$ select regexp_replace(p_km::text, '(\d)(?=(\d{3})+$)', '\1 ', 'g') || ' km' $$;

create function public.mail_action_number(p_value numeric)
returns text
language sql
immutable
set search_path = ''
as $$ select replace(trim(trailing '.' from trim(trailing '0' from p_value::text)), '.', ',') $$;

/** Valeur numérique lue dans la réponse du tri (« 2 », « 18,50 ») ; null si illisible ou négative. */
create function public.mail_action_numeric(p_value jsonb)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  v := replace(btrim(p_value #>> '{}'), ',', '.')::numeric;
  return case when v >= 0 and v < 1e9 then round(v, 2) end;
exception when others then
  return null;
end;
$$;

/** Date lue dans la réponse du tri (AAAA-MM-JJ) ; null si illisible. */
create function public.mail_action_parse_date(p_value text)
returns date
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  return p_value::date;
exception when others then
  return null;
end;
$$;

revoke execute on function public.mail_action_date(date), public.mail_action_euros(numeric),
  public.mail_action_km(integer), public.mail_action_number(numeric), public.mail_action_numeric(jsonb),
  public.mail_action_parse_date(text) from public, anon;

-- Libellés des échéances
create function public.mail_action_deadline_label(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'ct' then 'Contrôle technique'
    when 'tailgate' then 'Contrôle hayon'
    when 'tachograph' then 'Tachygraphe'
    when 'antipollution' then 'Antipollution'
  end
$$;
revoke execute on function public.mail_action_deadline_label(text) from public, anon;

/** Échéance de la fiche du véhicule pour un type de contrôle. */
create function public.mail_action_deadline_current(p_vehicle public.vehicles, p_kind text)
returns date
language sql
stable
set search_path = ''
as $$
  select case p_kind
    when 'ct' then p_vehicle.ct_due_date
    when 'tailgate' then p_vehicle.tailgate_due_date
    when 'tachograph' then p_vehicle.tachograph_due_date
    when 'antipollution' then p_vehicle.antipollution_due_date
  end
$$;
revoke execute on function public.mail_action_deadline_current(public.vehicles, text) from public, anon;

/**
 * Échéance lue cohérente (sinon null) : à venir et pas trop lointaine ; hayon au 1er du mois de
 * l'étiquette, sur un an ; les autres contrôles sur deux ans.
 */
create function public.mail_action_deadline_date(p_kind text, p_date date)
returns date
language plpgsql
stable
set search_path = ''
as $$
declare
  v_today date := public.paris_date(now());
  v_date date := p_date;
begin
  if v_date is null then
    return null;
  end if;
  if p_kind = 'tailgate' then
    v_date := date_trunc('month', v_date)::date;
    return case when v_date >= date_trunc('month', v_today)::date and v_date <= v_today + interval '13 months'
                then v_date end;
  end if;
  return case when v_date > v_today and v_date <= v_today + interval '25 months' then v_date end;
end;
$$;
revoke execute on function public.mail_action_deadline_date(text, date) from public, anon;

/** Texte d'une échéance : « 03/2027 » pour le hayon, la date sinon. */
create function public.mail_action_deadline_text(p_kind text, p_date date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_date is null then 'pas de date'
              when p_kind = 'tailgate' then to_char(p_date, 'MM/YYYY')
              else public.mail_action_date(p_date) end
$$;
revoke execute on function public.mail_action_deadline_text(text, date) from public, anon;

/** Dernier kilométrage connu d'un véhicule (fiche ou dernier OR) : km, jour, et d'où il vient. */
create function public.vehicle_last_mileage(p_vehicle_id uuid)
returns table (km integer, recorded_on date, source text)
language sql
stable
set search_path = ''
as $$
  select km, recorded_on, source
  from (
    select v.mileage as km, v.mileage_on as recorded_on, coalesce(v.mileage_source, 'Fiche véhicule') as source
    from public.vehicles v
    where v.id = p_vehicle_id and v.mileage is not null
    union all
    select r.mileage, public.paris_date(r.created_at), '#OR ' || coalesce(r.number, '')
    from public.repair_orders r
    where r.vehicle_id = p_vehicle_id and r.mileage is not null
  ) known
  order by km desc nulls last
  limit 1
$$;
revoke execute on function public.vehicle_last_mileage(uuid) from public, anon;
grant execute on function public.vehicle_last_mileage(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Propositions : ce que le tri a relevé, vérifié par la base (mail-inbox, clé de service)
--
-- p_items : [{type, …}] tel que rendu par le tri (voir mail-inbox/actions.ts) ;
-- p_files : {"nom du fichier en minuscules": id du fichier gardé} pour les factures fournisseur.
-- Les fichiers fournis sans action retenue sont marqués supprimés (effacés ensuite de R2).
-- ---------------------------------------------------------------------------
create function public.propose_inbox_mail_actions(p_mail_id uuid, p_items jsonb, p_files jsonb default '{}'::jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mail public.inbox_emails;
  v_client public.clients;
  v_supplier public.suppliers;
  v_item jsonb;
  v_vehicle public.vehicles;
  v_position integer := 0;
  v_count integer := 0;
  v_plate text;
  v_key text;
  v_kind text;
  v_date date;
  v_current date;
  v_km integer;
  v_last record;
  v_email text;
  v_label text;
  v_qty numeric;
  v_price numeric;
  v_line_id uuid;
  v_line_ro uuid;
  v_line_number text;
  v_line_plate text;
  v_consumable public.consumables;
  v_file_id uuid;
  v_ro_ids uuid[];
  v_ro_numbers text;
  v_seen text[] := '{}'::text[];
  v_new_vehicles jsonb := '{}'::jsonb;   -- plate_key → position de l'action « vehicle »
  v_used_lines uuid[] := '{}'::uuid[];
  v_payload jsonb;
  v_type_label text;
  v_amount numeric;
  v_today date := public.paris_date(now());
  v_name text;
begin
  select * into v_mail from public.inbox_emails where id = p_mail_id;
  if not found or exists (select 1 from public.inbox_mail_actions where mail_id = p_mail_id) then
    return 0;
  end if;
  if v_mail.client_id is not null then
    select * into v_client from public.clients where id = v_mail.client_id;
  end if;
  -- Fournisseur qui écrit : même adresse, ou même domaine (hors messageries grand public)
  select * into v_supplier from public.suppliers s
   where lower(s.email) = lower(v_mail.from_address)
      or (split_part(lower(s.email), '@', 2) = split_part(lower(v_mail.from_address), '@', 2)
          and split_part(lower(v_mail.from_address), '@', 2) not in
              ('gmail.com', 'hotmail.com', 'hotmail.fr', 'outlook.com', 'outlook.fr', 'live.fr', 'yahoo.fr',
               'yahoo.com', 'orange.fr', 'wanadoo.fr', 'free.fr', 'sfr.fr', 'laposte.net', 'icloud.com'))
   order by lower(s.email) = lower(v_mail.from_address) desc
   limit 1;

  -- 1. Véhicules à créer (avant les échéances : celles d'un véhicule à créer y sont jointes)
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
                 where e ->> 'type' = 'vehicule' limit 60 loop
    v_plate := upper(btrim(coalesce(v_item ->> 'immatriculation', '')));
    v_key := public.normalize_key(v_plate);
    continue when v_key = '' or length(v_plate) > 20 or v_key = any (v_seen);
    v_seen := v_seen || v_key;
    v_name := btrim(concat_ws(' ', nullif(btrim(v_item ->> 'marque'), ''), nullif(btrim(v_item ->> 'modele'), '')));
    select * into v_vehicle from public.vehicles where plate_key = v_key limit 1;
    if found then
      -- Déjà connu de l'atelier : rien à créer (signalé s'il est chez un autre client)
      if v_mail.client_id is not null and v_vehicle.client_id is distinct from v_mail.client_id then
        v_position := v_position + 1;
        insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload, status, note)
        values (p_mail_id, v_position, 'vehicle', left(concat_ws(' · ', v_plate, nullif(v_name, '')), 300), '',
                jsonb_build_object('plate', v_plate), 'blocked', 'Véhicule déjà enregistré pour un autre client');
      end if;
      continue;
    end if;
    if v_mail.client_id is null then
      v_position := v_position + 1;
      insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload, status, note)
      values (p_mail_id, v_position, 'vehicle', left(concat_ws(' · ', v_plate, nullif(v_name, '')), 300), '',
              jsonb_build_object('plate', v_plate), 'blocked',
              'Expéditeur qui n''est pas un client connu : véhicule à créer depuis la fiche du client');
      continue;
    end if;
    v_type_label := case v_item ->> 'genre' when 'pl' then 'poids lourd' when 'vul' then 'utilitaire'
                                            when 'remorque' then 'remorque' end;
    v_payload := jsonb_build_object(
      'plate', v_plate,
      'brand', nullif(left(btrim(coalesce(v_item ->> 'marque', '')), 60), ''),
      'model', nullif(left(btrim(coalesce(v_item ->> 'modele', '')), 60), ''),
      'vehicle_type', case when v_item ->> 'genre' in ('pl', 'vul', 'remorque') then v_item ->> 'genre' end,
      'year', case when (v_item ->> 'annee') ~ '^(19|20)\d{2}$' then (v_item ->> 'annee')::integer end,
      'client_id', v_mail.client_id,
      'deadlines', '{}'::jsonb);
    v_position := v_position + 1;
    insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
    values (p_mail_id, v_position, 'vehicle',
            left(concat_ws(' · ', v_plate, nullif(v_name, ''), v_type_label, v_payload ->> 'year'), 300),
            left('dans la flotte de ' || v_client.name, 500), v_payload);
    v_new_vehicles := v_new_vehicles || jsonb_build_object(v_key, v_position);
  end loop;

  -- 2. Échéances
  v_seen := '{}'::text[];
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
                 where e ->> 'type' = 'echeance' limit 200 loop
    v_kind := case v_item ->> 'controle' when 'ct' then 'ct' when 'hayon' then 'tailgate'
                                        when 'tachygraphe' then 'tachograph' when 'antipollution' then 'antipollution' end;
    v_plate := upper(btrim(coalesce(v_item ->> 'immatriculation', '')));
    v_key := public.normalize_key(v_plate);
    v_date := public.mail_action_deadline_date(v_kind, public.mail_action_parse_date(v_item ->> 'date'));
    continue when v_kind is null or v_key = '' or v_date is null or (v_key || ':' || v_kind) = any (v_seen);
    v_seen := v_seen || (v_key || ':' || v_kind);
    -- Véhicule à créer : l'échéance part avec lui
    if v_new_vehicles ? v_key then
      update public.inbox_mail_actions
         set payload = jsonb_set(payload, array['deadlines', v_kind], to_jsonb(v_date)),
             detail = left(detail || ' · ' || public.mail_action_deadline_label(v_kind) || ' ' ||
                           public.mail_action_deadline_text(v_kind, v_date), 500)
       where mail_id = p_mail_id and position = (v_new_vehicles ->> v_key)::integer;
      continue;
    end if;
    select * into v_vehicle from public.vehicles where plate_key = v_key and archived_at is null limit 1;
    if not found then
      continue;
    end if;
    if v_mail.client_id is not null and v_vehicle.client_id is distinct from v_mail.client_id then
      v_position := v_position + 1;
      insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload, status, note)
      values (p_mail_id, v_position, 'deadline', v_vehicle.plate || ' · ' || public.mail_action_deadline_label(v_kind), '',
              jsonb_build_object('vehicle_id', v_vehicle.id, 'kind', v_kind), 'blocked',
              'Véhicule d''un autre client : la base l''a écarté');
      continue;
    end if;
    -- Antipollution : utilitaires seulement ; tachygraphe : pas de remorque
    continue when (v_kind = 'antipollution' and v_vehicle.vehicle_type <> 'vul')
               or (v_kind = 'tachograph' and v_vehicle.vehicle_type = 'remorque');
    v_current := public.mail_action_deadline_current(v_vehicle, v_kind);
    continue when v_current is not null and v_date <= v_current;
    v_position := v_position + 1;
    insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
    values (p_mail_id, v_position, 'deadline', v_vehicle.plate || ' · ' || public.mail_action_deadline_label(v_kind),
            public.mail_action_deadline_text(v_kind, v_current) || ' → ' || public.mail_action_deadline_text(v_kind, v_date),
            jsonb_build_object('vehicle_id', v_vehicle.id, 'plate', v_vehicle.plate, 'kind', v_kind,
                               'date', v_date, 'current', v_current));
  end loop;

  -- 3. Kilométrages
  v_seen := '{}'::text[];
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
                 where e ->> 'type' = 'kilometrage' limit 100 loop
    v_plate := upper(btrim(coalesce(v_item ->> 'immatriculation', '')));
    v_key := public.normalize_key(v_plate);
    v_km := floor(public.mail_action_numeric(v_item -> 'km'))::integer;
    continue when v_key = '' or v_km is null or v_km < 1 or v_km >= 5000000 or v_key = any (v_seen);
    v_seen := v_seen || v_key;
    select * into v_vehicle from public.vehicles where plate_key = v_key and archived_at is null limit 1;
    continue when not found or (v_mail.client_id is not null and v_vehicle.client_id is distinct from v_mail.client_id);
    select * into v_last from public.vehicle_last_mileage(v_vehicle.id);
    continue when v_last.km is not null and v_km <= v_last.km;
    v_date := coalesce(public.mail_action_parse_date(v_item ->> 'date'), public.paris_date(v_mail.received_at));
    if v_date > v_today then
      v_date := v_today;
    end if;
    v_position := v_position + 1;
    insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
    values (p_mail_id, v_position, 'mileage', v_vehicle.plate || ' · ' || public.mail_action_km(v_km),
            case when v_last.km is null then 'aucun relevé jusqu''ici'
                 else 'dernier relevé ' || public.mail_action_km(v_last.km) ||
                      case when v_last.source like '#OR %'
                           then ', sur l''' || substr(v_last.source, 5) || ' du ' || coalesce(public.mail_action_date(v_last.recorded_on), '?')
                           else coalesce(', le ' || public.mail_action_date(v_last.recorded_on), '') || ' (' ||
                                lower(left(v_last.source, 1)) || substr(v_last.source, 2) || ')' end end,
            jsonb_build_object('vehicle_id', v_vehicle.id, 'plate', v_vehicle.plate, 'km', v_km, 'on', v_date));
  end loop;

  -- 4. Nouvel e-mail de contact (client qui écrit, ou fournisseur encore sans e-mail)
  v_seen := '{}'::text[];
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
                 where e ->> 'type' = 'email_contact' limit 10 loop
    v_email := lower(btrim(coalesce(v_item ->> 'email', '')));
    v_label := left(coalesce(nullif(btrim(v_item ->> 'libelle'), ''), 'Contact'), 60);
    continue when v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254
               or v_email = any (v_seen);
    v_seen := v_seen || v_email;
    if v_client.id is not null then
      continue when lower(coalesce(v_client.email, '')) = v_email
                 or exists (select 1 from jsonb_array_elements(v_client.other_emails) o where lower(o ->> 'email') = v_email);
      v_position := v_position + 1;
      if jsonb_array_length(v_client.other_emails) >= 5 then
        insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload, status, note)
        values (p_mail_id, v_position, 'contact_email', v_email, '', jsonb_build_object('email', v_email), 'blocked',
                'La fiche client a déjà 5 autres e-mails');
      else
        insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
        values (p_mail_id, v_position, 'contact_email', v_email,
                left('fiche client ' || v_client.name || ' · autres e-mails (' || v_label || ')', 500),
                jsonb_build_object('target', 'client', 'client_id', v_client.id, 'email', v_email, 'label', v_label));
      end if;
    elsif v_supplier.id is not null and v_supplier.email is null then
      v_position := v_position + 1;
      insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
      values (p_mail_id, v_position, 'contact_email', v_email,
              left('fiche fournisseur ' || v_supplier.name || ' · e-mail du fournisseur', 500),
              jsonb_build_object('target', 'supplier', 'supplier_id', v_supplier.id, 'email', v_email));
    end if;
  end loop;

  -- 5. Pièces livrées : pièce commandée sur un OR, sinon consommable du stock, sinon OR à choisir
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
                 where e ->> 'type' = 'piece_recue' limit 100 loop
    v_key := public.normalize_key(coalesce(v_item ->> 'reference', ''));
    v_name := left(btrim(coalesce(nullif(btrim(v_item ->> 'designation'), ''), v_item ->> 'reference', '')), 200);
    v_qty := coalesce(nullif(public.mail_action_numeric(v_item -> 'quantite'), 0), 1);
    v_price := public.mail_action_numeric(v_item -> 'prix_achat');
    continue when v_name = '';
    v_line_id := null;
    if v_key <> '' then
      select l.id, l.repair_order_id, r.number, ve.plate into v_line_id, v_line_ro, v_line_number, v_line_plate
        from public.ro_lines l
        join public.repair_orders r on r.id = l.repair_order_id
        left join public.vehicles ve on ve.id = r.vehicle_id
       where l.line_type = 'part' and l.order_status in ('ordered', 'to_order')
         and r.status <> 'invoiced'
         and (public.normalize_key(coalesce(l.manufacturer_ref, '')) = v_key
              or public.normalize_key(coalesce(l.oem_ref, '')) = v_key)
         and not (l.id = any (v_used_lines))
       order by (l.supplier_id is not distinct from v_supplier.id) desc, (l.order_status = 'ordered') desc, l.created_at
       limit 1;
    end if;
    if v_line_id is not null then
      v_used_lines := v_used_lines || v_line_id;
      v_position := v_position + 1;
      insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
      values (p_mail_id, v_position, 'part_received',
              left(v_name || ' x ' || public.mail_action_number(v_qty), 300),
              left(concat_ws(' · ', v_line_number, v_line_plate, 'commandée → reçue',
                             'achat ' || public.mail_action_euros(v_price)), 500),
              jsonb_build_object('ro_line_id', v_line_id, 'repair_order_id', v_line_ro,
                                 'purchase_price', v_price, 'quantity', v_qty));
      continue;
    end if;
    -- Consommable : son nom dans la désignation (le plus long l'emporte)
    select * into v_consumable from public.consumables c
     where c.is_active
       and length(public.normalize_key(c.name)) >= 4
       and public.normalize_key(v_name) like '%' || public.normalize_key(c.name) || '%'
     order by length(public.normalize_key(c.name)) desc
     limit 1;
    if v_consumable.id is not null then
      v_position := v_position + 1;
      insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
      values (p_mail_id, v_position, 'consumable_stock',
              left(v_consumable.name || ' x ' || public.mail_action_number(v_qty), 300),
              left(concat_ws(' · ', 'stock ' || public.mail_action_number(v_consumable.stock_qty) || ' → ' ||
                                    public.mail_action_number(v_consumable.stock_qty + v_qty),
                             'achat ' || public.mail_action_euros(v_price)), 500),
              jsonb_build_object('consumable_id', v_consumable.id, 'quantity', v_qty, 'purchase_price', v_price));
      v_consumable := null;
      continue;
    end if;
    v_position := v_position + 1;
    insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload)
    values (p_mail_id, v_position, 'part_received',
            left(concat_ws(' ', v_name, nullif(btrim(v_item ->> 'reference'), '')) || ' x ' ||
                 public.mail_action_number(v_qty), 300),
            'aucune commande en attente : choisis l''OR',
            jsonb_build_object('ro_line_id', null, 'needs_ro', true, 'description', v_name,
                               'reference', nullif(left(btrim(coalesce(v_item ->> 'reference', '')), 60), ''),
                               'quantity', v_qty, 'purchase_price', v_price, 'supplier_id', v_supplier.id));
  end loop;

  -- 6. Factures fournisseur : rangées sur les OR des pièces livrées de ce mail, sinon OR à choisir
  select array_agg(distinct (payload ->> 'repair_order_id')::uuid) into v_ro_ids
    from public.inbox_mail_actions
   where mail_id = p_mail_id and kind = 'part_received' and payload ->> 'repair_order_id' is not null;
  select string_agg(r.number, ' et ' order by r.number) into v_ro_numbers
    from public.repair_orders r where r.id = any (coalesce(v_ro_ids, '{}'));
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
                 where e ->> 'type' = 'facture_fournisseur' limit 5 loop
    v_file_id := case when (coalesce(p_files, '{}'::jsonb) ->> lower(btrim(coalesce(v_item ->> 'fichier', '')))) ~
                           '^[0-9a-f-]{36}$'
                      then (p_files ->> lower(btrim(v_item ->> 'fichier')))::uuid end;
    continue when v_file_id is null or not exists (select 1 from public.files where id = v_file_id)
               or exists (select 1 from public.inbox_mail_actions where mail_id = p_mail_id and file_id = v_file_id);
    v_amount := public.mail_action_numeric(v_item -> 'montant_ttc');
    v_label := left(btrim(concat_ws(' ', 'Facture', coalesce(v_supplier.name, nullif(v_mail.from_name, ''), v_mail.from_address),
                                    nullif(btrim(v_item ->> 'numero'), ''))), 120);
    v_position := v_position + 1;
    insert into public.inbox_mail_actions (mail_id, position, kind, title, detail, payload, file_id)
    values (p_mail_id, v_position, 'supplier_invoice',
            left(concat_ws(' · ', v_label, case when v_amount is not null then public.mail_action_euros(v_amount) || ' TTC' end), 300),
            case when v_ro_numbers is null then 'à ranger dans les documents d''un OR : choisis l''OR'
                 else left('rangée dans les documents de l''' || v_ro_numbers, 500) end,
            jsonb_build_object('label', v_label, 'repair_order_ids', to_jsonb(coalesce(v_ro_ids, '{}')),
                               'needs_ro', v_ro_ids is null),
            v_file_id);
  end loop;

  -- Factures gardées pour rien : effacées
  update public.files set deleted_at = now()
   where deleted_at is null
     and id in (select (value)::uuid from jsonb_each_text(coalesce(p_files, '{}'::jsonb))
                 where value ~ '^[0-9a-f-]{36}$')
     and not exists (select 1 from public.inbox_mail_actions a where a.mail_id = p_mail_id and a.file_id = files.id);

  select count(*) into v_count from public.inbox_mail_actions where mail_id = p_mail_id and status = 'proposed';
  return v_count;
end;
$$;
revoke execute on function public.propose_inbox_mail_actions(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.propose_inbox_mail_actions(uuid, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Application d'une action (appelée seulement par apply_inbox_mail_actions) : tout est revérifié
-- ---------------------------------------------------------------------------
create function public.apply_inbox_mail_action(p_action public.inbox_mail_actions, p_mail public.inbox_emails,
                                               p_choice jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p jsonb := p_action.payload;
  v_vehicle public.vehicles;
  v_current date;
  v_last record;
  v_plate text;
  v_client public.clients;
  v_ro public.repair_orders;
  v_ro_id uuid;
  v_ro_ids uuid[];
  v_line public.ro_lines;
  v_type text;
  v_year integer;
  v_position integer;
  v_from text := coalesce(nullif(p_mail.from_name, ''), p_mail.from_address);
begin
  case p_action.kind
  when 'deadline' then
    select * into v_vehicle from public.vehicles where id = (p ->> 'vehicle_id')::uuid and archived_at is null for update;
    if not found then
      raise exception 'Véhicule introuvable ou archivé';
    end if;
    v_current := public.mail_action_deadline_current(v_vehicle, p ->> 'kind');
    if v_current is not null and v_current >= (p ->> 'date')::date then
      raise exception 'la fiche a déjà une date plus tardive (%)', public.mail_action_deadline_text(p ->> 'kind', v_current);
    end if;
    update public.vehicles
       set ct_due_date = case when p ->> 'kind' = 'ct' then (p ->> 'date')::date else ct_due_date end,
           tailgate_due_date = case when p ->> 'kind' = 'tailgate' then (p ->> 'date')::date else tailgate_due_date end,
           tachograph_due_date = case when p ->> 'kind' = 'tachograph' then (p ->> 'date')::date else tachograph_due_date end,
           antipollution_due_date = case when p ->> 'kind' = 'antipollution' then (p ->> 'date')::date else antipollution_due_date end
     where id = v_vehicle.id;

  when 'mileage' then
    select * into v_vehicle from public.vehicles where id = (p ->> 'vehicle_id')::uuid and archived_at is null for update;
    if not found then
      raise exception 'Véhicule introuvable ou archivé';
    end if;
    select * into v_last from public.vehicle_last_mileage(v_vehicle.id);
    if v_last.km is not null and v_last.km >= (p ->> 'km')::integer then
      raise exception 'un kilométrage plus élevé est déjà connu (%)', public.mail_action_km(v_last.km);
    end if;
    update public.vehicles
       set mileage = (p ->> 'km')::integer, mileage_on = (p ->> 'on')::date,
           mileage_source = left('Mail de ' || v_from, 200)
     where id = v_vehicle.id;

  when 'vehicle' then
    -- Le bureau peut corriger plaque, marque, modèle, type et année avant de créer
    v_plate := upper(btrim(coalesce(p_choice ->> 'plate', p ->> 'plate')));
    if public.normalize_key(v_plate) = '' or length(v_plate) > 20 then
      raise exception 'Plaque invalide';
    end if;
    if exists (select 1 from public.vehicles where plate_key = public.normalize_key(v_plate)) then
      raise exception 'la plaque % est déjà enregistrée', v_plate;
    end if;
    v_type := coalesce(nullif(p_choice ->> 'vehicle_type', ''), p ->> 'vehicle_type', 'pl');
    if v_type not in ('pl', 'vul', 'remorque') then
      raise exception 'Type de véhicule invalide';
    end if;
    v_year := case when coalesce(p_choice ->> 'year', p ->> 'year', '') ~ '^(19|20)\d{2}$'
                   then coalesce(p_choice ->> 'year', p ->> 'year')::integer end;
    select * into v_client from public.clients where id = (p ->> 'client_id')::uuid;
    if not found then
      raise exception 'Client introuvable';
    end if;
    insert into public.vehicles (plate, client_id, vehicle_type, brand, model, notes,
                                 ct_due_date, tailgate_due_date, tachograph_due_date, antipollution_due_date)
    values (v_plate, v_client.id, v_type::public.vehicle_type,
            nullif(left(btrim(coalesce(p_choice ->> 'brand', p ->> 'brand', '')), 60), ''),
            nullif(left(btrim(coalesce(p_choice ->> 'model', p ->> 'model', '')), 60), ''),
            case when v_year is not null then 'Année : ' || v_year || ' (d''après un mail de ' || v_from || ')' end,
            (p #>> '{deadlines,ct}')::date, (p #>> '{deadlines,tailgate}')::date,
            case when v_type <> 'remorque' then (p #>> '{deadlines,tachograph}')::date end,
            case when v_type = 'vul' then (p #>> '{deadlines,antipollution}')::date end);

  when 'contact_email' then
    if p ->> 'target' = 'client' then
      select * into v_client from public.clients where id = (p ->> 'client_id')::uuid for update;
      if not found then
        raise exception 'Client introuvable';
      end if;
      if lower(coalesce(v_client.email, '')) = p ->> 'email'
         or exists (select 1 from jsonb_array_elements(v_client.other_emails) o where lower(o ->> 'email') = p ->> 'email') then
        raise exception 'cet e-mail est déjà sur la fiche';
      end if;
      if jsonb_array_length(v_client.other_emails) >= 5 then
        raise exception 'la fiche client a déjà 5 autres e-mails';
      end if;
      update public.clients
         set other_emails = other_emails || jsonb_build_array(jsonb_build_object(
               'label', p ->> 'label', 'email', p ->> 'email', 'billing_copy', false))
       where id = v_client.id;
    else
      update public.suppliers set email = p ->> 'email'
       where id = (p ->> 'supplier_id')::uuid and email is null;
      if not found then
        raise exception 'le fournisseur a déjà un e-mail';
      end if;
    end if;

  when 'part_received' then
    if p ->> 'ro_line_id' is not null then
      select * into v_line from public.ro_lines where id = (p ->> 'ro_line_id')::uuid for update;
      if not found then
        raise exception 'Pièce retirée de l''OR';
      end if;
      if v_line.order_status = 'received' then
        raise exception 'pièce déjà reçue';
      end if;
      update public.ro_lines
         set order_status = 'received',
             purchase_price = coalesce((p ->> 'purchase_price')::numeric, purchase_price)
       where id = v_line.id;
    else
      v_ro_id := case when coalesce(p_choice ->> 'repair_order_id', '') ~ '^[0-9a-f-]{36}$'
                      then (p_choice ->> 'repair_order_id')::uuid end;
      if v_ro_id is null then
        raise exception 'Choisis l''OR de cette pièce';
      end if;
      select * into v_ro from public.repair_orders where id = v_ro_id;
      if not found or v_ro.status = 'invoiced' then
        raise exception 'OR introuvable ou déjà facturé';
      end if;
      select coalesce(max(position), 0) + 1 into v_position from public.ro_lines where repair_order_id = v_ro.id;
      insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity,
                                   purchase_price, manufacturer_ref, supplier_id, order_status)
      values (v_ro.id, 'done', v_position, 'part', p ->> 'description', (p ->> 'quantity')::numeric,
              (p ->> 'purchase_price')::numeric, p ->> 'reference', (p ->> 'supplier_id')::uuid, 'received');
    end if;

  when 'consumable_stock' then
    if not exists (select 1 from public.consumables where id = (p ->> 'consumable_id')::uuid and is_active) then
      raise exception 'Consommable introuvable ou désactivé';
    end if;
    insert into public.consumable_movements (consumable_id, quantity, reason, note, created_by)
    values ((p ->> 'consumable_id')::uuid, (p ->> 'quantity')::numeric, 'restock',
            left('Livraison reçue par mail de ' || v_from, 500), auth.uid());
    if p ->> 'purchase_price' is not null then
      update public.consumables set purchase_price = (p ->> 'purchase_price')::numeric
       where id = (p ->> 'consumable_id')::uuid;
    end if;

  when 'supplier_invoice' then
    if p_action.file_id is null then
      raise exception 'Facture introuvable';
    end if;
    v_ro_ids := case when coalesce(p_choice ->> 'repair_order_id', '') ~ '^[0-9a-f-]{36}$'
                     then array[(p_choice ->> 'repair_order_id')::uuid]
                     else array(select (jsonb_array_elements_text(p -> 'repair_order_ids'))::uuid) end;
    if coalesce(array_length(v_ro_ids, 1), 0) = 0 then
      raise exception 'Choisis l''OR de cette facture';
    end if;
    if exists (select 1 from unnest(v_ro_ids) i left join public.repair_orders r on r.id = i where r.id is null) then
      raise exception 'OR introuvable';
    end if;
    insert into public.ro_photos (repair_order_id, file_id, label, created_by)
    select i, p_action.file_id, p ->> 'label', auth.uid() from unnest(v_ro_ids) i;

  else
    raise exception 'Action inconnue';
  end case;
end;
$$;
revoke execute on function public.apply_inbox_mail_action(public.inbox_mail_actions, public.inbox_emails, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bureau : actions cochées appliquées, les autres écartées (une action qui échoue n'empêche pas
-- les autres ; elle est notée avec la raison)
-- p_choices : {"id de l'action": {repair_order_id, plate, brand, model, vehicle_type, year}}
-- ---------------------------------------------------------------------------
create function public.apply_inbox_mail_actions(p_mail_id uuid, p_action_ids uuid[], p_choices jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mail public.inbox_emails;
  v_action public.inbox_mail_actions;
  v_applied integer := 0;
  v_failed integer := 0;
  v_dismissed integer := 0;
  v_message text;
begin
  perform public.assert_office();
  select * into v_mail from public.inbox_emails where id = p_mail_id for update;
  if not found then
    raise exception 'Mail introuvable' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.inbox_mail_actions where mail_id = p_mail_id and status = 'proposed') then
    raise exception 'Propositions déjà traitées' using errcode = 'P0001';
  end if;
  for v_action in select * from public.inbox_mail_actions
                   where mail_id = p_mail_id and status = 'proposed' order by position for update loop
    if v_action.id = any (coalesce(p_action_ids, '{}')) then
      begin
        perform public.apply_inbox_mail_action(v_action, v_mail, coalesce(p_choices -> v_action.id::text, '{}'::jsonb));
        update public.inbox_mail_actions set status = 'applied', note = null, decided_at = now(), decided_by = auth.uid()
         where id = v_action.id;
        v_applied := v_applied + 1;
      exception when others then
        get stacked diagnostics v_message = message_text;
        update public.inbox_mail_actions
           set status = 'failed', note = left(v_message, 500), decided_at = now(), decided_by = auth.uid()
         where id = v_action.id;
        v_failed := v_failed + 1;
      end;
    else
      update public.inbox_mail_actions set status = 'dismissed', decided_at = now(), decided_by = auth.uid()
       where id = v_action.id;
      v_dismissed := v_dismissed + 1;
    end if;
  end loop;
  -- Factures non rangées : effacées
  update public.files f set deleted_at = now()
   where f.deleted_at is null
     and f.id in (select file_id from public.inbox_mail_actions
                   where mail_id = p_mail_id and file_id is not null and status in ('dismissed', 'failed', 'blocked'));
  return jsonb_build_object('applied', v_applied, 'failed', v_failed, 'dismissed', v_dismissed);
end;
$$;
revoke execute on function public.apply_inbox_mail_actions(uuid, uuid[], jsonb) from public, anon;
grant execute on function public.apply_inbox_mail_actions(uuid, uuid[], jsonb) to authenticated;
