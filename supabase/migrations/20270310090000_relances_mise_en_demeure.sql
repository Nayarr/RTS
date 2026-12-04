-- =============================================================================
-- RTS Atelier : relances en trois tons, puis mise en demeure
--   Le texte de chaque niveau de relance automatique (paragraphe après la liste des
--   factures) se règle dans Réglages › Devis et factures. La 3e relance annonce la
--   mise en demeure, les pénalités de retard et l'indemnité forfaitaire de 40 €.
--   Après la 3e relance restée impayée : plus d'e-mail automatique (inchangé), la
--   direction est prévenue et prépare la lettre de mise en demeure depuis la facture.
--   Lettre : factures en retard du client, texte d'introduction modifiable, PDF gardé
--   (files), puis « envoyée en recommandé » avec un numéro facultatif.
-- =============================================================================

alter table public.company_settings
  add column overdue_reminder_text_1 text not null
    default 'Merci de bien vouloir procéder au règlement dans les meilleurs délais.'
    check (char_length(overdue_reminder_text_1) between 1 and 1500),
  add column overdue_reminder_text_2 text not null
    default 'Malgré notre premier rappel, ce règlement ne nous est toujours pas parvenu. '
      || 'Nous vous remercions de procéder au paiement sous 8 jours.'
    check (char_length(overdue_reminder_text_2) between 1 and 1500),
  add column overdue_reminder_text_3 text not null
    default 'Sans règlement de votre part sous 8 jours, nous vous adresserons une mise en demeure de payer. '
      || 'Conformément à l''article L441-10 du Code de commerce, ce retard entraîne des pénalités de retard '
      || 'et une indemnité forfaitaire pour frais de recouvrement de 40 €.'
    check (char_length(overdue_reminder_text_3) between 1 and 1500);
comment on column public.company_settings.overdue_reminder_text_1 is
  'Relance automatique, 1er niveau (rappel courtois) : paragraphe après la liste des factures.';
comment on column public.company_settings.overdue_reminder_text_2 is
  'Relance automatique, 2e niveau (relance ferme) : paragraphe après la liste des factures.';
comment on column public.company_settings.overdue_reminder_text_3 is
  'Relance automatique, 3e niveau (dernière relance avant mise en demeure) : paragraphe après la liste des factures.';

-- ---------------------------------------------------------------------------
-- Après la 3e relance impayée : la direction prépare la mise en demeure
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_def text := pg_get_functiondef('public.prepare_overdue_reminders(date)'::regprocedure);
  v_old text := $old$'direction', 'overdue_call', 'À appeler : ' || o.client_name,
         'Facture ' || o.number || ' : 3 relances sans règlement, reste dû '
           || to_char(o.balance_due, 'FM999G999G990D00') || ' € TTC',$old$;
  v_new text := $new$'direction', 'overdue_formal_notice', '3 relances sans paiement : ' || o.client_name,
         'Facture ' || o.number || ' : reste dû '
           || to_char(o.balance_due, 'FM999G999G990D00') || ' € TTC. Relances automatiques arrêtées, '
           || 'mise en demeure à préparer depuis la facture.',$new$;
begin
  if position(v_old in v_def) = 0 then
    raise exception 'prepare_overdue_reminders : notification « À appeler » introuvable';
  end if;
  execute replace(v_def, v_old, v_new);
end;
$migration$;

-- ---------------------------------------------------------------------------
-- Lettres de mise en demeure
-- ---------------------------------------------------------------------------
create table public.formal_notices (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid not null references public.clients (id) on delete restrict,
  invoice_ids        uuid[] not null check (cardinality(invoice_ids) > 0),
  total_due          numeric(12, 2) not null check (total_due > 0),
  intro              text not null check (char_length(intro) between 1 and 4000),
  file_id            uuid references public.files (id) on delete set null,
  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  sent_at            timestamptz,
  sent_by            uuid references public.profiles (id) on delete set null,
  registered_number  text check (char_length(registered_number) <= 40)
);
comment on table public.formal_notices is
  'Lettres de mise en demeure : factures en retard du client, PDF gardé, envoi en recommandé noté.';
