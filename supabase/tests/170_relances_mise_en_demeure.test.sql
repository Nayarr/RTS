-- =============================================================================
-- Relances en trois tons (textes réglables), notification après la 3e relance,
-- lettres de mise en demeure (création, envoi en recommandé, droits)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset

set local session_replication_role = replica;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000001f0', 'comptable.170@test.fr');
-- Compte comptable (colonne roles présente ou non selon les migrations déjà fusionnées)
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'roles') then
    execute $sql$insert into public.profiles (id, email, full_name, role, roles)
      values ('00000000-0000-0000-0000-0000000001f0', 'comptable.170@test.fr', 'Comptable', 'accountant',
              array['accountant']::public.app_role[])$sql$;
  else
    insert into public.profiles (id, email, full_name, role)
    values ('00000000-0000-0000-0000-0000000001f0', 'comptable.170@test.fr', 'Comptable', 'accountant');
  end if;
end;
$$;
insert into public.clients (id, name, email, account_type) values
  ('20000000-0000-0000-0000-000000000170', 'Transports Mise en Demeure 170', 'compta@morel.fr', 'comptant');
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work) values
  ('53000000-0000-0000-0000-000000000170', 'OR93170', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000170', 'pl', 'Vidange');
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  -- 3 relances automatiques, échue il y a 30 jours
  ('83000000-0000-0000-0000-000000000171', 'F93171', 'issued', '20000000-0000-0000-0000-000000000170', 'Transports Mise en Demeure 170',
   now() - interval '60 days', :'today'::date - 30, 100, 20, 120),
  -- 2 relances, la dernière il y a 7 jours : 3e relance aujourd'hui
  ('83000000-0000-0000-0000-000000000172', 'F93172', 'issued', '20000000-0000-0000-0000-000000000170', 'Transports Mise en Demeure 170',
   now() - interval '40 days', :'today'::date - 20, 50, 10, 60),
  -- Pas encore échue
  ('83000000-0000-0000-0000-000000000173', 'F93173', 'issued', '20000000-0000-0000-0000-000000000170', 'Transports Mise en Demeure 170',
   now(), :'today'::date + 30, 50, 10, 60),
  -- Autre client
  ('83000000-0000-0000-0000-000000000174', 'F93174', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '60 days', :'today'::date - 30, 50, 10, 60);
insert into public.invoice_repair_orders (invoice_id, repair_order_id)
values ('83000000-0000-0000-0000-000000000171', '53000000-0000-0000-0000-000000000170');
insert into public.invoice_reminders (invoice_id, auto_level, sent_at) values
  ('83000000-0000-0000-0000-000000000171', 1, now() - interval '28 days'),
  ('83000000-0000-0000-0000-000000000171', 2, now() - interval '21 days'),
  ('83000000-0000-0000-0000-000000000171', 3, now() - interval '14 days'),
  ('83000000-0000-0000-0000-000000000172', 1, now() - interval '14 days'),
  ('83000000-0000-0000-0000-000000000172', 2, now() - interval '7 days');
set local session_replication_role = origin;

-- ---------------------------------------------------------------- Textes réglables
select ok((select overdue_reminder_text_3 like '%mise en demeure%' and overdue_reminder_text_3 like '%40 €%'
             and overdue_reminder_text_3 like '%L441-10%'
           from public.company_settings),
          '3e relance par défaut : mise en demeure, article L441-10, indemnité de 40 €');
select ok((select overdue_reminder_text_2 like '%8 jours%' from public.company_settings),
          '2e relance par défaut : paiement sous 8 jours');
select throws_ok($$ update public.company_settings set overdue_reminder_text_1 = '' $$, '23514', null,
                 'Texte de relance vide refusé');

-- ---------------------------------------------------------------- Lundi : 3e relance et notification
select public.prepare_overdue_reminders() as batch \gset
select results_eq(
  format($$ select (x ->> 'level')::int, jsonb_array_length(x -> 'invoices')
            from jsonb_array_elements(%L::jsonb) x where x ->> 'client_name' = 'Transports Mise en Demeure 170' $$, :'batch'),
  $$ values (3, 1) $$,
  'Morel : seule la facture à 2 relances part, au niveau 3 ; celle à 3 relances ne reçoit plus d''e-mail');
select results_eq(
  $$ select type, title from public.notifications
     where dedupe_key = 'overdue-call-83000000-0000-0000-0000-000000000171' $$,
  $$ values ('overdue_formal_notice'::text, '3 relances sans paiement : Transports Mise en Demeure 170'::text) $$,
  'Après la 3e relance impayée : la direction est prévenue');
select ok((select body like '%mise en demeure à préparer%' and link = '/factures/83000000-0000-0000-0000-000000000171'
           from public.notifications where dedupe_key = 'overdue-call-83000000-0000-0000-0000-000000000171'),
          'Notification : mise en demeure à préparer, lien vers la facture');

-- ---------------------------------------------------------------- Lettre de mise en demeure
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select public.create_formal_notice('20000000-0000-0000-0000-000000000170',
  array['83000000-0000-0000-0000-000000000172', '83000000-0000-0000-0000-000000000171']::uuid[],
  '  Madame, Monsieur,  ', null) as notice \gset
select results_eq(
  format($$ select invoice_ids, total_due, intro, created_by, sent_at from public.formal_notices where id = %L $$, :'notice'),
  $$ values (array['83000000-0000-0000-0000-000000000171', '83000000-0000-0000-0000-000000000172']::uuid[],
             180.00::numeric, 'Madame, Monsieur,'::text, '00000000-0000-0000-0000-0000000000e1'::uuid, null::timestamptz) $$,
  'Lettre : factures de la plus ancienne à la plus récente, total dû, texte nettoyé, auteur');
select is(
  (select label from public.ro_events where repair_order_id = '53000000-0000-0000-0000-000000000170'
   and label like 'Mise en demeure%' order by created_at desc limit 1),
  'Mise en demeure préparée pour la facture F93171', 'Historique de l''OR : lettre préparée');

select throws_ok(
  $$ select public.create_formal_notice('20000000-0000-0000-0000-000000000170',
       array['83000000-0000-0000-0000-000000000174']::uuid[], 'Texte', null) $$,
  'P0001', null, 'Facture d''un autre client refusée');
select throws_ok(
  $$ select public.create_formal_notice('20000000-0000-0000-0000-000000000170',
       array['83000000-0000-0000-0000-000000000171']::uuid[], '   ', null) $$,
  'P0001', null, 'Texte vide refusé');

select public.mark_formal_notice_sent(:'notice', ' 1A 234 567 8901 2 ');
select results_eq(
  format($$ select registered_number, sent_by, sent_at is not null from public.formal_notices where id = %L $$, :'notice'),
  $$ values ('1A 234 567 8901 2'::text, '00000000-0000-0000-0000-0000000000e1'::uuid, true) $$,
  'Envoyée en recommandé : numéro, auteur, date');
select throws_ok(format($$ select public.mark_formal_notice_sent(%L, null) $$, :'notice'), 'P0002', null,
                 'Une lettre ne se marque envoyée qu''une fois');
select is(
  (select label from public.ro_events where repair_order_id = '53000000-0000-0000-0000-000000000170'
   and label like 'Mise en demeure envoyée%' limit 1),
  'Mise en demeure envoyée en recommandé pour la facture F93171 (n° 1A 234 567 8901 2)',
  'Historique de l''OR : envoi en recommandé');

-- ---------------------------------------------------------------- Droits
select pg_temp.act_as('00000000-0000-0000-0000-0000000001f0');  -- comptable
select is((select count(*) from public.formal_notices where client_id = '20000000-0000-0000-0000-000000000170'),
          1::bigint, 'Le comptable consulte les lettres');
select throws_ok(
  $$ select public.create_formal_notice('20000000-0000-0000-0000-000000000170',
       array['83000000-0000-0000-0000-000000000172']::uuid[], 'Texte', null) $$,
  '42501', null, 'Le comptable ne prépare pas de mise en demeure');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicien
select is((select count(*) from public.formal_notices), 0::bigint, 'Le technicien ne voit pas les lettres');
select throws_ok(
  $$ insert into public.formal_notices (client_id, invoice_ids, total_due, intro)
     values ('20000000-0000-0000-0000-000000000170', array['83000000-0000-0000-0000-000000000172']::uuid[], 60, 'x') $$,
  '42501', null, 'Pas d''écriture directe dans la table');

select * from finish();
rollback;
