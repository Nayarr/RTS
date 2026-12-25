-- =============================================================================
-- Location de places de parking (rubrique Location › Parking)
--
--   * Contrat : un client, des lignes « nombre de places × prix HT par mois », sans limite de places.
--     Mois par mois (tacite reconduction d'un mois) ou durée fixée (s'arrête toute seule).
--   * Facture mensuelle préparée en BROUILLON au début de chaque période (jour anniversaire du
--     début), jamais émise toute seule : le bureau la vérifie et la valide.
--   * Contrat écrit : texte complet gardé avec le contrat, signé en ligne par le client (même lien
--     que l'OR et la location). Le document signé est figé avec son empreinte ; places ou prix
--     modifiés ensuite : nouvelle version (avenant) à signer.
--   * Particulier : rétractation (14 jours) et résiliation en ligne depuis son contrat.
--
-- À ne pas confondre avec les « frais de stationnement » des camions réparés (parking_rate_*).
-- =============================================================================

alter table public.document_sequences
  drop constraint document_sequences_key_check,
  add constraint document_sequences_key_check
    check (key in ('repair_order', 'quote', 'invoice', 'credit_note', 'parking_contract'));
insert into public.document_sequences (key, prefix, pad_length, last_value) values ('parking_contract', 'PK', 5, 0);

alter table public.company_settings add column consumer_mediator text not null default '';
comment on column public.company_settings.consumer_mediator is
  'Médiateur de la consommation (nom, adresse, site) : repris dans les contrats des particuliers.';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.parking_contracts (
  id               uuid primary key default gen_random_uuid(),
  number           text not null unique,
  client_id        uuid not null references public.clients (id) on delete restrict,
  start_date       date not null,
  -- null : mois par mois, reconduit tacitement ; sinon durée ferme en mois
  duration_months  integer check (duration_months between 1 and 120),
  site_address     text not null check (btrim(site_address) <> ''),
  vehicles         text,
  deposit          numeric(12,2) not null default 0 check (deposit >= 0),
  terms            jsonb not null check (jsonb_typeof(terms) = 'array' and jsonb_array_length(terms) > 0),
  -- Version du contrat : augmente quand un contrat déjà signé est modifié (avenant)
  revision         integer not null default 1 check (revision > 0),
  effective_on     date not null,
  -- Périodes déjà passées en facturation (brouillon préparé, ou antérieures à la saisie du contrat)
  billed_periods   integer not null default 0 check (billed_periods >= 0),
  -- Places et prix de la dernière facture préparée (un changement ne compte qu'à la suivante)
  billed_lines     jsonb,
  -- Dernier jour du contrat après un arrêt (la veille du début : jamais commencé)
  end_on           date,
  end_reason       text,
  withdrawn_at     timestamptz,
  public_token     text unique,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_on is null or end_on >= start_date - 1)
);
create index parking_contracts_client_idx on public.parking_contracts (client_id);
comment on table public.parking_contracts is
  'Location de places de parking au mois : tacite reconduction ou durée fixée, facture mensuelle en brouillon.';

create table public.parking_contract_lines (
  id           uuid primary key default gen_random_uuid(),
  contract_id  uuid not null references public.parking_contracts (id) on delete cascade,
  position     integer not null default 0,
  label        text not null default '',
  quantity     integer not null check (quantity between 1 and 1000),
  unit_price   numeric(12,2) not null check (unit_price > 0)
);
create index parking_contract_lines_contract_idx on public.parking_contract_lines (contract_id, position);
comment on table public.parking_contract_lines is 'Places louées : nombre × prix HT par place et par mois.';

create table public.parking_contract_signatures (
  id                 uuid primary key default gen_random_uuid(),
  contract_id        uuid not null references public.parking_contracts (id) on delete restrict,
  revision           integer not null,
  signer_name        text not null,
  signed_at          timestamptz not null default now(),
  signature_file_id  uuid not null references public.files (id) on delete restrict,
  document           jsonb not null,
  fingerprint        text not null,
  unique (contract_id, revision)
);
comment on table public.parking_contract_signatures is
  'Preuve de signature : document exact accepté par le client, son empreinte SHA-256, nom et date. Jamais modifié.';

create function public.parking_signatures_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Un contrat signé ne se modifie pas et ne se supprime pas' using errcode = '42501';
end;
$$;
revoke execute on function public.parking_signatures_immutable() from public, anon, authenticated;
create trigger parking_signatures_immutable before update or delete on public.parking_contract_signatures
  for each row execute function public.parking_signatures_immutable();

create trigger set_updated_at before update on public.parking_contracts
  for each row execute function public.set_updated_at();

-- Lecture : bureau et comptable. Écriture : uniquement par les fonctions ci-dessous.
alter table public.parking_contracts enable row level security;
alter table public.parking_contract_lines enable row level security;
alter table public.parking_contract_signatures enable row level security;
create policy parking_contracts_read on public.parking_contracts for select to authenticated using ((select public.can_bill()));
create policy parking_contract_lines_read on public.parking_contract_lines for select to authenticated using ((select public.can_bill()));
create policy parking_contract_signatures_read on public.parking_contract_signatures for select to authenticated using ((select public.can_bill()));
revoke all on public.parking_contracts, public.parking_contract_lines, public.parking_contract_signatures from anon, authenticated;
grant select on public.parking_contracts, public.parking_contract_lines, public.parking_contract_signatures to authenticated;

alter table public.invoices
  add column parking_contract_id uuid references public.parking_contracts (id) on delete restrict,
  add column parking_period_start date,
  add constraint invoices_parking_period_check check ((parking_contract_id is null) = (parking_period_start is null));
-- Une période n'est préparée qu'une fois
create unique index invoices_parking_period_key on public.invoices (parking_contract_id, parking_period_start)
  where parking_contract_id is not null;

alter table public.signature_requests
  add column parking_contract_id uuid references public.parking_contracts (id) on delete cascade,
  drop constraint signature_requests_target_check,
  add constraint signature_requests_target_check
    check (num_nonnulls(repair_order_id, rental_id, quote_id, parking_contract_id) = 1),
  add constraint signature_requests_parking_channel_check check (parking_contract_id is null or channel = 'email');
create index signature_requests_parking_idx on public.signature_requests (parking_contract_id, created_at desc)
  where parking_contract_id is not null;

-- ---------------------------------------------------------------------------
-- Factures : ni « Fournitures et recyclage », ni exonération de TVA
-- ---------------------------------------------------------------------------

create or replace function public.add_supplies_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vat numeric;
  v_fee numeric;
begin
  select default_vat_rate, supplies_fee_ht into v_vat, v_fee from public.company_settings;
  if coalesce(v_fee, 0) <= 0 then
    return null;
  end if;
  if tg_table_name = 'quotes' then
    if new.legacy_id is null then
      insert into public.quote_lines (quote_id, section, position, line_type, description, unit_price, quantity, vat_rate)
      values (new.id, 'planned', 1000, 'consumable', 'Fournitures et recyclage', v_fee, 1, coalesce(v_vat, 20));
    end if;
  elsif new.maintenance_contract_id is null and new.rental_id is null and new.parking_contract_id is null
        and not new.is_legacy_import and new.legacy_id is null then
    insert into public.invoice_lines (invoice_id, position, line_type, description, unit_price, quantity, vat_rate)
    values (new.id, 1000, 'consumable', 'Fournitures et recyclage', v_fee, 1, coalesce(v_vat, 20));
  end if;
  return null;
end;
$$;

-- Le parking est un immeuble situé en France : TVA française, même pour un client étranger.
create or replace function public.invoices_default_vat_exemption()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mention text := public.client_vat_exemption(new.client_id);
begin
  if new.status = 'draft' and not new.vat_exempt and new.vat_scheme = 'normal' and v_mention is not null
     and new.parking_contract_id is null then
    new.vat_exempt := true;
    new.vat_exempt_mention := v_mention;
    new.client_vat_number := (select vat_number from public.clients where id = new.client_id);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Périodes
-- ---------------------------------------------------------------------------

-- Début de la période n (0 : la première), compté depuis le premier jour : pas de décalage après février.
create function public.parking_period_start(p_start date, p_index integer)
returns date
language sql
immutable
set search_path = ''
as $$
  select (p_start + make_interval(months => p_index))::date;
$$;

-- Dernier jour du contrat (arrêt ou fin de la durée fixée) ; null : pas de fin prévue.
create function public.parking_contract_end(p_contract public.parking_contracts)
returns date
language sql
immutable
set search_path = ''
as $$
  select least(p_contract.end_on,
               case when p_contract.duration_months is not null
                    then public.parking_period_start(p_contract.start_date, p_contract.duration_months) - 1 end);
$$;

-- Rang de la période qui contient ce jour (-1 avant le début).
create function public.parking_period_index(p_start date, p_day date)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n integer := (extract(year from p_day) - extract(year from p_start))::integer * 12
                 + (extract(month from p_day) - extract(month from p_start))::integer;
begin
  if p_day < p_start then
    return -1;
  end if;
  if public.parking_period_start(p_start, v_n) > p_day then
    v_n := v_n - 1;
  end if;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Brouillons mensuels
-- ---------------------------------------------------------------------------

-- Lignes du brouillon d'une période. Professionnel : mois commencé dû en entier. Particulier : jours loués.
create function public.fill_parking_invoice(p_invoice_id uuid, p_contract public.parking_contracts, p_from date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to date := public.parking_period_start(p_contract.start_date,
                                           public.parking_period_index(p_contract.start_date, p_from) + 1) - 1;
  v_end date := public.parking_contract_end(p_contract);
  v_ratio numeric := 1;
begin
  if v_end < v_to and exists (select 1 from public.clients where id = p_contract.client_id and kind = 'individual') then
    v_ratio := (v_end - p_from + 1)::numeric / (v_to - p_from + 1);
    v_to := v_end;
  end if;
  delete from public.invoice_lines where invoice_id = p_invoice_id;
  insert into public.invoice_lines (invoice_id, position, line_type, description, unit_price, quantity, vat_rate)
  select p_invoice_id, ord - 1, 'package',
         'Location de ' || case when (l ->> 'quantity')::integer > 1 then 'places' else 'place' end || ' de parking'
           || case when l ->> 'label' <> '' then ' · ' || (l ->> 'label') else '' end
           || E'\nPériode du ' || to_char(p_from, 'DD/MM/YYYY') || ' au ' || to_char(v_to, 'DD/MM/YYYY')
           || ' · contrat ' || p_contract.number,
         round((l ->> 'unit_price')::numeric * v_ratio, 2), (l ->> 'quantity')::integer,
         (select default_vat_rate from public.company_settings)
  from jsonb_array_elements(p_contract.billed_lines) with ordinality as t(l, ord);
end;
$$;

-- Fin changée (arrêt, rétractation, arrêt annulé) : le brouillon en cours d'un particulier suit le nombre
-- de jours. Une facture déjà émise ne change pas (avoir à faire par le bureau).
create function public.adjust_parking_draft(p_contract public.parking_contracts)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from date := public.parking_period_start(p_contract.start_date, p_contract.billed_periods - 1);
  v_invoice_id uuid;
begin
  if p_contract.billed_periods = 0
     or not exists (select 1 from public.clients where id = p_contract.client_id and kind = 'individual')
     or public.parking_contract_end(p_contract) < v_from then
    return;
  end if;
  select id into v_invoice_id from public.invoices
  where parking_contract_id = p_contract.id and parking_period_start = v_from and status = 'draft' for update;
  if found then
    perform public.fill_parking_invoice(v_invoice_id, p_contract, v_from);
  end if;
end;
$$;

-- Prépare les factures dues à ce jour (période payée d'avance). Rejouable : une période, un brouillon.
create function public.bill_parking_contracts(p_contract_id uuid default null, p_today date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, public.paris_date(now()));
  v_id uuid;
  v_contract public.parking_contracts;
  v_end date;
  v_from date;
  v_client text;
  v_invoice_id uuid;
  v_total numeric;
  v_count integer := 0;
begin
  for v_id in
    select id from public.parking_contracts
    where (p_contract_id is null or id = p_contract_id) and start_date <= v_today
    order by number
  loop
    select * into v_contract from public.parking_contracts where id = v_id for update;
    v_end := public.parking_contract_end(v_contract);
    select name into v_client from public.clients where id = v_contract.client_id;
    loop
      v_from := public.parking_period_start(v_contract.start_date, v_contract.billed_periods);
      exit when v_from > v_today or v_from > coalesce(v_end, 'infinity'::date);
      insert into public.invoices (client_id, vehicle_label, service_date, parking_contract_id, parking_period_start, created_by)
      values (v_contract.client_id, 'Location de parking', v_from, v_contract.id, v_from, auth.uid())
      returning id into v_invoice_id;
      update public.parking_contracts
         set billed_periods = billed_periods + 1,
             billed_lines = (select jsonb_agg(jsonb_build_object('label', btrim(l.label), 'quantity', l.quantity,
                                                                 'unit_price', l.unit_price) order by l.position, l.id)
                             from public.parking_contract_lines l where l.contract_id = v_id)
       where id = v_id returning * into v_contract;
      perform public.fill_parking_invoice(v_invoice_id, v_contract, v_from);
      select sum(round(unit_price * quantity, 2)) into v_total from public.invoice_lines where invoice_id = v_invoice_id;

      insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
      select role, 'parking_invoice_draft', 'Facture parking à valider : ' || v_client,
             v_contract.number || ' · mois du ' || to_char(v_from, 'DD/MM/YYYY')
               || ' · ' || replace(to_char(v_total, 'FM999999990.00'), '.', ',') || ' € HT',
             '/factures/' || v_invoice_id, 'parking_invoice:' || v_id || ':' || v_from || ':' || role
      from unnest(array['direction', 'reception']::public.app_role[]) as role
      on conflict (dedupe_key) do nothing;
      v_count := v_count + 1;
    end loop;

    -- Durée fixée : prévenir deux semaines avant la fin, rien ne la prolonge
    if v_contract.duration_months is not null and v_contract.end_on is null and v_today between v_end - 14 and v_end then
      insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
      select role, 'parking_ending', 'Parking : fin du contrat de ' || v_client,
             v_contract.number || ' se termine le ' || to_char(v_end, 'DD/MM/YYYY') || ', sans reconduction',
             '/location/parking/' || v_id, 'parking_ending:' || v_id || ':' || v_end || ':' || role
      from unnest(array['direction', 'reception']::public.app_role[]) as role
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Toutes les 15 minutes : factures de parking dues, reconduction des locations, puis e-mails
create or replace function public.run_auto_mails()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.bill_parking_contracts();
  perform public.renew_overdue_rentals();
  if not exists (select 1 from public.app_settings where mail_send_enabled and auto_mails_enabled) then
    return null;
  end if;
  return public.invoke_edge_function('auto-mails');
end;
$$;

-- ---------------------------------------------------------------------------
-- Bureau : créer, modifier, arrêter
-- ---------------------------------------------------------------------------

create function public.set_parking_lines(p_contract_id uuid, p_lines jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Ajoute au moins une place' using errcode = '22023';
  end if;
  delete from public.parking_contract_lines where contract_id = p_contract_id;
  insert into public.parking_contract_lines (contract_id, position, label, quantity, unit_price)
  select p_contract_id, (ord - 1)::integer, coalesce(btrim(line ->> 'label'), ''),
         (line ->> 'quantity')::integer, (line ->> 'unit_price')::numeric
  from jsonb_array_elements(p_lines) with ordinality as t(line, ord);
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Indique un nombre de places et un prix supérieur à 0 sur chaque ligne' using errcode = '22023';
end;
$$;

create function public.create_parking_contract(
  p_client_id uuid,
  p_start_date date,
  p_duration_months integer,
  p_site_address text,
  p_vehicles text,
  p_deposit numeric,
  p_lines jsonb,
  p_terms jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.paris_date(now());
  v_id uuid;
begin
  perform public.assert_office();
  if p_start_date is null then
    raise exception 'Indique la date de début' using errcode = '22023';
  end if;
  if p_duration_months is not null and public.parking_period_start(p_start_date, p_duration_months) <= v_today then
    raise exception 'Cette durée est déjà terminée : vérifie la date de début' using errcode = '22023';
  end if;
  insert into public.parking_contracts (number, client_id, start_date, duration_months, site_address, vehicles,
                                        deposit, terms, effective_on, billed_periods, created_by)
  values (public.next_document_number('parking_contract'), p_client_id, p_start_date, p_duration_months,
          btrim(p_site_address), nullif(btrim(p_vehicles), ''), coalesce(p_deposit, 0), p_terms, p_start_date,
          -- Contrat commencé avant sa saisie : seule la période en cours est facturée, pas les mois passés
          greatest(public.parking_period_index(p_start_date, v_today), 0), auth.uid())
  returning id into v_id;
  perform public.set_parking_lines(v_id, p_lines);
  perform public.bill_parking_contracts(v_id);
  return v_id;
end;
$$;

-- Nouvelles places ou nouveaux prix : à partir de la prochaine facture. Contrat déjà signé : avenant à signer.
create function public.update_parking_contract(p_id uuid, p_vehicles text, p_lines jsonb, p_terms jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.parking_contracts;
  v_signed boolean;
begin
  perform public.assert_office();
  select * into v_contract from public.parking_contracts where id = p_id for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if public.parking_contract_end(v_contract) < public.paris_date(now()) then
    raise exception 'Contrat terminé : plus modifiable' using errcode = 'P0001';
  end if;
  v_signed := exists (select 1 from public.parking_contract_signatures
                      where contract_id = p_id and revision = v_contract.revision);
  update public.parking_contracts
     set vehicles = nullif(btrim(p_vehicles), ''),
         terms = p_terms,
         revision = revision + case when v_signed then 1 else 0 end,
         effective_on = case when v_signed or v_contract.revision > 1
                             then public.parking_period_start(start_date, billed_periods) else effective_on end
   where id = p_id;
  perform public.set_parking_lines(p_id, p_lines);
end;
$$;

-- Arrêt au jour choisi (compris) ; null : annule un arrêt prévu.
create function public.stop_parking_contract(p_id uuid, p_end_on date, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.paris_date(now());
  v_contract public.parking_contracts;
  v_term date;
begin
  perform public.assert_office();
  select * into v_contract from public.parking_contracts where id = p_id for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if v_contract.withdrawn_at is not null or public.parking_contract_end(v_contract) < v_today then
    raise exception 'Ce contrat est déjà terminé' using errcode = 'P0001';
  end if;
  if p_end_on is not null then
    if p_end_on < (case when v_contract.start_date > v_today then v_contract.start_date - 1 else v_today end) then
      raise exception 'La fin du contrat ne peut pas être dans le passé' using errcode = '22023';
    end if;
    v_term := public.parking_period_start(v_contract.start_date, v_contract.duration_months) - 1;
    if p_end_on > v_term then
      raise exception 'Le contrat se termine déjà le %', to_char(v_term, 'DD/MM/YYYY') using errcode = '22023';
    end if;
  end if;
  update public.parking_contracts
     set end_on = p_end_on, end_reason = case when p_end_on is null then null else nullif(btrim(p_reason), '') end
   where id = p_id returning * into v_contract;
  perform public.adjust_parking_draft(v_contract);
  if p_end_on < v_contract.start_date then
    update public.signature_requests set status = 'cancelled' where parking_contract_id = p_id and status = 'pending';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Document : ce que le client lit et signe
-- ---------------------------------------------------------------------------

create function public.parking_live_document(p_contract public.parking_contracts)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'number', p_contract.number,
    'revision', p_contract.revision,
    'effective_on', p_contract.effective_on,
    'created_at', p_contract.created_at,
    'issued_by', (select full_name from public.profiles where id = p_contract.created_by),
    'lessor', (select jsonb_build_object(
                 'legal_name', legal_name, 'legal_form', legal_form, 'share_capital', share_capital,
                 'address_line', address_line, 'postal_code', postal_code, 'city', city, 'siret', siret,
                 'rcs', rcs, 'vat_number', vat_number, 'email', email, 'phone', phone)
               from public.company_settings),
    'tenant', (select jsonb_build_object(
                 'name', name, 'kind', kind, 'contact_name', contact_name, 'address', billing_address,
                 'siret', siret, 'country', country, 'foreign_id', foreign_id, 'vat_number', vat_number,
                 'email', email, 'phone', phone)
               from public.clients where id = p_contract.client_id),
    'site_address', p_contract.site_address,
    'vehicles', p_contract.vehicles,
    'lines', (select jsonb_agg(jsonb_build_object('label', label, 'quantity', quantity, 'unit_price', unit_price)
                               order by position, id)
              from public.parking_contract_lines where contract_id = p_contract.id),
    'vat_rate', (select default_vat_rate from public.company_settings),
    'start_date', p_contract.start_date,
    'duration_months', p_contract.duration_months,
    'fixed_end', public.parking_period_start(p_contract.start_date, p_contract.duration_months) - 1,
    'deposit', p_contract.deposit,
    'terms', p_contract.terms);
$$;

-- Dernier jour pour se rétracter : 14 jours après la première signature, reporté après un week-end.
create function public.parking_withdrawal_deadline(p_contract_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select d + case extract(isodow from d)::integer when 6 then 2 when 7 then 1 else 0 end
  from (select public.paris_date(min(signed_at)) + 14 as d
        from public.parking_contract_signatures where contract_id = p_contract_id) s;
$$;

-- Version signée si elle existe (texte figé), sinon version en cours ; « live » : état du jour, hors empreinte.
create function public.parking_document_json(p_contract public.parking_contracts)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_signature public.parking_contract_signatures;
  v_today date := public.paris_date(now());
  v_end date := public.parking_contract_end(p_contract);
  v_first_signature boolean;
  v_individual boolean;
begin
  select * into v_signature from public.parking_contract_signatures
  where contract_id = p_contract.id and revision = p_contract.revision;
  v_first_signature := exists (select 1 from public.parking_contract_signatures where contract_id = p_contract.id);
  v_individual := (select kind = 'individual' from public.clients where id = p_contract.client_id);
  return coalesce(v_signature.document, public.parking_live_document(p_contract)) || jsonb_build_object(
    'signed_at', v_signature.signed_at,
    'signer_name', v_signature.signer_name,
    'live', jsonb_build_object(
      'signed_fingerprint', v_signature.fingerprint,
      'end_on', v_end,
      'stopped', p_contract.end_on is not null,
      'withdrawn_at', p_contract.withdrawn_at,
      'ended', coalesce(v_end < v_today, false),
      'withdraw_until', case when v_individual and v_first_signature and p_contract.withdrawn_at is null
                                  and public.parking_withdrawal_deadline(p_contract.id) >= v_today
                             then public.parking_withdrawal_deadline(p_contract.id) end,
      'can_terminate', v_individual and v_first_signature and p_contract.duration_months is null
                       and p_contract.end_on is null));
end;
$$;

create function public.parking_contract_document(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contract public.parking_contracts;
begin
  perform public.assert_billing();
  select * into v_contract from public.parking_contracts where id = p_id;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  return public.parking_document_json(v_contract);
end;
$$;

-- ---------------------------------------------------------------------------
-- Signature à distance et consultation
-- ---------------------------------------------------------------------------

create function public.request_parking_signature(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.parking_contracts;
  v_request public.signature_requests;
begin
  perform public.assert_office();
  select * into v_contract from public.parking_contracts where id = p_id for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if public.parking_contract_end(v_contract) < public.paris_date(now()) or v_contract.end_on < v_contract.start_date then
    raise exception 'Contrat terminé : il ne se signe plus' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.parking_contract_signatures where contract_id = p_id and revision = v_contract.revision) then
    raise exception 'Le client a déjà signé ce contrat' using errcode = 'P0001';
  end if;
  select * into v_request from public.signature_requests
  where parking_contract_id = p_id and status = 'pending' and expires_at > now()
  order by created_at desc limit 1;
  if not found then
    insert into public.signature_requests (parking_contract_id, channel, public_token, expires_at, created_by)
    values (p_id, 'email', public.generate_public_token(), now() + interval '7 days', auth.uid())
    returning * into v_request;
  end if;
  return public.signature_request_json(v_request);
end;
$$;

create function public.parking_signature_request(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_request public.signature_requests;
begin
  perform public.assert_billing();
  select * into v_request from public.signature_requests
  where parking_contract_id = p_id order by created_at desc limit 1;
  return case when v_request.id is null then null else public.signature_request_json(v_request) end;
end;
$$;

create function public.share_parking_contract(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  perform public.assert_office();
  update public.parking_contracts set public_token = coalesce(public_token, public.generate_public_token())
   where id = p_id returning public_token into v_token;
  if v_token is null then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  return v_token;
end;
$$;

create function public.apply_parking_signature(
  p_request public.signature_requests,
  p_signer_name text,
  p_signature_file_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.parking_contracts;
  v_document jsonb;
  v_client text;
begin
  select * into v_contract from public.parking_contracts where id = p_request.parking_contract_id for update;
  if exists (select 1 from public.parking_contract_signatures
             where contract_id = v_contract.id and revision = v_contract.revision) then
    raise exception 'Ce contrat est déjà signé' using errcode = 'P0001';
  end if;
  if public.parking_contract_end(v_contract) < public.paris_date(now()) or v_contract.end_on < v_contract.start_date then
    raise exception 'Lien de signature expiré : contactez l''atelier' using errcode = 'P0001';
  end if;
  v_document := public.parking_live_document(v_contract);
  insert into public.parking_contract_signatures (contract_id, revision, signer_name, signature_file_id, document, fingerprint)
  values (v_contract.id, v_contract.revision, btrim(p_signer_name), p_signature_file_id, v_document,
          encode(sha256(convert_to(v_document::text, 'UTF8')), 'hex'));
  update public.signature_requests
     set status = 'signed', signed_at = now(), signer_name = btrim(p_signer_name), signature_file_id = p_signature_file_id
   where id = p_request.id;
  update public.signature_requests set status = 'cancelled'
   where parking_contract_id = v_contract.id and status = 'pending';

  select name into v_client from public.clients where id = v_contract.client_id;
  insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
  select role, 'signature_received', 'Contrat de parking signé : ' || v_client,
         v_contract.number || ' · signé en ligne par ' || btrim(p_signer_name) || ' · envoie-lui son exemplaire signé',
         '/location/parking/' || v_contract.id, 'signature-' || p_request.id || '-' || role
  from unnest(array['direction', 'reception']::public.app_role[]) as role
  on conflict (dedupe_key) do nothing;
end;
$$;

create or replace function public.open_signature_link(p_token text)
returns public.signature_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.signature_requests;
begin
  select * into v_request from public.signature_requests where public_token = p_token and channel = 'email';
  if not found then
    raise exception 'Lien de signature inconnu' using errcode = 'P0002';
  end if;
  -- Le document d'abord, puis la demande : même ordre que l'émission de la facture
  perform 1 from public.repair_orders where id = v_request.repair_order_id for update;
  perform 1 from public.rentals where id = v_request.rental_id for update;
  perform 1 from public.parking_contracts where id = v_request.parking_contract_id for update;
  select * into v_request from public.signature_requests where id = v_request.id for update;

  if v_request.status = 'signed' then
    raise exception '%', case when v_request.repair_order_id is not null then 'Cet ordre de réparation est déjà signé'
                              else 'Ce contrat est déjà signé' end using errcode = 'P0001';
  end if;
  if v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'Lien de signature expiré : contactez l''atelier' using errcode = 'P0001';
  end if;
  return v_request;
end;
$$;

create or replace function public.public_sign_link(
  p_token text,
  p_signer_name text,
  p_signature_file_id uuid,
  p_fingerprint text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.signature_requests;
begin
  v_request := public.open_signature_link(p_token);
  if coalesce(btrim(p_signer_name), '') = '' then
    raise exception 'Indiquez votre nom' using errcode = '22023';
  end if;
  if p_signature_file_id is null then
    raise exception 'Signez dans le cadre prévu' using errcode = '22023';
  end if;
  perform public.assert_confirmed_file(p_signature_file_id, 'signature');
  perform public.assert_document_seen(public.document_fingerprint(public.public_find_document(p_token)), p_fingerprint);
  if v_request.parking_contract_id is not null then
    perform public.apply_parking_signature(v_request, p_signer_name, p_signature_file_id);
  elsif v_request.rental_id is null then
    perform public.apply_repair_order_signature(v_request, p_signer_name, p_signature_file_id);
  else
    perform public.apply_rental_signature(v_request, p_signer_name, p_signature_file_id);
  end if;
  return jsonb_build_object('status', 'signed');
end;
$$;

-- « live » (état du jour) ne compte pas dans l'empreinte ; inchangée pour les autres documents.
create or replace function public.document_fingerprint(p_document jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to((p_document - array[
    'company', 'status', 'expires_at', 'signed_at', 'signer_name', 'accepted_at', 'accepted_by_name',
    'rental_status', 'returned_at', 'mileage', 'fingerprint', 'live'])::text, 'UTF8')), 'hex');
$$;

create or replace function public.public_get_document(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document jsonb := public.public_find_document(p_token);
begin
  if v_document is null and p_token is not null
     -- Garde-fou : un robot qui essaie des liens au hasard ne remplit pas la table.
     and (select count(*) from public.public_link_misses where created_at > now() - interval '1 hour') < 200 then
    insert into public.public_link_misses (token_prefix, token_length, user_agent)
    values (left(p_token, 12), length(p_token),
            left(current_setting('request.headers', true)::jsonb ->> 'user-agent', 300));
  end if;
  -- Documents à signer : empreinte renvoyée avec la signature
  if v_document ->> 'type' in ('quote', 'signature', 'rental_signature', 'parking_signature') then
    v_document := v_document || jsonb_build_object('fingerprint', public.document_fingerprint(v_document));
  end if;
  return v_document;
end;
$$;

-- Particulier : renoncer au contrat (14 jours) ou le résilier en ligne, depuis le lien de son contrat.
create function public.public_end_parking_contract(p_token text, p_kind text, p_name text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.paris_date(now());
  v_contract public.parking_contracts;
  v_live jsonb;
  v_end date;
  v_client text;
begin
  if p_token is null or length(p_token) < 32 then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  select c.* into v_contract from public.parking_contracts c
  where c.public_token = p_token
     or c.id = (select parking_contract_id from public.signature_requests where public_token = p_token and status = 'signed')
  for update;
  if not found then
    raise exception 'Contrat introuvable' using errcode = 'P0002';
  end if;
  if coalesce(btrim(p_name), '') = '' or coalesce(p_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(p_name) > 120 or length(p_email) > 254 then
    raise exception 'Indiquez votre nom et votre e-mail' using errcode = '22023';
  end if;
  v_live := public.parking_document_json(v_contract) -> 'live';
  if p_kind = 'withdraw' then
    if v_live ->> 'withdraw_until' is null then
      raise exception 'Le délai de rétractation est terminé' using errcode = 'P0001';
    end if;
    v_end := case when v_contract.start_date > v_today then v_contract.start_date - 1 else v_today end;
  elsif p_kind = 'terminate' then
    if not (v_live ->> 'can_terminate')::boolean then
      raise exception 'Ce contrat ne peut pas être résilié en ligne : contactez l''atelier' using errcode = 'P0001';
    end if;
    -- Premier mois ferme ; ensuite à tout moment
    v_end := greatest(v_today, public.parking_period_start(v_contract.start_date, 1) - 1);
  else
    raise exception 'Demande inconnue' using errcode = '22023';
  end if;

  update public.parking_contracts
     set end_on = v_end,
         withdrawn_at = case when p_kind = 'withdraw' then now() end,
         end_reason = case when p_kind = 'withdraw' then 'Rétractation' else 'Résiliation' end
                      || ' en ligne par ' || btrim(p_name) || ' (' || btrim(p_email) || ')'
   where id = v_contract.id returning * into v_contract;
  perform public.adjust_parking_draft(v_contract);
  update public.signature_requests set status = 'cancelled'
   where parking_contract_id = v_contract.id and status = 'pending';

  select name into v_client from public.clients where id = v_contract.client_id;
  insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
  select role, 'parking_ended_online',
         case when p_kind = 'withdraw' then 'Rétractation parking : ' else 'Résiliation parking : ' end || v_client,
         v_contract.number || ' · fin le ' || to_char(v_end, 'DD/MM/YYYY') || ' · envoie l''accusé de réception à '
           || btrim(p_email) || ' et rembourse les jours déjà payés et non utilisés',
         '/location/parking/' || v_contract.id, 'parking_ended:' || v_contract.id || ':' || p_kind || ':' || role
  from unnest(array['direction', 'reception']::public.app_role[]) as role
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('kind', p_kind, 'number', v_contract.number, 'end_on', v_end, 'received_at', now());
end;
$$;

-- Document ouvert avec un lien : contrat de parking à signer ou à consulter
CREATE OR REPLACE FUNCTION public.public_find_document(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_company jsonb;
  v_quote public.quotes;
  v_invoice public.invoices;
  v_client public.clients;
  v_request public.signature_requests;
  v_ro public.repair_orders;
  v_rental public.rentals;
  v_parking public.parking_contracts;
begin
  if p_token is null or length(p_token) < 32 then
    return null;
  end if;

  select jsonb_build_object(
           'legal_name', legal_name, 'address_line', address_line, 'postal_code', postal_code, 'city', city,
           'email', email, 'phone', phone, 'siret', siret, 'vat_number', vat_number)
    into v_company
  from public.company_settings;

  -- Devis
  select * into v_quote from public.quotes where public_token = p_token;
  if found then
    return jsonb_build_object(
      'type', 'quote',
      'company', v_company,
      'number', v_quote.number,
      'issued_at', v_quote.issued_at,
      'valid_until', v_quote.valid_until,
      'status', v_quote.status,
      'accepted_by_name', v_quote.accepted_by_name,
      'accepted_at', v_quote.accepted_at,
      'client_name', (select name from public.clients where id = v_quote.client_id),
      'vehicle_plate', (select plate from public.vehicles where id = v_quote.vehicle_id),
      'roadside', public.quote_roadside_summary(v_quote.id),
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'section', section, 'line_type', line_type, 'description', description,
                 'unit_price', unit_price, 'quantity', quantity, 'discount_percent', discount_percent,
                 'vat_rate', vat_rate, 'net_ht', net_ht) order by section, position)
        from public.quote_lines
        where quote_id = v_quote.id and (line_type = 'text' or net_ht > 0)), '[]'::jsonb),
      'totals', (select jsonb_build_object('total_ht', total_ht, 'total_vat', total_vat, 'total_ttc', total_ttc)
                 from public.v_quote_totals where quote_id = v_quote.id),
      'legal_mentions', (select to_jsonb(quote_legal_mentions) from public.company_settings)
    );
  end if;

  -- Facture
  select * into v_invoice from public.invoices where public_token = p_token and status = 'issued';
  if found then
    return jsonb_build_object(
      'type', 'invoice',
      'company', v_company,
      'number', v_invoice.number,
      'issued_at', v_invoice.issued_at,
      'service_date', v_invoice.service_date,
      'due_date', v_invoice.due_date,
      'client_name', v_invoice.client_name,
      'client_address', v_invoice.client_address,
      'client_vat_number', v_invoice.client_vat_number,
      'vat_exempt_mention', v_invoice.vat_exempt_mention,
      'vehicle_label', v_invoice.vehicle_label,
      'mileage', v_invoice.mileage,
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'line_type', line_type, 'description', description, 'unit_price', unit_price,
                 'quantity', quantity, 'discount_percent', discount_percent, 'vat_rate', vat_rate,
                 'net_ht', net_ht) order by position)
        from public.invoice_lines where invoice_id = v_invoice.id), '[]'::jsonb),
      -- TVA sur la marge : ni la TVA ni la marge ne sont communiquées à l'acheteur (article 297 E du CGI)
      'vat_scheme', v_invoice.vat_scheme,
      'totals', case when v_invoice.vat_scheme = 'margin'
                  then jsonb_build_object('total_ht', v_invoice.total_ttc, 'total_vat', 0, 'total_ttc', v_invoice.total_ttc)
                  else jsonb_build_object('total_ht', v_invoice.total_ht, 'total_vat', v_invoice.total_vat, 'total_ttc', v_invoice.total_ttc)
                end,
      'balance_due', (select balance_due from public.v_invoice_balances where invoice_id = v_invoice.id),
      'legal_mentions', (select to_jsonb(invoice_legal_mentions) from public.company_settings),
      'terms', (select invoice_terms from public.company_settings),
      -- RIB de l'atelier : règlement par virement
      'iban', (select iban from public.company_settings),
      'bic', (select bic from public.company_settings)
    );
  end if;

  -- Espace client (données calculées en direct)
  select * into v_client from public.clients where portal_token = p_token;
  if found then
    -- Chaque facture affichée dans l'espace client reçoit son lien de consultation.
    update public.invoices
       set public_token = public.generate_public_token()
     where client_id = v_client.id and status = 'issued' and public_token is null;

    return jsonb_build_object(
      'type', 'portal',
      'company', v_company,
      'client_name', v_client.name,
      'generated_at', now(),
      'vehicles', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'plate', v.plate,
                 'in_workshop', cur.status is not null,
                 'status_label', coalesce(public.repair_order_status_label(cur.status), 'Pas à l''atelier'),
                 'since', cur.created_at,
                 'ct_due_date', v.ct_due_date,
                 'tailgate_due_date', v.tailgate_due_date) order by v.plate)
        from public.vehicles v
        left join lateral (
          select r.status, r.created_at from public.repair_orders r
          where r.vehicle_id = v.id and r.client_id = v_client.id and r.status not in ('invoiced')
          order by r.created_at desc limit 1) cur on true
        where v.client_id = v_client.id
           or exists (select 1 from public.repair_orders r where r.vehicle_id = v.id and r.client_id = v_client.id
                        and r.status not in ('invoiced'))), '[]'::jsonb),
      'quotes', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'number', q.number, 'vehicle_plate', v.plate, 'token', q.public_token) order by q.sent_at desc)
        from public.quotes q left join public.vehicles v on v.id = q.vehicle_id
        where q.client_id = v_client.id and q.status = 'sent' and q.public_token is not null), '[]'::jsonb),
      'invoices', coalesce((
        select jsonb_agg(x.doc order by x.issued_at desc)
        from (
          select i.issued_at,
                 jsonb_build_object(
                   'number', i.number, 'issued_at', i.issued_at, 'vehicle_label', i.vehicle_label,
                   'total_ttc', i.total_ttc, 'balance_due', b.balance_due, 'payment_status', b.payment_status,
                   'token', i.public_token) as doc
          from public.invoices i
          join public.v_invoice_balances b on b.invoice_id = i.id
          where i.client_id = v_client.id and i.status = 'issued'
          order by (b.balance_due > 0) desc, i.issued_at desc
          limit greatest(40, (select count(*) from public.v_invoice_balances u
                              join public.invoices ui on ui.id = u.invoice_id
                              where ui.client_id = v_client.id and ui.status = 'issued' and u.balance_due > 0))) x), '[]'::jsonb)
    );
  end if;

  -- Demande de signature d'un OR (lien envoyé au client absent)
  select * into v_request from public.signature_requests where public_token = p_token and channel = 'email';
  if found and v_request.parking_contract_id is not null then
    select * into v_parking from public.parking_contracts where id = v_request.parking_contract_id;
    return jsonb_build_object(
      'type', 'parking_signature',
      'company', v_company,
      'status', case when v_request.status = 'pending' and v_request.expires_at <= now() then 'expired'
                     else v_request.status::text end,
      'expires_at', v_request.expires_at
    ) || public.parking_document_json(v_parking);
  end if;
  if v_request.rental_id is not null then
    select * into v_rental from public.rentals where id = v_request.rental_id;
    return jsonb_build_object(
      'type', 'rental_signature',
      'company', v_company,
      'status', case when v_request.status = 'pending' and v_request.expires_at <= now() then 'expired'
                     else v_request.status::text end,
      'expires_at', v_request.expires_at
    ) || public.rental_public_json(v_rental);
  end if;
  if v_request.repair_order_id is not null then
    select * into v_ro from public.repair_orders where id = v_request.repair_order_id;
    return jsonb_build_object(
      'type', 'signature',
      'company', v_company,
      'number', v_ro.number,
      'status', case when v_request.status = 'pending' and v_request.expires_at <= now() then 'expired'
                     else v_request.status::text end,
      'expires_at', v_request.expires_at,
      'signed_at', v_request.signed_at,
      'signer_name', v_request.signer_name,
      'client_name', (select name from public.clients where id = v_ro.client_id),
      'vehicle_plate', (select plate from public.vehicles where id = v_ro.vehicle_id),
      'requested_work', v_ro.requested_work,
      'roadside', public.roadside_summary(v_ro.id),
      'packages', public.repair_order_packages_summary(v_ro.id),
      'planned_date', v_ro.planned_date,
      'mileage', v_ro.mileage
    );
  end if;

  -- Contrat de location envoyé au client (consultation, impression)
  select * into v_rental from public.rentals where public_token = p_token and status <> 'cancelled';
  if found then
    return jsonb_build_object('type', 'rental', 'company', v_company) || public.rental_public_json(v_rental);
  end if;

  -- Contrat de location de parking envoyé au client
  select * into v_parking from public.parking_contracts where public_token = p_token;
  if found then
    return jsonb_build_object('type', 'parking', 'company', v_company) || public.parking_document_json(v_parking);
  end if;

  return null;
