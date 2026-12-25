-- =============================================================================
-- Devis abandonné
--   * Un devis numéroté, envoyé ou accepté ne se supprime jamais (20270416090000) : il s'abandonne, avec une
--     raison obligatoire. Tout est gardé : lignes, signature, date d'acceptation, numéro.
--   * Le statut ne change pas : « accepté » reste la preuve de l'accord. L'abandon tient dans trois colonnes
--     (date, auteur, raison), et un devis abandonné ne compte plus nulle part comme devis en cours ou accepté.
--   * Refusé tant qu'un OR réalise le devis ou qu'une facture due le reprend.
--   * La direction peut annuler un abandon fait par erreur.
-- =============================================================================

alter table public.quotes
  add column abandoned_at timestamptz,
  add column abandoned_by uuid references public.profiles (id) on delete set null,
  add column abandon_reason text,
  add constraint quotes_abandon_check check (
    (abandoned_at is null and abandoned_by is null and abandon_reason is null)
    or (abandoned_at is not null and abandon_reason is not null
        and char_length(btrim(abandon_reason)) between 1 and 500));

comment on column public.quotes.abandoned_at is
  'Devis abandonné (abandon_quote) : gardé tel quel, mais plus jamais compté comme envoyé ou accepté';

-- ---------------------------------------------------------------------------
-- 1. Verrous
-- ---------------------------------------------------------------------------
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
    if old.number is not null or old.status in ('sent', 'accepted', 'refused') or old.abandoned_at is not null then
      raise exception 'Un devis numéroté ou envoyé ne peut pas être supprimé : abandonne-le' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'in_progress') or new.number is not null or new.public_token is not null
       or new.sent_at is not null or new.accepted_at is not null or new.refused_at is not null
       or new.accepted_by_name is not null or new.signature_file_id is not null
       or new.responded_at is not null or new.response_channel is not null
       or new.abandoned_at is not null or new.abandoned_by is not null or new.abandon_reason is not null then
      raise exception 'Un devis est créé en brouillon' using errcode = '42501';
    end if;
    new.created_by := auth.uid();
    return new;
  end if;

  if old.status = 'accepted' or old.abandoned_at is not null then
    v_free := array['notes', 'updated_at'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Le statut, le numéro et la réponse d''un devis ne se modifient pas directement'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Devis abandonné : figé aussi pour les fonctions du bureau, seul restore_quote le rouvre.
-- Restent possibles : notes, liens publics renouvelés, fusion de fiches, OR ou fichier supprimé.
create function public.quotes_abandoned_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_free text[] := array['notes', 'updated_at', 'public_token', 'client_id', 'vehicle_id', 'created_by', 'abandoned_by',
                         'signature_file_id', 'repair_order_id', 'resulting_repair_order_id', 'merged_into_repair_order_id'];
begin
  if old.abandoned_at is null or new.abandoned_at is null or public.is_system_context() then
    return new;
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free)
     or (new.repair_order_id is not null and new.repair_order_id is distinct from old.repair_order_id)
     or (new.resulting_repair_order_id is not null
         and new.resulting_repair_order_id is distinct from old.resulting_repair_order_id)
     or (new.merged_into_repair_order_id is not null
         and new.merged_into_repair_order_id is distinct from old.merged_into_repair_order_id) then
    raise exception 'Devis abandonné : il ne peut plus être modifié ni envoyé' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.quotes_abandoned_lock() from public, anon, authenticated;
create trigger quotes_abandoned_lock
  before update on public.quotes
  for each row execute function public.quotes_abandoned_lock();

create or replace function public.quote_lines_accepted_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_accepted boolean;
  v_abandoned boolean;
