-- =============================================================================
-- Verrous des documents
--   1. Facture émise : ses lignes et ses OR restent rattachés à elle.
--   2. Devis : numéro, statut, réponse du client, signature et lien ne changent que par les
--      fonctions prévues ; un devis numéroté ne se supprime pas ; les lignes d'un devis accepté
--      restent sur ce devis.
--   3. Paiements, avoirs, messages, relances et historique des OR : auteur et date posés par la base,
--      historiques en ajout seul.
--   4. Paiement : la facture est verrouillée avant la lecture du reste dû.
--   5. Journal fiscal vérifié chaque nuit, la direction est prévenue s'il ne correspond plus.
--
-- « Compte de l'appli » : écriture directe par l'API (current_user = authenticated). Les fonctions du
-- bureau (security definer), les tâches internes et la reprise des données gardent leurs droits.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Lignes et OR d'une facture émise
-- ---------------------------------------------------------------------------
create or replace function public.invoice_children_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_migration_context() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- La facture de départ compte autant que celle d'arrivée
  if (tg_op <> 'INSERT' and exists (select 1 from public.invoices where id = old.invoice_id and status = 'issued'))
     or (tg_op <> 'DELETE' and exists (select 1 from public.invoices where id = new.invoice_id and status = 'issued')) then
    -- Suppression en cascade d'un brouillon : la facture n'est pas émise, donc on ne passe pas ici.
    raise exception 'Une facture émise ne peut plus être modifiée (faire un avoir)' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Devis
-- ---------------------------------------------------------------------------
create or replace function public.quote_lines_accepted_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Une ligne et la réponse au devis ne s'écrivent pas en même temps : la seconde attend la première
  perform 1 from public.quotes
   where id in (case when tg_op <> 'INSERT' then old.quote_id end, case when tg_op <> 'DELETE' then new.quote_id end)
   order by id for no key update;
  if not public.is_system_context()
     and exists (select 1 from public.quotes
                  where status = 'accepted'
                    and id in (case when tg_op <> 'INSERT' then old.quote_id end,
                               case when tg_op <> 'DELETE' then new.quote_id end)) then
    raise exception 'Devis accepté : il ne peut plus être modifié' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Sans « security definer » : current_user distingue l'écriture directe de celle d'une fonction du bureau
create or replace function public.quotes_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Seules données d'un devis qu'un compte de l'appli peut écrire lui-même
  v_free text[] := array['client_id', 'vehicle_id', 'vehicle_type', 'notes', 'updated_at'];