end;
$function$;


-- ---------------------------------------------------------------------------
-- Liste du bureau
-- ---------------------------------------------------------------------------

create view public.v_parking_contracts_overview with (security_invoker = true) as
select c.id, c.number, c.client_id, c.start_date, c.duration_months, c.site_address, c.vehicles, c.deposit,
       c.revision, c.effective_on, c.billed_periods, c.end_on, c.end_reason, c.withdrawn_at, c.created_at,
       cl.name as client_name, cl.kind as client_kind, cl.email as client_email, cl.phone as client_phone,
       cl.billing_address as client_address, cl.siret as client_siret,
       e.end_date,
       case when e.end_date < c.start_date or e.end_date < t.today then 'ended'
            when c.start_date > t.today then 'upcoming' else 'active' end as status,
       l.lines, l.places, l.monthly_ht,
       case when n.next_on > coalesce(e.end_date, 'infinity'::date) then null else n.next_on end as next_invoice_on,
       case when c.duration_months is null
            then greatest(public.parking_period_index(c.start_date, least(t.today, coalesce(e.end_date, t.today))), 0)
            else 0 end as renewals,
       (select count(*) from public.invoices i where i.parking_contract_id = c.id and i.status = 'draft')::integer as drafts,
       s.signed_at, s.signer_name, s.signature_file_id