begin
  -- Une ligne et la réponse au devis ne s'écrivent pas en même temps : la seconde attend la première
  perform 1 from public.quotes
   where id in (case when tg_op <> 'INSERT' then old.quote_id end, case when tg_op <> 'DELETE' then new.quote_id end)
   order by id for no key update;
  if not public.is_system_context() then
    select coalesce(bool_or(status = 'accepted' and abandoned_at is null), false),
           coalesce(bool_or(abandoned_at is not null), false)
      into v_accepted, v_abandoned
    from public.quotes
    where id in (case when tg_op <> 'INSERT' then old.quote_id end, case when tg_op <> 'DELETE' then new.quote_id end);
    if v_accepted then
      raise exception 'Devis accepté : il ne peut plus être modifié' using errcode = '42501';
    end if;
    if v_abandoned then
      -- Ligne de l'OR supprimée : la ligne du devis abandonné perd seulement son lien
      if tg_op = 'UPDATE' and pg_trigger_depth() > 1 and new.source_ro_line_id is null
         and (to_jsonb(new) - array['source_ro_line_id', 'net_ht', 'updated_at'])
             = (to_jsonb(old) - array['source_ro_line_id', 'net_ht', 'updated_at']) then
        return new;
      end if;
      raise exception 'Devis abandonné : il ne peut plus être modifié' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Abandonner, annuler l'abandon
-- ---------------------------------------------------------------------------

-- Facture (brouillon, ou émise et pas annulée par avoir) qui reprend les travaux ou pièces à faire du devis.
-- Les travaux déjà faits avant le devis (section « done ») se facturent sans lui : ils ne comptent pas.
create function public.quote_billing(p_quote_id uuid)
returns table (invoice_id uuid, invoice_number text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.number
  from public.quote_lines ql
  join public.invoice_lines il on il.net_ht > 0
  left join public.ro_lines l on l.id = il.source_ro_line_id
  join public.invoices i on i.id = il.invoice_id
  where ql.quote_id = p_quote_id and ql.section = 'planned' and ql.line_type <> 'text'
    and (il.source_quote_line_id = ql.id or l.source_quote_line_id = ql.id or l.id = ql.source_ro_line_id)
    and (i.status = 'draft'
         or coalesce((select sum(c.total_ttc) from public.credit_notes c where c.invoice_id = i.id), 0)
            < i.total_ttc - 0.01)
  order by i.status = 'issued' desc, i.issued_at
  limit 1;
$$;
revoke execute on function public.quote_billing(uuid) from public, anon, authenticated;

create function public.abandon_quote(p_quote_id uuid, p_reason text)
returns public.quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_reason text := btrim(coalesce(p_reason, ''), E' \t\r\n');
  v_ro record;
  v_billing record;
begin
  perform public.assert_billing();
  if v_reason = '' then
    raise exception 'Indique la raison de l''abandon' using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Raison trop longue : 500 caractères au plus' using errcode = '22023';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;
  if v_quote.abandoned_at is not null then
    raise exception 'Ce devis est déjà abandonné' using errcode = 'P0001';
  end if;
  if v_quote.number is null and v_quote.status in ('draft', 'in_progress') then
    raise exception 'Brouillon sans numéro : supprime-le' using errcode = 'P0001';
  end if;

  -- OR qui réalise ce devis : créé depuis lui, travaux repris, ou travail en plus accepté
  for v_ro in
    select r.id, r.number, r.status, public.active_invoice_number(r.id) as invoice_number,
           exists (select 1 from public.invoice_repair_orders iro join public.invoices i on i.id = iro.invoice_id
                   where iro.repair_order_id = r.id and i.status = 'draft') as has_draft,
           exists (select 1 from public.invoice_repair_orders iro join public.invoices i on i.id = iro.invoice_id
                   where iro.repair_order_id = r.id and i.status = 'issued') as was_billed
    from public.repair_orders r
    where r.origin_quote_id = v_quote.id
       or r.id in (v_quote.resulting_repair_order_id, v_quote.merged_into_repair_order_id)
       or (v_quote.status = 'accepted' and r.id = v_quote.complement_repair_order_id)
    order by r.created_at
  loop
    if v_ro.invoice_number is not null or (v_ro.status = 'invoiced' and not v_ro.was_billed) then
      raise exception 'Devis déjà facturé (OR %) : fais d''abord un avoir du montant total de la facture %',
        coalesce(v_ro.number, 'sans numéro'), coalesce(v_ro.invoice_number, '') using errcode = 'P0001';
    end if;
    -- Facture entièrement annulée par avoir : plus rien n'est dû, le devis peut être abandonné
    if v_ro.has_draft or not v_ro.was_billed then
      raise exception '%', 'L''OR ' || coalesce(v_ro.number, 'sans numéro') || ' réalise ce devis : '
        || case when v_ro.has_draft then 'supprime d''abord son brouillon de facture, puis cet OR'
                else 'supprime d''abord cet OR' end
        || ' (direction). Si des travaux sont déjà faits, facture-les et garde le devis' using errcode = 'P0001';
    end if;
  end loop;

  -- Devis accepté fait depuis un OR : ses pièces ont pu partir sur la facture de cet OR
  if v_quote.status = 'accepted' then
    select * into v_billing from public.quote_billing(p_quote_id);
    if found then
      raise exception '%', case when v_billing.invoice_number is null
          then 'Un brouillon de facture reprend ce devis : enlève ses lignes ou supprime le brouillon d''abord'
          else 'Ce devis est déjà facturé (facture ' || v_billing.invoice_number || ') : fais d''abord un avoir total' end
        using errcode = 'P0001';
    end if;
  end if;

  update public.signature_requests set status = 'cancelled'
   where quote_id = p_quote_id and status = 'pending';

  update public.quotes
     set abandoned_at = now(), abandoned_by = auth.uid(), abandon_reason = v_reason
   where id = p_quote_id
  returning * into v_quote;

  insert into public.ro_events (repair_order_id, label, actor_id)
  select r.id, 'Devis ' || coalesce(v_quote.number, 'sans numéro') || ' abandonné : ' || v_reason, auth.uid()
  from public.repair_orders r
  where r.id in (v_quote.repair_order_id, v_quote.resulting_repair_order_id, v_quote.merged_into_repair_order_id,
                 v_quote.complement_repair_order_id);
  return v_quote;
end;
$$;

-- Abandon fait par erreur : le devis retrouve son état d'avant (statut, dates et signature n'ont pas bougé)
create function public.restore_quote(p_quote_id uuid)
returns public.quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_reason text;
  v_other text;
