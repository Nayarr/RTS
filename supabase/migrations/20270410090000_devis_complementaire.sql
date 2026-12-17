-- =============================================================================
-- Devis complémentaire : travaux en plus découverts sur un OR déjà commencé
--
-- 1. Le technicien note le travail en plus dans « à prévoir », le prend en photo et demande l'accord
--    du client : l'OR passe en pause (chrono arrêté, plus aucune saisie du technicien).
-- 2. Le bureau prépare un devis complémentaire rattaché au devis d'origine (DV00049-1, -2…),
--    avec seulement les travaux en plus.
-- 3. Réponse du client, ligne par ligne (téléphone, e-mail, papier, en ligne, borne), tracée :
--    qui, quand, par quel moyen.
-- 4. Lignes acceptées : ajoutées au même OR (travaux effectués facturés au prix du devis, pièces
--    à commander). Lignes refusées : mentionnées sur la facture et dans l'historique du véhicule.
--    Dans les deux cas l'OR sort de pause et le technicien est prévenu.
-- =============================================================================

-- ---------------------------------------------------------------- Colonnes
alter table public.repair_orders
  add column awaiting_approval_since timestamptz;
comment on column public.repair_orders.awaiting_approval_since is
  'OR en pause depuis cette date : accord du client demandé pour un travail en plus (devis complémentaire).';

alter table public.ro_lines
  add column approval_requested_at timestamptz,
  add column approval_photo_file_id uuid references public.files (id) on delete set null;
comment on column public.ro_lines.approval_requested_at is
  'Travail en plus signalé par le technicien : accord du client demandé (ligne « à prévoir »).';

alter table public.quotes
  add column parent_quote_id uuid references public.quotes (id) on delete restrict,
  add column complement_repair_order_id uuid references public.repair_orders (id) on delete cascade,
  add column response_channel text
    check (response_channel in ('phone', 'email', 'paper', 'online', 'kiosk')),
  add column responded_by_name text,
  add column responded_at timestamptz,
  add constraint quotes_complement_pair
    check ((parent_quote_id is null) = (complement_repair_order_id is null));
comment on column public.quotes.parent_quote_id is
  'Devis complémentaire : devis d''origine (accepté) qu''il complète.';
comment on column public.quotes.complement_repair_order_id is
  'Devis complémentaire : OR en cours auquel ses travaux acceptés s''ajoutent.';
create index quotes_complement_ro_idx on public.quotes (complement_repair_order_id)
  where complement_repair_order_id is not null;

alter table public.quote_lines
  add column client_decision text check (client_decision in ('accepted', 'refused'));
comment on column public.quote_lines.client_decision is
  'Réponse du client pour cette ligne (devis complémentaire) ; vide : la réponse du devis s''applique.';

-- ---------------------------------------------------------------- OR en pause : plus de saisie du technicien
create or replace function public.can_tech_edit_repair_order(p_repair_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.repair_orders r
    where r.id = p_repair_order_id
      and r.technician_id = public.current_technician_id()
      and r.status in ('assigned', 'in_progress')
      and r.awaiting_approval_since is null);
$$;

create or replace function public.lock_repair_order_for_work(p_repair_order_id uuid)
returns public.repair_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ro public.repair_orders;
  v_tech uuid := public.current_technician_id();
begin
  select * into v_ro from public.repair_orders where id = p_repair_order_id for update;
  if not found then
    raise exception 'OR introuvable' using errcode = 'P0002';
  end if;
  if public.is_office() then
    return v_ro;
  end if;
  if v_tech is null or v_ro.technician_id is distinct from v_tech then
    raise exception 'Cet OR ne t''est pas assigné' using errcode = '42501';
  end if;
  if v_ro.status not in ('assigned', 'in_progress') then
    raise exception 'Cet OR est terminé, modification impossible.' using errcode = '42501';
  end if;
  if v_ro.awaiting_approval_since is not null then
    raise exception 'OR en pause : en attente de l''accord du client pour le travail en plus.' using errcode = '42501';
  end if;
  return v_ro;
end;
$$;

-- ---------------------------------------------------------------- Le technicien demande l'accord du client
create function public.request_client_approval(p_line_id uuid, p_photo_file_id uuid)
returns public.ro_lines
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.ro_lines;
  v_ro public.repair_orders;
  v_label text;