from public.parking_contracts c
join public.clients cl on cl.id = c.client_id
cross join lateral (select public.paris_date(now()) as today) t
cross join lateral (select public.parking_contract_end(c) as end_date) e
cross join lateral (select public.parking_period_start(c.start_date, c.billed_periods) as next_on) n
cross join lateral (
  select jsonb_agg(jsonb_build_object('label', x.label, 'quantity', x.quantity, 'unit_price', x.unit_price)
                   order by x.position, x.id) as lines,
         sum(x.quantity)::integer as places, sum(x.quantity * x.unit_price) as monthly_ht
  from public.parking_contract_lines x where x.contract_id = c.id) l
left join public.parking_contract_signatures s on s.contract_id = c.id and s.revision = c.revision;
revoke all on public.v_parking_contracts_overview from anon, authenticated;
grant select on public.v_parking_contracts_overview to authenticated;

-- Accueil et menu : factures de parking à valider
CREATE OR REPLACE FUNCTION public.office_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_today date := public.paris_date(now());
begin
  if not public.is_office() then
    raise exception 'Accès refusé : réservé au bureau' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'repair_orders', (
      select coalesce(jsonb_object_agg(status, total), '{}'::jsonb)
      from (
        -- OR créé sans technicien : compté à part (« unassigned »), pas avec les OR assignés ;
        -- devis à faire déjà envoyé au client : « quote_sent »
        select case when r.status = 'assigned' and r.technician_id is null then 'unassigned'
                    when r.status = 'quote_pending'
                         and exists (select 1 from public.quotes q
                                     where q.repair_order_id = r.id and q.status = 'sent') then 'quote_sent'
                    else r.status::text end as status,
               count(*) as total
        from public.repair_orders r where r.status <> 'invoiced' group by 1
      ) s),
    'parts_to_order', (
      select count(*) from public.ro_lines l join public.repair_orders r on r.id = l.repair_order_id
      where l.line_type = 'part' and l.order_status = 'to_order' and r.status <> 'invoiced'),
    'quotes_awaiting_response', (select count(*) from public.quotes where status = 'sent'),
    'quotes_to_convert', (
      select count(*) from public.v_quotes_overview where status = 'accepted' and not order_created),
    'overdue_invoices', (
      select jsonb_build_object('count', count(*), 'balance_due', coalesce(sum(balance_due), 0))
      from public.v_invoice_balances where payment_status = 'overdue'),
    'appointments_today', (
      select count(*) from public.appointments where status = 'planned' and scheduled_date = v_today),
    'reminders_to_send', (
      select count(*) from public.appointments
      where status = 'planned' and scheduled_date = v_today + 1 and reminder_sent_at is null),
    'leave_requests', (
      select count(*) from public.leave_requests where status = 'requested' and not is_deleted),
    'parking_drafts', (
      select count(*) from public.invoices where status = 'draft' and parking_contract_id is not null),
    'workload', (
      select coalesce(jsonb_agg(w order by w.sort_order, w.name), '[]'::jsonb)
      from (
        select t.id as technician_id, t.display_name as name, t.color, t.sort_order,
               count(o.id) as orders, coalesce(sum(o.declared_hours), 0) as hours
        from public.technicians t
        left join public.v_repair_orders_overview o on o.technician_id = t.id and o.status <> 'invoiced'
        where t.is_active and not t.exclude_from_planning
        group by t.id
      ) w)
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------