begin
  perform public.assert_direction();
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;
  if v_quote.abandoned_at is null then
    raise exception 'Ce devis n''est pas abandonné' using errcode = 'P0001';
  end if;

  if v_quote.status = 'accepted' then
    -- Remplacé depuis par un autre devis accepté du même OR : les deux seraient à facturer
    select coalesce(q.number, 'sans numéro') into v_other
    from public.quotes q
    where q.id <> v_quote.id and q.repair_order_id = v_quote.repair_order_id
      and q.status = 'accepted' and q.abandoned_at is null and q.accepted_at > v_quote.abandoned_at
    order by q.accepted_at limit 1;
    if found then
      raise exception 'Le devis % a été accepté depuis pour le même OR : abandonne-le d''abord', v_other
        using errcode = 'P0001';
    end if;
    if exists (select 1 from public.quote_billing(p_quote_id)) then
      raise exception 'Les pièces ou travaux de ce devis ont été facturés depuis : fais un nouveau devis'
        using errcode = 'P0001';
    end if;
  elsif v_quote.parent_quote_id is not null and v_quote.status <> 'refused' then
    if exists (select 1 from public.repair_orders
               where id = v_quote.complement_repair_order_id and status = 'invoiced') then
      raise exception 'L''OR de ce devis complémentaire est déjà facturé : fais un nouveau devis' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.quotes q
               where q.complement_repair_order_id = v_quote.complement_repair_order_id and q.id <> v_quote.id
                 and q.abandoned_at is null
                 and (q.status not in ('accepted', 'refused') or q.created_at > v_quote.abandoned_at)) then
      raise exception 'Un autre devis complémentaire a été fait depuis pour cet OR' using errcode = 'P0001';
    end if;
  end if;

  v_reason := v_quote.abandon_reason;
  update public.quotes
     set abandoned_at = null, abandoned_by = null, abandon_reason = null
   where id = p_quote_id
  returning * into v_quote;

  insert into public.ro_events (repair_order_id, label, actor_id)
  select r.id, 'Devis ' || coalesce(v_quote.number, 'sans numéro') || ' repris : abandon annulé (' || v_reason || ')',
         auth.uid()
  from public.repair_orders r
  where r.id in (v_quote.repair_order_id, v_quote.resulting_repair_order_id, v_quote.merged_into_repair_order_id,
                 v_quote.complement_repair_order_id);
  return v_quote;