begin
  select * into v_line from public.ro_lines where id = p_line_id;
  if not found then
    raise exception 'Ligne introuvable' using errcode = 'P0002';
  end if;
  v_ro := public.lock_repair_order_for_work(v_line.repair_order_id);

  if v_line.kind <> 'planned' or v_line.line_type not in ('labor', 'text') then
    raise exception 'Seul un travail « à prévoir » demande l''accord du client' using errcode = 'P0001';
  end if;
  v_label := nullif(btrim(split_part(v_line.description, E'\n', 1)), '');
  if v_label is null then
    raise exception 'Décris le travail en plus avant de demander l''accord' using errcode = 'P0001';
  end if;
  if v_ro.origin_quote_id is null then
    raise exception 'Cet OR ne vient pas d''un devis : indique « Devis nécessaire » en fin d''OR' using errcode = 'P0001';
  end if;
  if p_photo_file_id is null or not exists (
       select 1 from public.ro_photos
       where repair_order_id = v_ro.id and file_id = p_photo_file_id) then
    raise exception 'Prends le défaut en photo avant de demander l''accord' using errcode = 'P0001';
  end if;

  perform set_config('rts.system', 'on', true);
  update public.ro_lines
     set approval_requested_at = now(), approval_photo_file_id = p_photo_file_id
   where id = p_line_id
  returning * into v_line;

  -- Pause : le chrono s'arrête, plus aucune saisie tant que le client n'a pas répondu
  update public.time_entries set ended_at = now()
   where repair_order_id = v_ro.id and ended_at is null;
  update public.repair_orders set awaiting_approval_since = now() where id = v_ro.id;
  perform set_config('rts.system', '', true);

  insert into public.ro_events (repair_order_id, label, actor_id)
  values (v_ro.id, 'Travail en plus signalé : ' || v_label || ' (1 photo) · OR en pause, accord du client demandé',
          auth.uid());

  insert into public.notifications (recipient_role, type, title, body, repair_order_id, link, dedupe_key)
  select role, 'client_approval_request',
         'Accord client à demander : ' || coalesce(v_ro.number, 'OR'),
         concat_ws(' · ', v_label,
                   (select plate from public.vehicles where id = v_ro.vehicle_id),
                   (select display_name from public.technicians where id = v_ro.technician_id)),
         v_ro.id, '/or/' || v_ro.id, 'client-approval-' || v_line.id || '-' || role
  from (values ('direction'::public.app_role), ('reception'::public.app_role)) roles(role)
  on conflict (dedupe_key) do nothing;

  return v_line;
end;
$$;

-- ---------------------------------------------------------------- Le bureau reprend l'OR sans ce travail
-- Travail remis en simple « à prévoir » (devis plus tard), sans mention de refus : le client n'a pas répondu.
create function public.resume_without_client_approval(p_repair_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ro public.repair_orders;
begin
  perform public.assert_billing();
  select * into v_ro from public.repair_orders where id = p_repair_order_id for update;
  if not found then
    raise exception 'OR introuvable' using errcode = 'P0002';
  end if;
  if v_ro.awaiting_approval_since is null then
    raise exception 'Cet OR n''est pas en pause' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.quotes
             where complement_repair_order_id = p_repair_order_id and status in ('sent')) then
    raise exception 'Un devis complémentaire est envoyé au client : enregistre sa réponse' using errcode = 'P0001';
  end if;

  perform set_config('rts.system', 'on', true);
  update public.ro_lines set approval_requested_at = null
   where repair_order_id = p_repair_order_id and approval_requested_at is not null;
  perform set_config('rts.system', '', true);
  update public.repair_orders set awaiting_approval_since = null where id = p_repair_order_id;

  insert into public.ro_events (repair_order_id, label, actor_id)
  values (p_repair_order_id, 'OR repris sans le travail en plus', auth.uid());
  perform public.notify_complement_technician(v_ro, 'OR repris sans le travail en plus : tu peux continuer.');
end;
$$;