revoke all on function
  public.parking_period_start(date, integer),
  public.parking_contract_end(public.parking_contracts),
  public.parking_period_index(date, date),
  public.fill_parking_invoice(uuid, public.parking_contracts, date),
  public.adjust_parking_draft(public.parking_contracts),
  public.bill_parking_contracts(uuid, date),
  public.set_parking_lines(uuid, jsonb),
  public.create_parking_contract(uuid, date, integer, text, text, numeric, jsonb, jsonb),
  public.update_parking_contract(uuid, text, jsonb, jsonb),
  public.stop_parking_contract(uuid, date, text),
  public.parking_live_document(public.parking_contracts),
  public.parking_withdrawal_deadline(uuid),
  public.parking_document_json(public.parking_contracts),
  public.parking_contract_document(uuid),
  public.request_parking_signature(uuid),
  public.parking_signature_request(uuid),
  public.share_parking_contract(uuid),
  public.apply_parking_signature(public.signature_requests, text, uuid),
  public.public_end_parking_contract(text, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.parking_period_start(date, integer),
  public.parking_contract_end(public.parking_contracts),
  public.parking_period_index(date, date),
  public.create_parking_contract(uuid, date, integer, text, text, numeric, jsonb, jsonb),
  public.update_parking_contract(uuid, text, jsonb, jsonb),
  public.stop_parking_contract(uuid, date, text),
  public.parking_contract_document(uuid),
  public.request_parking_signature(uuid),
  public.parking_signature_request(uuid),
  public.share_parking_contract(uuid)
to authenticated;
grant execute on function public.public_end_parking_contract(text, text, text, text) to anon, authenticated;
