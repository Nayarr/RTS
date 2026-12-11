-- =============================================================================
-- Autres e-mails de contact du client : liste contrôlée, visible dans la fiche, contacts « en copie
-- des factures et relances » ajoutés aux relances automatiques
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

select lives_ok(
  $$ update public.clients
        set other_emails = '[{"label": "Comptabilité", "email": "Compta2@Dupont.fr", "billing_copy": true},
                             {"label": "Chef d''atelier", "email": "atelier@dupont.fr", "billing_copy": false},
                             {"label": "Doublon du principal", "email": "compta@dupont.fr", "billing_copy": true},
                             {"label": "Compta bis", "email": "compta2@dupont.fr", "billing_copy": true}]'
      where id = '20000000-0000-0000-0000-000000000001' $$,
  'Le bureau enregistre les autres e-mails du client');
select throws_ok(
  $$ update public.clients set other_emails = '[{"label": "Compta", "email": "compta@", "billing_copy": true}]'
      where id = '20000000-0000-0000-0000-000000000002' $$,
  '23514', null, 'Adresse invalide refusée');
select throws_ok(
  $$ update public.clients set other_emails = '[{"label": " ", "email": "a@b.fr", "billing_copy": false}]'
      where id = '20000000-0000-0000-0000-000000000002' $$,
  '23514', null, 'Libellé obligatoire');
select throws_ok(
  $$ update public.clients set other_emails = '[{"label": "Compta", "email": "a@b.fr"}]'
      where id = '20000000-0000-0000-0000-000000000002' $$,
  '23514', null, 'Case « en copie » obligatoire');
select throws_ok(
  $$ update public.clients set other_emails = (
       select jsonb_agg(jsonb_build_object('label', 'Contact ' || n, 'email', 'c' || n || '@b.fr', 'billing_copy', false))
       from generate_series(1, 6) n)
      where id = '20000000-0000-0000-0000-000000000002' $$,
  '23514', null, '5 autres e-mails au plus');

select is((select jsonb_array_length(other_emails) from public.v_clients_overview
            where id = '20000000-0000-0000-0000-000000000001'),
          4, 'La fiche client (vue des clients) donne les autres e-mails');

select throws_ok($$ select public.client_billing_copies('20000000-0000-0000-0000-000000000001') $$,
                 '42501', null, 'Liste des copies réservée au serveur');

reset role;
select is(public.client_billing_copies('20000000-0000-0000-0000-000000000001'), '["compta2@dupont.fr"]'::jsonb,
          'Copies des factures : contacts cochés, sans doublon ni l''e-mail principal');

-- ---------------------------------------------------------------- Relances automatiques
set local session_replication_role = replica;
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('80000000-0000-0000-0000-000000000184', 'F90184', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '10 days', :'today'::date - 10, 100, 20, 120);
set local session_replication_role = origin;

select public.prepare_overdue_reminders() as batch \gset
select is((select x -> 'cc' from jsonb_array_elements(:'batch'::jsonb) x where x ->> 'client_name' = 'Transports Dupont'),
          '["compta2@dupont.fr"]'::jsonb, 'La relance part aussi aux contacts en copie des factures et relances');
select ok((select coalesce(bool_and(x -> 'cc' = '[]'::jsonb), true) from jsonb_array_elements(:'batch'::jsonb) x
            where x ->> 'client_name' <> 'Transports Dupont'),
          'Client sans contact en copie : relance au seul e-mail principal');

select * from finish();
rollback;