end;
$$;

revoke execute on function public.abandon_quote(uuid, text), public.restore_quote(uuid) from public, anon;
grant execute on function public.abandon_quote(uuid, text), public.restore_quote(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Un devis abandonné ne compte plus : chaque lecture du statut l'écarte
-- ---------------------------------------------------------------------------
create function pg_temp.patch(p_function regprocedure, p_from text, p_to text, p_count integer default 1)
returns void
language plpgsql
as $$
declare
  -- Fins de ligne Windows (migration envoyée depuis Windows) retirées : le texte cherché est en LF
  v_def text := replace(pg_get_functiondef(p_function), chr(13), '');
  v_from text := replace(p_from, chr(13), '');
begin
  if (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> p_count then
    raise exception '% : texte à remplacer introuvable (« % »)', p_function, v_from;
  end if;
  execute replace(v_def, v_from, replace(p_to, chr(13), ''));
end;
$$;

-- Facturation : prix, temps, fournitures et lignes du devis accepté
select pg_temp.patch('public.accepted_quotes_billed_by(uuid)',
  $$where q.status = 'accepted'$$, $$where q.status = 'accepted' and q.abandoned_at is null$$);
select pg_temp.patch('public.accepted_quote_terms(uuid)',
  $$q.status = 'accepted'$$, $$q.status = 'accepted' and q.abandoned_at is null$$);
select pg_temp.patch('public.accepted_quote_labor(uuid)',
  $$q.status = 'accepted'$$, $$q.status = 'accepted' and q.abandoned_at is null$$);
select pg_temp.patch('public.quote_line_billed_twice(uuid)',
  $$q.status = 'accepted'$$, $$q.status = 'accepted' and q.abandoned_at is null$$);
select pg_temp.patch('public.ro_line_moved_by_quote(uuid)',
  $$q.status = 'accepted'$$, $$q.status = 'accepted' and q.abandoned_at is null$$);

-- Travaux faits avant le devis : sans accord en cours, ils se facturent normalement
select pg_temp.patch('public.pre_quote_work(uuid)',
  $$status = 'accepted'$$, $$status = 'accepted' and abandoned_at is null$$);
select pg_temp.patch('public.pre_quote_work_lines(uuid)',
  $$q.status = 'accepted'$$, $$q.status = 'accepted' and q.abandoned_at is null$$);
select pg_temp.patch('public.pre_quote_work_alerts()',
  $$q.status = 'accepted'$$, $$q.status = 'accepted' and q.abandoned_at is null$$);

-- Pneus : plus réservés
select pg_temp.patch('public.tire_reserved_quantities(uuid)',
  $$q.status in ('draft', 'in_progress', 'sent', 'accepted')$$,
  $$q.status in ('draft', 'in_progress', 'sent', 'accepted') and q.abandoned_at is null$$);
select pg_temp.patch('public.ro_lines_tire_in_stock()',
  $$q.status in ('draft', 'in_progress', 'sent', 'accepted')$$,
  $$q.status in ('draft', 'in_progress', 'sent', 'accepted') and q.abandoned_at is null$$);

-- Devis d'un OR : un devis abandonné n'est pas repris, on en prépare un nouveau
select pg_temp.patch('public.build_quote_from_repair_order(uuid)',
  $$and q.status not in ('accepted', 'refused')$$,
  $$and q.status not in ('accepted', 'refused') and q.abandoned_at is null$$);
select pg_temp.patch('public.create_complementary_quote(uuid)',
  $$and status not in ('accepted', 'refused')$$,
  $$and status not in ('accepted', 'refused') and abandoned_at is null$$);
select pg_temp.patch('public.resume_without_client_approval(uuid)',
  $$and status in ('sent')$$, $$and status in ('sent') and abandoned_at is null$$);

-- Création d'OR, rattachement, signature : message clair
select pg_temp.patch('public.create_repair_order_from_quote(uuid,uuid,date,time,time,boolean)',
  $$  if v_quote.status = 'refused' then$$,
  $$  if v_quote.abandoned_at is not null then
    raise exception 'Devis abandonné : aucun OR ne peut en être créé' using errcode = 'P0001';
  end if;
  if v_quote.status = 'refused' then$$);
select pg_temp.patch('public.merge_quote_into_repair_order(uuid,uuid)',
  $$  if v_quote.repair_order_id is not null or$$,
  $$  if v_quote.abandoned_at is not null then
    raise exception 'Devis abandonné : il ne peut pas être rattaché à un OR' using errcode = 'P0001';
  end if;
  if v_quote.repair_order_id is not null or$$);
select pg_temp.patch('public.request_quote_signature(uuid)',
  $$  if v_quote.status in ('accepted', 'refused') then$$,
  $$  if v_quote.abandoned_at is not null then
    raise exception 'Devis abandonné : il ne peut plus être signé' using errcode = 'P0001';
  end if;
  if v_quote.status in ('accepted', 'refused') then$$);
select pg_temp.patch('public.apply_quote_kiosk_signature(public.signature_requests,text,uuid)',
  $$  if v_quote.status in ('accepted', 'refused') then$$,
  $$  if v_quote.abandoned_at is not null then
    raise exception 'Ce devis a été annulé par l''atelier' using errcode = 'P0001';
  end if;
  if v_quote.status in ('accepted', 'refused') then$$);

-- Lien public : plus de réponse, et le document s'affiche comme abandonné (jamais la raison)
select pg_temp.patch('public.open_quote_link(text)',
  $$  if v_quote.status in ('accepted', 'refused') then$$,
  $$  if v_quote.abandoned_at is not null then
    raise exception 'Ce devis a été annulé par l''atelier : contactez-le pour une nouvelle proposition'
      using errcode = 'P0001';
  end if;
  if v_quote.status in ('accepted', 'refused') then$$);
select pg_temp.patch('public.public_find_document(text)',
  $$'status', v_quote.status,$$,
  $$'status', case when v_quote.abandoned_at is not null then 'abandoned' else v_quote.status::text end,$$);
select pg_temp.patch('public.public_find_document(text)',
  $$q.status = 'sent' and q.public_token is not null$$,
  $$q.status = 'sent' and q.abandoned_at is null and q.public_token is not null$$);

-- Tableau de bord, rappel de fin de mois, rapport mensuel, recherche
select pg_temp.patch('public.office_dashboard()',
  $$q.repair_order_id = r.id and q.status = 'sent'$$,
  $$q.repair_order_id = r.id and q.status = 'sent' and q.abandoned_at is null$$);
select pg_temp.patch('public.office_dashboard()',
  $$from public.quotes where status = 'sent'$$, $$from public.quotes where status = 'sent' and abandoned_at is null$$);
select pg_temp.patch('public.month_end_unsigned_quotes(timestamptz)',
  $$where q.status = 'sent' and r.status = 'quote_pending'$$,
  $$where q.status = 'sent' and q.abandoned_at is null and r.status = 'quote_pending'$$);
select pg_temp.patch('public.monthly_report(date)',
  $$q.accepted_at < v_to)$$, $$q.accepted_at < v_to and q.abandoned_at is null)$$);
