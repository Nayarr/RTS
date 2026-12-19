-- =============================================================================
-- Un règlement réparti sur plusieurs factures
--
-- Un client règle 5 factures de 20 000 € par virements de 30 000 € : aucun virement ne correspond
-- à une facture. Le règlement reçu est donc découpé en un paiement par facture, tous reliés par le
-- même receipt_id. Le montant reçu est la somme de ces parts : rien à tenir en double, et les
-- soldes, la trésorerie et le journal fiscal continuent de lire les paiements.
--
-- Une part ne s'annule pas seule : le virement est venu en une fois, il s'annule en entier.
-- =============================================================================

alter table public.payments add column receipt_id uuid;
comment on column public.payments.receipt_id is
  'Règlement réparti sur plusieurs factures : identifiant commun à toutes ses parts (record_client_receipt).';
create index payments_receipt_idx on public.payments (receipt_id) where receipt_id is not null;

-- receipt_id ne se pose que par record_client_receipt (et l'annulation qui le recopie)
create or replace function public.payments_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.invoices where id = new.invoice_id and status = 'issued') then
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
  return new;
end;
$$;

-- Le journal garde le lien entre les parts. Clé ajoutée seulement pour un règlement réparti : le
-- contenu figé des paiements déjà journalisés ne doit pas changer (vérification de l'intégrité).
create or replace function public.fiscal_payment_snapshot(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'facture_id', p.invoice_id,
    'facture', i.number,
    'montant_ttc', p.amount_ttc,
    'mode', p.method,
    'date', p.paid_on,
    'note', p.note,
    'annule_paiement_id', p.reverses_payment_id,
    'motif_annulation', p.cancel_reason,
    'saisi_le', public.fiscal_ts(p.created_at))
    || case when p.receipt_id is null then '{}'::jsonb
            else jsonb_build_object('reglement_id', p.receipt_id) end
  from public.payments p
  join public.invoices i on i.id = p.invoice_id
  where p.id = p_id;
$$;

-- Enregistrer un règlement reçu et sa répartition : [{"invoice_id": "…", "amount": 20000}, …]
create function public.record_client_receipt(
  p_client_id uuid,
  p_amount numeric,
  p_method public.payment_method,
  p_parts jsonb,
  p_paid_on date default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt uuid := gen_random_uuid();
  v_parts integer;
  v_invoices integer;
  v_total numeric;
  v_valid boolean;
begin
  perform public.assert_office();

  if p_amount is null or p_amount <= 0 then
    raise exception 'Indique le montant reçu' using errcode = '22023';
  end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then
    raise exception 'Choisis au moins une facture' using errcode = '22023';
  end if;

  select count(*), count(distinct part.invoice_id), coalesce(sum(part.amount), 0),
         coalesce(bool_and(part.invoice_id is not null and part.amount > 0
                           and part.amount = round(part.amount, 2)), false)
    into v_parts, v_invoices, v_total, v_valid
  from jsonb_to_recordset(p_parts) as part(invoice_id uuid, amount numeric);

  if v_parts = 0 then
    raise exception 'Choisis au moins une facture' using errcode = '22023';
  end if;
  if not v_valid or v_invoices <> v_parts then
    raise exception 'Répartition invalide : un montant positif par facture' using errcode = '22023';
  end if;
  if v_total <> p_amount then
    raise exception 'Le montant réparti (% €) ne correspond pas au montant reçu (% €)',
      to_char(v_total, 'FM999999990.00'), to_char(p_amount, 'FM999999990.00') using errcode = 'P0001';
  end if;

  -- Verrou : deux saisies en même temps ne dépassent pas le reste dû
  perform 1
  from public.invoices i
  join jsonb_to_recordset(p_parts) as part(invoice_id uuid, amount numeric) on part.invoice_id = i.id
  where i.client_id = p_client_id
  order by i.id
  for update of i;
  get diagnostics v_invoices = row_count;
  if v_invoices <> v_parts then
    raise exception 'Ces factures ne sont pas toutes à ce client' using errcode = 'P0001';
  end if;

  perform set_config('rts.client_receipt', 'on', true);
  insert into public.payments (invoice_id, amount_ttc, method, paid_on, note, recorded_by, receipt_id)
  select part.invoice_id, part.amount, p_method, coalesce(p_paid_on, public.paris_date(now())),
         nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), v_receipt
  from jsonb_to_recordset(p_parts) as part(invoice_id uuid, amount numeric)
  join public.invoices i on i.id = part.invoice_id
  order by i.issued_at, i.id;
  perform set_config('rts.client_receipt', '', true);
  return v_receipt;
end;
$$;
revoke execute on function public.record_client_receipt(uuid, numeric, public.payment_method, jsonb, date, text)
  from public, anon;
grant execute on function public.record_client_receipt(uuid, numeric, public.payment_method, jsonb, date, text)
  to authenticated;

-- Annuler un paiement (direction). Part d'un règlement réparti : toutes ses parts sont annulées.
-- Renvoie l'écriture d'annulation du paiement demandé.
create or replace function public.cancel_payment(p_payment_id uuid, p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_id uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform public.assert_direction();
  select * into v_payment from public.payments where id = p_payment_id;
  if not found then
    raise exception 'Paiement introuvable' using errcode = 'P0002';
  end if;
  if v_payment.reverses_payment_id is not null then
    raise exception 'Une annulation ne s''annule pas : enregistre à nouveau le paiement' using errcode = 'P0001';
  end if;
  -- Toutes les parts sont verrouillées dans le même ordre, quelle que soit celle d'où l'on part
  perform 1 from public.payments p
  where (p.id = p_payment_id or p.receipt_id = v_payment.receipt_id) and p.reverses_payment_id is null
  order by p.id
  for update;
  if exists (select 1 from public.payments where reverses_payment_id = p_payment_id) then
    raise exception 'Ce paiement est déjà annulé' using errcode = 'P0001';
  end if;

  perform set_config('rts.payment_cancel', 'on', true);
  insert into public.payments (invoice_id, amount_ttc, method, paid_on, note, recorded_by, reverses_payment_id,
                               cancel_reason, receipt_id)
  select p.invoice_id, -p.amount_ttc, p.method, public.paris_date(now()),
         'Annulation du paiement du ' || to_char(p.paid_on, 'DD/MM/YYYY'), auth.uid(), p.id, v_reason, p.receipt_id
  from public.payments p
  where (p.id = p_payment_id or p.receipt_id = v_payment.receipt_id) and p.reverses_payment_id is null
  order by p.id;
  perform set_config('rts.payment_cancel', '', true);

  select id into v_id from public.payments where reverses_payment_id = p_payment_id;
  return v_id;
end;
$$;