begin
  if current_user not in ('authenticated', 'anon') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if old.number is not null or old.status in ('sent', 'accepted', 'refused') then
      raise exception 'Un devis numéroté ou envoyé ne peut pas être supprimé' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'in_progress') or new.number is not null or new.public_token is not null
       or new.sent_at is not null or new.accepted_at is not null or new.refused_at is not null
       or new.accepted_by_name is not null or new.signature_file_id is not null
       or new.responded_at is not null or new.response_channel is not null then
      raise exception 'Un devis est créé en brouillon' using errcode = '42501';
    end if;
    new.created_by := auth.uid();
    return new;
  end if;

  if old.status = 'accepted' then
    v_free := array['notes', 'updated_at'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Le statut, le numéro et la réponse d''un devis ne se modifient pas directement'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger quotes_guard
  before insert or update or delete on public.quotes
  for each row execute function public.quotes_guard();
revoke execute on function public.quotes_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3 et 4. Paiements et avoirs : auteur, date, et reste dû lu une fois la facture verrouillée
-- ---------------------------------------------------------------------------
create or replace function public.payments_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.invoice_status;
begin
  if new.reverses_payment_id is null then
    -- Deux saisies au même moment passent l'une après l'autre : la 2e lit le reste dû à jour
    select status into v_status from public.invoices where id = new.invoice_id for update;
  else
    select status into v_status from public.invoices where id = new.invoice_id;
  end if;
  if v_status is distinct from 'issued' then
    raise exception 'Un paiement se rattache à une facture émise' using errcode = 'P0001';
  end if;
  if (new.reverses_payment_id is not null or new.cancel_reason is not null)
     and coalesce(current_setting('rts.payment_cancel', true), '') <> 'on'
     and not public.is_migration_context() then
    raise exception 'L''annulation d''un paiement passe par cancel_payment' using errcode = '42501';
  end if;
  if new.receipt_id is not null
     and coalesce(current_setting('rts.client_receipt', true), '') <> 'on'
     and coalesce(current_setting('rts.payment_cancel', true), '') <> 'on'
     and not public.is_migration_context() then
    raise exception 'Un règlement réparti passe par record_client_receipt' using errcode = '42501';
  end if;
  if auth.uid() is not null then
    new.recorded_by := auth.uid();
    new.created_at := now();
  end if;
  return new;
end;
$$;

create or replace function public.credit_notes_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
  v_already numeric;
begin
  select * into v_invoice from public.invoices where id = new.invoice_id for update;
  if v_invoice.status is distinct from 'issued' then
    raise exception 'Un avoir se rattache à une facture émise' using errcode = 'P0001';
  end if;

  if not public.is_migration_context() then
    select coalesce(sum(total_ttc), 0) into v_already from public.credit_notes where invoice_id = new.invoice_id;
    if v_already + new.amount_ht + round(new.amount_ht * new.vat_rate / 100, 2) > v_invoice.total_ttc + 0.01 then
      raise exception 'Le total des avoirs dépasserait le montant de la facture' using errcode = 'P0001';
    end if;
  end if;

  if not public.is_migration_context() or new.number is null then
    new.number := public.next_document_number('credit_note');
  end if;
  if auth.uid() is not null then
    -- Avoir fait dans l'appli : daté du jour, au nom de celui qui le fait
    new.issued_at := now();
    new.created_at := now();
    new.created_by := auth.uid();
  end if;
  new.issued_at := coalesce(new.issued_at, now());
  return new;
end;
$$;

-- Historique de l'OR : écrit seulement par les fonctions et les déclencheurs de la base
drop policy ro_events_insert on public.ro_events;
revoke insert, update, delete, truncate on public.ro_events from authenticated;

-- Messages et relances : on ajoute, on ne modifie ni n'efface
create or replace function public.sent_history_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.sent_by := auth.uid();
    new.sent_at := now();
  end if;
  return new;
end;
$$;
revoke execute on function public.sent_history_stamp() from public, anon, authenticated;

create trigger client_messages_stamp
  before insert on public.client_messages
  for each row execute function public.sent_history_stamp();
create trigger invoice_reminders_stamp
  before insert on public.invoice_reminders
  for each row execute function public.sent_history_stamp();

drop policy client_messages_office on public.client_messages;
create policy client_messages_select on public.client_messages for select to authenticated
  using (public.can_bill());
create policy client_messages_insert on public.client_messages for insert to authenticated
  with check (public.can_bill());
revoke update, delete, truncate on public.client_messages from authenticated;

drop policy invoice_reminders_office on public.invoice_reminders;
create policy invoice_reminders_select on public.invoice_reminders for select to authenticated
  using (public.is_office());
create policy invoice_reminders_insert on public.invoice_reminders for insert to authenticated
  with check (public.is_office());
revoke update, delete, truncate on public.invoice_reminders from authenticated;

-- ---------------------------------------------------------------------------
-- 5. Journal fiscal vérifié chaque nuit
-- ---------------------------------------------------------------------------
create or replace function public.check_fiscal_journal()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_check jsonb := public.verify_fiscal_journal();
begin
  if (v_check ->> 'ok')::boolean then
    return true;
  end if;
  -- Une alerte par anomalie nouvelle, pas une par nuit
  insert into public.notifications (recipient_role, type, title, body, link, dedupe_key)
  values ('direction', 'fiscal_journal_alert', 'Journal fiscal : anomalie détectée',
          concat_ws(' · ', nullif(v_check #>> '{erreurs,0,document}', ''), v_check #>> '{erreurs,0,probleme}')
            || case when jsonb_array_length(v_check -> 'erreurs') > 1
                    then ' (et ' || (jsonb_array_length(v_check -> 'erreurs') - 1) || ' autre(s))' else '' end,
          '/reglages?onglet=conformite', 'fiscal-journal-' || md5((v_check -> 'erreurs')::text))
  on conflict (dedupe_key) do nothing;
  return false;
end;
$$;
revoke execute on function public.check_fiscal_journal() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('rts-fiscal-check', '20 3 * * *', 'select public.check_fiscal_journal()');
  else
    raise notice 'pg_cron indisponible : vérification du journal fiscal non planifiée';
  end if;
end;
$$;