-- Prévient le technicien de l'OR (fin de pause).
create function public.notify_complement_technician(p_ro public.repair_orders, p_body text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (recipient_profile_id, type, title, body, repair_order_id, link, dedupe_key)
  select t.profile_id, 'client_approval_answer', 'Réponse du client : ' || coalesce(p_ro.number, 'OR'), p_body,
         p_ro.id, '/atelier/or/' || p_ro.id, 'client-approval-answer-' || p_ro.id || '-' || extract(epoch from now())
  from public.technicians t
  where t.id = p_ro.technician_id and t.profile_id is not null
  on conflict (dedupe_key) do nothing;
$$;

-- ---------------------------------------------------------------- Devis complémentaire
create function public.create_complementary_quote(p_repair_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ro public.repair_orders;
  v_quote_id uuid;
  v_rate numeric;
  v_discount numeric;
  v_vat numeric;
begin
  perform public.assert_billing();
  select * into v_ro from public.repair_orders where id = p_repair_order_id;
  if not found then
    raise exception 'OR introuvable' using errcode = 'P0002';
  end if;
  if v_ro.origin_quote_id is null then
    raise exception 'Cet OR ne vient pas d''un devis' using errcode = 'P0001';
  end if;

  -- Devis complémentaire pas encore répondu : on le reprend
  select id into v_quote_id from public.quotes
  where complement_repair_order_id = p_repair_order_id and status not in ('accepted', 'refused')
  order by created_at desc limit 1;
  if v_quote_id is not null then
    return v_quote_id;
  end if;

  if not exists (select 1 from public.ro_lines
                 where repair_order_id = p_repair_order_id and approval_requested_at is not null) then
    raise exception 'Aucun travail en plus à faire accepter sur cet OR' using errcode = 'P0001';
  end if;

  insert into public.quotes (client_id, vehicle_id, vehicle_type, created_by, parent_quote_id, complement_repair_order_id)
  values (v_ro.client_id, v_ro.vehicle_id, v_ro.vehicle_type, auth.uid(), v_ro.origin_quote_id, v_ro.id)
  returning id into v_quote_id;

  v_rate := public.labor_rate_for(v_ro.client_id, v_ro.vehicle_type);
  select coalesce(discount_percent, 0) into v_discount from public.clients where id = v_ro.client_id;
  v_discount := coalesce(v_discount, 0);
  select default_vat_rate into v_vat from public.company_settings;

  -- Main d'œuvre au temps estimé par le technicien (le bureau ajuste et ajoute les pièces)
  insert into public.quote_lines (quote_id, section, position, line_type, description, unit_price, quantity,
                                  discount_percent, vat_rate, labor_category, estimated_hours, source_ro_line_id)
  select v_quote_id, 'planned', row_number() over (order by l.position, l.created_at), 'labor', l.description,
         v_rate, coalesce(nullif(l.estimated_hours, 0), 1), v_discount, v_vat,
         coalesce(l.labor_category, v_ro.vehicle_type::text::public.labor_category), l.estimated_hours, l.id
  from public.ro_lines l
  where l.repair_order_id = p_repair_order_id and l.approval_requested_at is not null;

  insert into public.ro_events (repair_order_id, label, actor_id)
  values (p_repair_order_id, 'Devis complémentaire préparé', auth.uid());
  return v_quote_id;
end;
$$;

-- Numéro : celui du devis d'origine suivi de -1, -2… (DV00049-1)
create or replace function public.assign_quote_number(p_quote_id uuid, p_mark_sent boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_validity integer;
  v_parent_number text;
begin
  perform public.assert_billing();
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;

  select quote_validity_days into v_validity from public.company_settings;

  if v_quote.number is null then
    if v_quote.parent_quote_id is not null then
      v_parent_number := public.assign_quote_number(v_quote.parent_quote_id, false);
      perform 1 from public.quotes where id = v_quote.parent_quote_id for update;
      update public.quotes
         set number = v_parent_number || '-' || (
               select count(*) + 1 from public.quotes s
               where s.parent_quote_id = v_quote.parent_quote_id and s.number is not null),
             issued_at = now(),
             valid_until = current_date + v_validity
       where id = p_quote_id
      returning * into v_quote;
    else
      update public.quotes
         set number = public.next_document_number('quote'),
             issued_at = now(),
             valid_until = current_date + v_validity
       where id = p_quote_id
      returning * into v_quote;
    end if;
  end if;

  if p_mark_sent and v_quote.status in ('draft', 'in_progress') then
    update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()) where id = p_quote_id;
  end if;
  return v_quote.number;
end;
$$;

-- Un devis complémentaire ne crée jamais d'OR : ses travaux s'ajoutent à l'OR en cours.
create function public.quotes_complement_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_quote_id is not null
     and (new.repair_order_id is not null or new.resulting_repair_order_id is not null
          or new.merged_into_repair_order_id is not null) then
    raise exception 'Devis complémentaire : ses travaux s''ajoutent à l''OR en cours, sans nouvel OR' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger quotes_complement_guard
  before insert or update on public.quotes
  for each row execute function public.quotes_complement_guard();

-- ---------------------------------------------------------------- Réponse du client
-- Réponse saisie par le bureau : moyen, interlocuteur, date et heure, décision ligne par ligne
-- (p_decisions : {"<id de ligne>": "accepted" | "refused"}).
create function public.record_complementary_response(
  p_quote_id uuid,
  p_channel text,
  p_responded_by text,
  p_responded_at timestamptz,
  p_decisions jsonb
)
returns public.quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_missing integer;
  v_status public.quote_status;
begin
  perform public.assert_billing();
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;
  if v_quote.parent_quote_id is null then
    raise exception 'Réponse ligne par ligne : devis complémentaire seulement' using errcode = 'P0001';
  end if;
  if v_quote.status in ('accepted', 'refused') then
    raise exception 'Le client a déjà répondu à ce devis' using errcode = 'P0001';
  end if;
  if p_channel is null or p_channel not in ('phone', 'email', 'paper') then
    raise exception 'Indique comment le client a répondu' using errcode = '22023';
  end if;
  if coalesce(btrim(p_responded_by), '') = '' then
    raise exception 'Indique qui a répondu' using errcode = '22023';
  end if;
  if p_responded_at is null or p_responded_at > now() + interval '5 minutes' then
    raise exception 'Date de réponse invalide' using errcode = '22023';
  end if;

  select count(*) into v_missing
  from public.quote_lines ql
  where ql.quote_id = p_quote_id and ql.line_type <> 'text'
    and coalesce(p_decisions ->> ql.id::text, '') not in ('accepted', 'refused');
  if v_missing > 0 then
    raise exception 'Indique la réponse du client pour chaque ligne' using errcode = '22023';
  end if;

  update public.quote_lines ql
     set client_decision = p_decisions ->> ql.id::text
   where ql.quote_id = p_quote_id and ql.line_type <> 'text';

  update public.quotes
     set response_channel = p_channel, responded_by_name = btrim(p_responded_by), responded_at = p_responded_at
   where id = p_quote_id;

  v_status := case when exists (select 1 from public.quote_lines
                                where quote_id = p_quote_id and client_decision = 'accepted')
                   then 'accepted'::public.quote_status else 'refused'::public.quote_status end;
  v_quote := public.set_quote_response(p_quote_id, v_status);
  if v_status = 'accepted' then
    update public.quotes set accepted_by_name = btrim(p_responded_by) where id = p_quote_id returning * into v_quote;
  end if;
  return v_quote;
end;
$$;

-- Décision d'une ligne : la sienne, sinon celle du devis.
create function public.complement_line_decision(p_line public.quote_lines, p_status public.quote_status)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_line.client_decision, case when p_status = 'accepted' then 'accepted' else 'refused' end);
$$;

-- Réponse enregistrée (bureau, lien en ligne ou borne) : lignes acceptées ajoutées à l'OR,
-- lignes refusées retirées des « à prévoir », fin de la pause, technicien prévenu.
create function public.quotes_complement_response()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ro public.repair_orders;
  v_next integer;
  v_accepted integer;
  v_refused integer;
  v_refused_labels text;
  v_body text;
begin
  if new.parent_quote_id is null or new.status not in ('accepted', 'refused')
     or old.status in ('accepted', 'refused') then
    return null;
  end if;
  select * into v_ro from public.repair_orders where id = new.complement_repair_order_id for update;
  if not found then
    return null;
  end if;

  perform set_config('rts.system', 'on', true);
  if new.responded_at is null then
    update public.quotes
       set responded_at = now(),
           response_channel = coalesce(response_channel, case when signature_file_id is not null then 'kiosk' else 'online' end)
     where id = new.id;
  end if;

  select coalesce(max(position), -1) + 1 into v_next
  from public.ro_lines where repair_order_id = v_ro.id and kind = 'done';

  -- Travail signalé par le technicien et accepté : il passe dans ses travaux effectués,
  -- facturé au temps du devis, temps réel à saisir
  update public.ro_lines l
     set kind = 'done', position = v_next + ql.position, line_type = ql.line_type, description = ql.description,
         estimated_hours = null, estimate_is_minimum = false, standard_hours = ql.standard_hours,
         billed_hours = case when ql.line_type = 'labor'
                             then coalesce(nullif(ql.quantity, 0), ql.billed_hours, ql.standard_hours, ql.estimated_hours)
                             when ql.line_type = 'package'
                             then coalesce(ql.billed_hours, ql.standard_hours, ql.estimated_hours) end,
         labor_category = ql.labor_category, unit_price = ql.unit_price, quantity = ql.quantity,
         discount_percent = ql.discount_percent, package_id = ql.package_id, source_quote_line_id = ql.id,
         approval_requested_at = null
    from public.quote_lines ql
   where ql.quote_id = new.id and ql.source_ro_line_id = l.id and l.repair_order_id = v_ro.id
     and ql.line_type in ('labor', 'package', 'text')
     and public.complement_line_decision(ql, new.status) = 'accepted';

  -- Autres travaux acceptés (ajoutés au devis par le bureau)
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, standard_hours,
                               billed_hours, labor_category, unit_price, quantity, discount_percent, package_id,
                               source_quote_line_id)
  select v_ro.id, 'done', v_next + ql.position, ql.line_type, ql.description, null, ql.standard_hours,
         case when ql.line_type = 'labor'
              then coalesce(nullif(ql.quantity, 0), ql.billed_hours, ql.standard_hours, ql.estimated_hours)
              when ql.line_type = 'package'
              then coalesce(ql.billed_hours, ql.standard_hours, ql.estimated_hours) end,
         ql.labor_category, ql.unit_price, ql.quantity, ql.discount_percent, ql.package_id, ql.id
  from public.quote_lines ql
  where ql.quote_id = new.id and ql.line_type in ('labor', 'package')
    and public.complement_line_decision(ql, new.status) = 'accepted'
    and not exists (select 1 from public.ro_lines l where l.source_quote_line_id = ql.id);

  -- Pièces acceptées : à commander, comme à la création d'un OR depuis un devis
  insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity, unit_price,
                               discount_percent, part_id, supplier_id, purchase_price, shipping_cost, brand,
                               manufacturer_ref, oem_ref, order_status, source_quote_line_id)
  select v_ro.id, 'planned', 1000 + ql.position, 'part', ql.description, ql.quantity, ql.unit_price,
         ql.discount_percent, ql.part_id, ql.supplier_id, ql.purchase_price, ql.shipping_cost, ql.brand,
         ql.manufacturer_ref, ql.oem_ref, 'to_order'::public.part_order_status, ql.id
  from public.quote_lines ql
  where ql.quote_id = new.id and ql.line_type = 'part'
    and public.complement_line_decision(ql, new.status) = 'accepted';

  -- Travail signalé et refusé : retiré des « à prévoir » (la mention reste sur le devis, la facture
  -- et l'historique du véhicule)
  delete from public.ro_lines l
   using public.quote_lines ql
   where ql.quote_id = new.id and ql.source_ro_line_id = l.id and l.repair_order_id = v_ro.id
     and l.kind = 'planned' and public.complement_line_decision(ql, new.status) = 'refused';

  -- Travail signalé que le bureau n'a pas mis au devis : redevient un simple « à prévoir »
  update public.ro_lines set approval_requested_at = null
   where repair_order_id = v_ro.id and approval_requested_at is not null;
  perform set_config('rts.system', '', true);

  update public.repair_orders set awaiting_approval_since = null where id = v_ro.id;

  select count(*) filter (where public.complement_line_decision(ql, new.status) = 'accepted'),
         count(*) filter (where public.complement_line_decision(ql, new.status) = 'refused'),
         string_agg(split_part(ql.description, E'\n', 1), ', ' order by ql.position)
           filter (where public.complement_line_decision(ql, new.status) = 'refused')
    into v_accepted, v_refused, v_refused_labels
  from public.quote_lines ql
  where ql.quote_id = new.id and ql.line_type <> 'text';

  insert into public.ro_events (repair_order_id, label, actor_id)
  values (v_ro.id,
          'Devis complémentaire ' || coalesce(new.number, '') || ' : '
            || case when v_refused = 0 then 'accepté'
                    when v_accepted = 0 then 'refusé'
                    else v_accepted || ' ligne(s) acceptée(s), ' || v_refused || ' refusée(s)' end
            || ' · OR repris',
          auth.uid());
  if v_refused > 0 then
    insert into public.ro_events (repair_order_id, label, actor_id)
    values (v_ro.id, 'Travaux conseillés refusés par le client : ' || v_refused_labels, auth.uid());
  end if;

  v_body := case when v_refused = 0 then 'Le client a accepté le travail en plus. Tu peux reprendre.'
                 when v_accepted = 0 then 'Le client a refusé : ' || v_refused_labels || '. Ne le fais pas, tu peux reprendre le reste.'
                 else 'Accepté en partie. Refusé : ' || v_refused_labels || '. Tu peux reprendre.' end;
  perform public.notify_complement_technician(v_ro, v_body);
  return null;
end;
$$;
create trigger quotes_complement_response
  after update of status on public.quotes
  for each row execute function public.quotes_complement_response();

-- ---------------------------------------------------------------- Mention des travaux refusés
create view public.v_refused_work
with (security_invoker = on) as
select q.id as quote_id, q.number as quote_number, q.parent_quote_id,
       r.id as repair_order_id, r.number as repair_order_number, r.vehicle_id,
       ql.id as quote_line_id, ql.line_type, split_part(ql.description, E'\n', 1) as description,
       coalesce(q.responded_at, q.refused_at, q.accepted_at) as responded_at,
       q.responded_by_name, q.response_channel
from public.quote_lines ql
join public.quotes q on q.id = ql.quote_id
join public.repair_orders r on r.id = q.complement_repair_order_id
where q.parent_quote_id is not null and q.status in ('accepted', 'refused') and ql.line_type <> 'text'
  and public.complement_line_decision(ql, q.status) = 'refused';
comment on view public.v_refused_work is
  'Travaux conseillés refusés par le client (devis complémentaires) : facture et historique du véhicule.';
grant select on public.v_refused_work to authenticated;

-- Texte imprimé sur la facture de l'OR (null si rien n'a été refusé).
create function public.refused_work_mention(p_repair_order_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select 'Travaux conseillés et refusés par le client : '
         || string_agg(w.description || ' (devis ' || coalesce(w.quote_number, '') || ', '
                       || to_char(w.responded_at at time zone 'Europe/Paris', 'DD/MM/YYYY')
                       || coalesce(', ' || w.responded_by_name, '')
                       || coalesce(' ' || case w.response_channel
                                            when 'phone' then 'par téléphone'
                                            when 'email' then 'par e-mail'
                                            when 'paper' then 'sur papier'
                                            when 'online' then 'en ligne'
                                            when 'kiosk' then 'sur la borne' end, '')
                       || ')', ' ; ' order by w.responded_at, w.description)
  from public.v_refused_work w
  where w.repair_order_id = p_repair_order_id
  having count(*) > 0;
$$;

-- Facture : la mention s'ajoute sous les travaux effectués de l'OR (ligne de texte, sans montant)
do $do$
declare
  v_def text := pg_get_functiondef('public.build_invoice_draft'::regproc);
  v_old text := $old$    -- Pièces de l'OR$old$;
  v_new text := $new$    -- Travaux conseillés refusés par le client (devis complémentaire) : mention sans montant
    insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description)
    select v_invoice_id, v_ro.id, v_base + 2900, 'text', m.mention
    from (select public.refused_work_mention(v_ro.id) as mention) m
    where m.mention is not null;

    -- Pièces de l'OR$new$;
begin
  if position(v_old in v_def) = 0 then
    raise exception 'Texte introuvable dans build_invoice_draft : %', v_old;
  end if;
  execute replace(v_def, v_old, v_new);
end
$do$;

-- ---------------------------------------------------------------- Droits
revoke execute on function
  public.request_client_approval(uuid, uuid),
  public.resume_without_client_approval(uuid),
  public.notify_complement_technician(public.repair_orders, text),
  public.create_complementary_quote(uuid),
  public.record_complementary_response(uuid, text, text, timestamptz, jsonb),
  public.complement_line_decision(public.quote_lines, public.quote_status),
  public.refused_work_mention(uuid),
  public.quotes_complement_guard(),
  public.quotes_complement_response()
  from public, anon;
grant execute on function
  public.request_client_approval(uuid, uuid),
  public.resume_without_client_approval(uuid),
  public.create_complementary_quote(uuid),
  public.record_complementary_response(uuid, text, text, timestamptz, jsonb),
  public.complement_line_decision(public.quote_lines, public.quote_status),
  public.refused_work_mention(uuid)
  to authenticated;