create index formal_notices_client_idx on public.formal_notices (client_id, created_at desc);
create index formal_notices_invoices_idx on public.formal_notices using gin (invoice_ids);

alter table public.formal_notices enable row level security;
-- Lecture : tout le bureau qui facture (le comptable consulte) ; écriture par les fonctions ci-dessous
create policy formal_notices_select on public.formal_notices for select to authenticated
  using ((select public.can_bill()));
grant select on public.formal_notices to authenticated;

-- Lettre enregistrée (PDF déjà envoyé dans files) : factures émises du client, encore dues
create function public.create_formal_notice(
  p_client_id uuid, p_invoice_ids uuid[], p_intro text, p_file_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_total numeric;
  v_id uuid;
begin
  if not public.is_office() then
    raise exception 'Accès refusé : mise en demeure réservée au bureau' using errcode = '42501';
  end if;
  if coalesce(btrim(p_intro), '') = '' then
    raise exception 'Indique le texte de la lettre' using errcode = 'P0001';
  end if;
  select array_agg(b.invoice_id order by b.due_date, b.number), sum(b.balance_due)
    into v_ids, v_total
  from public.v_invoice_balances b
  join public.invoices i on i.id = b.invoice_id
  where b.invoice_id = any (p_invoice_ids)
    and b.client_id = p_client_id
    and i.status = 'issued'
    and b.balance_due > 0.01;
  if v_ids is null or cardinality(v_ids) <> cardinality(array(select distinct unnest(p_invoice_ids))) then
    raise exception 'Factures à reprendre : émises, encore dues et au nom du client' using errcode = 'P0001';
  end if;

  insert into public.formal_notices (client_id, invoice_ids, total_due, intro, file_id, created_by)
  values (p_client_id, v_ids, round(v_total, 2), btrim(p_intro), p_file_id, auth.uid())
  returning id into v_id;

  insert into public.ro_events (repair_order_id, label, actor_id)
  select distinct iro.repair_order_id, 'Mise en demeure préparée pour la facture ' || i.number, auth.uid()
  from public.invoices i join public.invoice_repair_orders iro on iro.invoice_id = i.id
  where i.id = any (v_ids);
  return v_id;
end;
$$;
revoke execute on function public.create_formal_notice(uuid, uuid[], text, uuid) from public, anon;
grant execute on function public.create_formal_notice(uuid, uuid[], text, uuid) to authenticated;

-- Lettre partie en recommandé (numéro facultatif)
create function public.mark_formal_notice_sent(p_id uuid, p_registered_number text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_notice public.formal_notices;
begin
  if not public.is_office() then
    raise exception 'Accès refusé : mise en demeure réservée au bureau' using errcode = '42501';
  end if;
  update public.formal_notices
     set sent_at = now(), sent_by = auth.uid(),
         registered_number = nullif(btrim(coalesce(p_registered_number, '')), '')
   where id = p_id and sent_at is null
  returning * into v_notice;
  if v_notice.id is null then
    raise exception 'Lettre introuvable ou déjà notée envoyée' using errcode = 'P0002';
  end if;

  insert into public.ro_events (repair_order_id, label, actor_id)
  select distinct iro.repair_order_id,
         'Mise en demeure envoyée en recommandé pour la facture ' || i.number
           || coalesce(' (n° ' || v_notice.registered_number || ')', ''),
         auth.uid()
  from public.invoices i join public.invoice_repair_orders iro on iro.invoice_id = i.id
  where i.id = any (v_notice.invoice_ids);
end;
$$;
revoke execute on function public.mark_formal_notice_sent(uuid, text) from public, anon;
grant execute on function public.mark_formal_notice_sent(uuid, text) to authenticated;