select pg_temp.patch('public.global_search(text)',
  $$select q.id, q.number, q.status, q.created_at,$$, $$select q.id, q.number, q.status, q.abandoned_at, q.created_at,$$);

-- ---------------------------------------------------------------------------
-- 4. Vues
-- ---------------------------------------------------------------------------
create or replace view public.v_quotes_overview
with (security_invoker = on) as
select q.id, q.number, q.status, q.repair_order_id, q.client_id, q.vehicle_id, q.vehicle_type, q.issued_at, q.valid_until,
       q.sent_at, q.public_token, q.accepted_at, q.accepted_by_name, q.signature_file_id, q.refused_at,
       q.response_processed_at, q.resulting_repair_order_id, q.merged_into_repair_order_id, q.notes, q.created_by,
       q.legacy_id, q.created_at, q.updated_at,
       c.name as client_name, v.plate, r.number as repair_order_number, rr.number as resulting_repair_order_number,
       t.total_ht, t.total_vat, t.total_ttc,
       (q.resulting_repair_order_id is not null or q.merged_into_repair_order_id is not null
        or (r.origin_quote_id is not distinct from q.id and r.id is not null)) as order_created,
       q.abandoned_at, q.abandoned_by, q.abandon_reason, p.full_name as abandoned_by_name
