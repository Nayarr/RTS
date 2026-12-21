-- =============================================================================
-- Signature du document vu
--   1. Le client signe exactement le document affiché : son empreinte accompagne la signature
--   2. Devis, OR et contrats : le lien est vérifié avant de garder l'image de la signature
--   3. OR facturé : plus rien à signer, demandes en attente annulées
--   4. Travaux demandés modifiés après la signature : l'OR est à signer de nouveau
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Empreinte du document affiché
-- ---------------------------------------------------------------------------
-- Sans l'état de la demande ni les coordonnées de l'atelier : seul ce que le client accepte compte.
create function public.document_fingerprint(p_document jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to((p_document - array[
    'company', 'status', 'expires_at', 'signed_at', 'signer_name', 'accepted_at', 'accepted_by_name',
    'rental_status', 'returned_at', 'mileage', 'fingerprint'])::text, 'UTF8')), 'hex');
$$;

create function public.assert_document_seen(p_current text, p_seen text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_seen is distinct from p_current then
    raise exception 'Le document a changé, rechargez la page pour le relire avant de signer' using errcode = 'P0001';
  end if;
end;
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
  if v_document ->> 'type' in ('quote', 'signature', 'rental_signature') then
    v_document := v_document || jsonb_build_object('fingerprint', public.document_fingerprint(v_document));
  end if;
  return v_document;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Liens reçus par le client
-- ---------------------------------------------------------------------------
-- Devis encore ouvert à la réponse, verrouillé
create function public.open_quote_link(p_token text)
returns public.quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
begin
  select * into v_quote from public.quotes where public_token = p_token for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;
  if v_quote.status in ('accepted', 'refused') then
    raise exception 'Ce devis a déjà reçu une réponse' using errcode = 'P0001';
  end if;
  if v_quote.status <> 'sent' then
    raise exception 'Ce devis n''est pas ouvert à la signature' using errcode = 'P0001';
  end if;
  -- Devis expiré : le client ne peut plus le signer en ligne (anciens prix).
  if v_quote.valid_until is not null and v_quote.valid_until < public.paris_date(now()) then
    raise exception 'Ce devis a expiré le % : contactez l''atelier pour une nouvelle proposition',
      to_char(v_quote.valid_until, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  return v_quote;
end;
$$;

-- Demande de signature d'un OR ou d'un contrat encore valable, verrouillée avec son document
create function public.open_signature_link(p_token text)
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
  select * into v_request from public.signature_requests where id = v_request.id for update;

  if v_request.status = 'signed' then
    raise exception '%', case when v_request.rental_id is null then 'Cet ordre de réparation est déjà signé'
                              else 'Ce contrat est déjà signé' end using errcode = 'P0001';
  end if;
  if v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'Lien de signature expiré : contactez l''atelier' using errcode = 'P0001';
  end if;
  return v_request;
end;
$$;

-- Appelée par les Edge Functions avant de ranger l'image de la signature
create function public.check_signature_link(p_token text, p_fingerprint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.quotes where public_token = p_token) then
    perform public.open_quote_link(p_token);
  else
    perform public.open_signature_link(p_token);
  end if;
  perform public.assert_document_seen(public.document_fingerprint(public.public_find_document(p_token)), p_fingerprint);
end;
$$;

drop function public.public_respond_quote(text, boolean, text, uuid);
create function public.public_respond_quote(
  p_token text,
  p_accept boolean,
  p_signer_name text,
  p_signature_file_id uuid default null,
  p_fingerprint text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_title text;
  v_body text;
begin
  v_quote := public.open_quote_link(p_token);

  if p_accept then
    if coalesce(btrim(p_signer_name), '') = '' or p_signature_file_id is null then
      raise exception 'Nom et signature obligatoires pour accepter le devis' using errcode = '22023';
    end if;
    perform public.assert_document_seen(public.document_fingerprint(public.public_find_document(p_token)), p_fingerprint);
    update public.quotes
       set status = 'accepted', accepted_at = now(), accepted_by_name = btrim(p_signer_name),
           signature_file_id = p_signature_file_id
     where id = v_quote.id;
  else
    update public.quotes
       set status = 'refused', refused_at = now(), accepted_by_name = nullif(btrim(p_signer_name), '')
     where id = v_quote.id;
  end if;

  if v_quote.repair_order_id is not null then
    insert into public.ro_events (repair_order_id, label)
    values (v_quote.repair_order_id,
            'Devis ' || v_quote.number || ' ' || case when p_accept then 'accepté' else 'refusé' end
            || ' en ligne par le client' || coalesce(' (' || nullif(btrim(p_signer_name), '') || ')', ''));
  end if;

  v_title := 'Devis ' || v_quote.number || ' ' || case when p_accept then 'accepté' else 'refusé' end || ' en ligne';
  select coalesce(c.name, '') || coalesce(' · ' || v.plate, '') into v_body
  from public.quotes q left join public.clients c on c.id = q.client_id left join public.vehicles v on v.id = q.vehicle_id
  where q.id = v_quote.id;

  insert into public.notifications (recipient_role, type, title, body, repair_order_id, link, dedupe_key)
  values
    ('direction', 'quote_response', v_title, v_body, v_quote.repair_order_id, '/devis/' || v_quote.id, 'quote-response-' || v_quote.id || '-direction'),
    ('reception', 'quote_response', v_title, v_body, v_quote.repair_order_id, '/devis/' || v_quote.id, 'quote-response-' || v_quote.id || '-reception')
  on conflict (dedupe_key) do nothing;

  return jsonb_build_object('status', case when p_accept then 'accepted' else 'refused' end);
end;
$$;

drop function public.public_sign_repair_order(text, text, uuid);
drop function public.public_sign_link(text, text, uuid);
create function public.public_sign_link(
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
  if v_request.rental_id is null then
    perform public.apply_repair_order_signature(v_request, p_signer_name, p_signature_file_id);
  else
    perform public.apply_rental_signature(v_request, p_signer_name, p_signature_file_id);
  end if;
  return jsonb_build_object('status', 'signed');
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Borne de signature
-- ---------------------------------------------------------------------------
-- Document affiché sur la borne (OR ou devis)
create function public.kiosk_document_json(p_request public.signature_requests)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ro public.repair_orders;
  v_quote public.v_quotes_overview;
begin
  -- Devis à signer : numéro, véhicule, client, travaux prévus et total TTC
  if p_request.quote_id is not null then
    select * into v_quote from public.v_quotes_overview where id = p_request.quote_id;
    return jsonb_build_object(
      'kind', 'quote',
      'number', v_quote.number,
      'vehicle_plate', v_quote.plate,
      'client_name', v_quote.client_name,
      'total_ttc', v_quote.total_ttc,
      'roadside', public.quote_roadside_summary(p_request.quote_id),
      'requested_work', (select string_agg(split_part(description, E'\n', 1), E'\n' order by section desc, position)
                         from public.quote_lines
                         where quote_id = p_request.quote_id and line_type not in ('text', 'consumable')));
  end if;
  select * into v_ro from public.repair_orders where id = p_request.repair_order_id;
  return jsonb_build_object(
    'kind', 'repair_order',
    'number', v_ro.number,
    'vehicle_plate', (select plate from public.vehicles where id = v_ro.vehicle_id),
    'client_name', (select name from public.clients where id = v_ro.client_id),
    'requested_work', v_ro.requested_work,
    'roadside', public.roadside_summary(v_ro.id),
    'packages', public.repair_order_packages_summary(v_ro.id));
end;
$$;

create or replace function public.kiosk_signature_json(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_request public.signature_requests;
  v_document jsonb;
begin
  if not public.is_signature_kiosk() then
    raise exception 'Accès réservé à la borne de signature' using errcode = '42501';
  end if;
  select * into v_request from public.signature_requests
  where id = p_request_id and channel = 'kiosk' and status = 'pending' and expires_at > now();
  if not found then
    return null;
  end if;
  v_document := public.kiosk_document_json(v_request);
  return public.signature_request_json(v_request) || v_document
    || jsonb_build_object('fingerprint', public.document_fingerprint(v_document));
end;
$$;

create or replace function public.kiosk_pending_signature()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.kiosk_pending_signatures() -> 0;
end;
$$;

drop function public.kiosk_sign_repair_order(uuid, text, uuid);
create function public.kiosk_sign_repair_order(
  p_request_id uuid,
  p_signer_name text,
  p_signature_file_id uuid,
  p_fingerprint text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.signature_requests;
begin
  if not public.is_signature_kiosk() then
    raise exception 'Accès réservé à la borne de signature' using errcode = '42501';
  end if;
  select * into v_request from public.signature_requests where id = p_request_id and channel = 'kiosk';
  perform 1 from public.repair_orders where id = v_request.repair_order_id for update;
  perform 1 from public.quotes where id = v_request.quote_id for update;
  select * into v_request from public.signature_requests where id = v_request.id for update;
  if not found or v_request.status <> 'pending' or v_request.expires_at + interval '15 seconds' < now() then
    raise exception 'Demande de signature expirée : demandez à l''accueil de la relancer' using errcode = 'P0001';
  end if;
  if coalesce(btrim(p_signer_name), '') = '' then
    raise exception 'Indiquez votre nom' using errcode = '22023';
  end if;
  if p_signature_file_id is null then
    raise exception 'Signez dans le cadre prévu' using errcode = '22023';
  end if;
  if p_fingerprint is distinct from public.document_fingerprint(public.kiosk_document_json(v_request)) then
    raise exception 'Le document a changé : revenez à la liste et ouvrez-le de nouveau' using errcode = 'P0001';
  end if;
  perform public.assert_confirmed_file(p_signature_file_id, 'signature');
  if v_request.quote_id is not null then
    perform public.apply_quote_kiosk_signature(v_request, p_signer_name, p_signature_file_id);
  else
    perform public.apply_repair_order_signature(v_request, p_signer_name, p_signature_file_id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. OR facturé, travaux modifiés
-- ---------------------------------------------------------------------------
create or replace function public.apply_repair_order_signature(p_request public.signature_requests, p_signer_name text, p_signature_file_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ro public.repair_orders;
  v_plate text;
begin
  select * into v_ro from public.repair_orders where id = p_request.repair_order_id for update;
  if v_ro.customer_signature_file_id is not null then
    raise exception 'Le client a déjà signé cet OR' using errcode = 'P0001';
  end if;
  if v_ro.status = 'invoiced' then
    raise exception 'OR facturé : il n''y a plus rien à signer' using errcode = 'P0001';
  end if;

  perform set_config('rts.system', 'on', true);
  update public.repair_orders set customer_signature_file_id = p_signature_file_id where id = v_ro.id;
  perform set_config('rts.system', '', true);

  update public.signature_requests
     set status = 'signed', signed_at = now(), signer_name = nullif(btrim(p_signer_name), ''),
         signature_file_id = p_signature_file_id
   where id = p_request.id;
  update public.signature_requests set status = 'cancelled'
   where repair_order_id = v_ro.id and status = 'pending' and id <> p_request.id;

  insert into public.ro_events (repair_order_id, label)
  values (v_ro.id,
          case when p_request.channel = 'kiosk' then 'Signé par le client sur la borne'
               else 'Signé en ligne par le client (lien e-mail)' end
            || coalesce(' : ' || nullif(btrim(p_signer_name), ''), ''));

  select plate into v_plate from public.vehicles where id = v_ro.vehicle_id;
  insert into public.notifications (recipient_role, type, title, body, repair_order_id, link, dedupe_key)
  select role, 'signature_received', 'Signature reçue : ' || coalesce(v_plate, v_ro.number),
         'OR ' || v_ro.number || case when p_request.channel = 'kiosk' then ' · signé sur la borne'
                                      else ' · signé en ligne' end,
         v_ro.id, '/or/' || v_ro.id, 'signature-' || p_request.id || '-' || role
  from (values ('direction'::public.app_role), ('reception'::public.app_role)) roles(role)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Facture émise : le lien et la demande sur la borne n'ont plus lieu d'être
create function public.repair_orders_cancel_signature_requests()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.signature_requests set status = 'cancelled' where repair_order_id = new.id and status = 'pending';
  return null;
end;
$$;

create trigger repair_orders_cancel_signature_requests
  after update of status on public.repair_orders
  for each row when (new.status = 'invoiced' and old.status is distinct from 'invoiced')
  execute function public.repair_orders_cancel_signature_requests();

update public.signature_requests s set status = 'cancelled'
  from public.repair_orders r
 where r.id = s.repair_order_id and r.status = 'invoiced' and s.status = 'pending';

-- Travaux demandés modifiés : l'accord du client ne porte plus sur eux (comme un contrat de location).
-- L'ancienne signature reste dans les demandes de signature, avec son image.
create function public.repair_orders_signature_reset()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_migration_context() then
    return new;
  end if;
  update public.signature_requests set status = 'cancelled'
   where repair_order_id = new.id and status = 'signed' and signature_file_id = old.customer_signature_file_id;
  if not found then
    insert into public.signature_requests
      (repair_order_id, channel, status, expires_at, signed_at, signature_file_id, created_by, created_at)
    values (new.id, 'kiosk', 'cancelled', old.created_at, old.created_at, old.customer_signature_file_id,
            old.created_by, old.created_at);
  end if;
  insert into public.ro_events (repair_order_id, label, actor_id)
  values (new.id, 'Travaux modifiés après la signature : à faire signer de nouveau', auth.uid());
  new.customer_signature_file_id := null;
  return new;
end;
$$;

create trigger repair_orders_signature_reset
  before update of requested_work on public.repair_orders
  for each row when (old.customer_signature_file_id is not null
                     and new.customer_signature_file_id is not distinct from old.customer_signature_file_id
                     and btrim(regexp_replace(new.requested_work, '\s+', ' ', 'g'))
                         is distinct from btrim(regexp_replace(old.requested_work, '\s+', ' ', 'g')))
  execute function public.repair_orders_signature_reset();

-- ---------------------------------------------------------------------------
-- Droits : la page publique passe par les Edge Functions (clé de service), la borne par son compte
-- ---------------------------------------------------------------------------
revoke all on function
  public.document_fingerprint(jsonb),
  public.assert_document_seen(text, text),
  public.open_quote_link(text),
  public.open_signature_link(text),
  public.check_signature_link(text, text),
  public.public_respond_quote(text, boolean, text, uuid, text),
  public.public_sign_link(text, text, uuid, text),
  public.kiosk_document_json(public.signature_requests),
  public.kiosk_sign_repair_order(uuid, text, uuid, text),
  public.repair_orders_cancel_signature_requests(),
  public.repair_orders_signature_reset()
  from public, anon, authenticated;
grant execute on function
  public.check_signature_link(text, text),
  public.public_respond_quote(text, boolean, text, uuid, text),
  public.public_sign_link(text, text, uuid, text)
  to service_role;
grant execute on function public.kiosk_sign_repair_order(uuid, text, uuid, text) to authenticated;