from public.quotes q
left join public.clients c on c.id = q.client_id
left join public.vehicles v on v.id = q.vehicle_id
left join public.repair_orders r on r.id = q.repair_order_id
left join public.repair_orders rr on rr.id = q.resulting_repair_order_id
left join public.profiles p on p.id = q.abandoned_by
join public.v_quote_totals t on t.quote_id = q.id;

-- Après la vue : ces deux fonctions lisent ses nouvelles colonnes
select pg_temp.patch('public.office_dashboard()',
  $$where status = 'accepted' and not order_created$$,
  $$where status = 'accepted' and abandoned_at is null and not order_created$$);
select pg_temp.patch('public.month_end_unsigned_quotes(timestamptz)',
  $$where q.status = 'sent';$$, $$where q.status = 'sent' and q.abandoned_at is null;$$);

-- OR « Devis envoyé » : pas pour un devis abandonné
do $$
declare
  v_def text := pg_get_viewdef('public.v_repair_orders_overview'::regclass);
  v_new text := regexp_replace(v_def, '\(q\.status = ''sent''::(public\.)?quote_status\)',
                               '(q.status = ''sent''::public.quote_status) AND (q.abandoned_at IS NULL)');
begin
  if v_new = v_def then
    raise exception 'v_repair_orders_overview : texte à remplacer introuvable';
  end if;
  execute 'create or replace view public.v_repair_orders_overview with (security_invoker = on) as ' || v_new;
end;
$$;

-- Agent : le devis abandonné se reconnaît dans les requêtes libres
create or replace view agent_lecture.devis as
select q.id, q.number as numero, q.status::text as statut, q.client_id, q.vehicle_id as vehicule_id,
       q.repair_order_id as ordre_id, q.resulting_repair_order_id as ordre_cree_id, q.client_name as client, q.plate as plaque,
       q.total_ht, q.total_ttc, (q.created_at at time zone 'Europe/Paris')::date as cree_le,
       (q.sent_at at time zone 'Europe/Paris')::date as envoye_le, (q.accepted_at at time zone 'Europe/Paris')::date as accepte_le,
       (q.refused_at at time zone 'Europe/Paris')::date as refuse_le, q.valid_until as valable_jusqu_au,
       q.order_created as transforme_en_or,
       (q.abandoned_at at time zone 'Europe/Paris')::date as abandonne_le, q.abandon_reason as raison_abandon
from agent_sources.quotes_overview() q;
