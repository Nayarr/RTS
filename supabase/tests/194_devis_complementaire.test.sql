-- =============================================================================
-- Devis complémentaire : travail en plus sur un OR commencé, OR en pause, réponse ligne par ligne,
-- lignes acceptées ajoutées au même OR, refus mentionnés sur la facture
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

\ir helpers/fixtures.psql

-- Devis d'origine accepté, OR créé depuis ce devis, en cours chez Alice
insert into public.quotes (id, client_id, vehicle_id, vehicle_type, status, number, accepted_at)
values ('70000000-0000-0000-0000-000000000190', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl', 'accepted', 'DV09990', now() - interval '1 day');
insert into public.repair_orders (id, vehicle_id, client_id, requested_work, technician_id, mileage, status, origin_quote_id)
values ('50000000-0000-0000-0000-000000000190', '30000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', 'Freins avant', '10000000-0000-0000-0000-0000000000a1', 1000,
        'in_progress', '70000000-0000-0000-0000-000000000190');
insert into public.time_entries (repair_order_id, technician_id, started_at)
values ('50000000-0000-0000-0000-000000000190', '10000000-0000-0000-0000-0000000000a1', now() - interval '2 hours');
-- OR sans devis
insert into public.repair_orders (id, vehicle_id, client_id, requested_work, technician_id, status)
values ('50000000-0000-0000-0000-000000000191', '30000000-0000-0000-0000-000000000003',
        '20000000-0000-0000-0000-000000000002', 'Vidange', '10000000-0000-0000-0000-0000000000a1', 'in_progress');

select pg_temp.fake_file('ro_photo') as photo \gset

-- ------------------------------------------------------------ Le technicien signale le travail en plus
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours) values
  ('60000000-0000-0000-0000-00000000190a', '50000000-0000-0000-0000-000000000190', 'planned', 0, 'labor',
   'Flexible de frein AR gauche fissuré, à remplacer', 1),
  ('60000000-0000-0000-0000-00000000191a', '50000000-0000-0000-0000-000000000191', 'planned', 0, 'labor',
   'Courroie usée', 1);
insert into public.ro_photos (repair_order_id, file_id, label)
values ('50000000-0000-0000-0000-000000000190', :'photo', 'Travail en plus');

select throws_ok($$ select public.request_client_approval('60000000-0000-0000-0000-00000000190a', null) $$,
                 'P0001', null, 'Photo obligatoire pour demander l''accord');
select throws_ok($$ select public.request_client_approval('60000000-0000-0000-0000-00000000191a', gen_random_uuid()) $$,
                 'P0001', null, 'OR sans devis : pas de devis complémentaire');
select lives_ok(format($$ select public.request_client_approval('60000000-0000-0000-0000-00000000190a', %L) $$, :'photo'),
                'Demande d''accord avec la photo');
reset role;

select isnt((select awaiting_approval_since from public.repair_orders where id = '50000000-0000-0000-0000-000000000190'),
            null, 'OR en pause');
select is((select count(*)::int from public.time_entries
           where repair_order_id = '50000000-0000-0000-0000-000000000190' and ended_at is null), 0,
          'Chrono arrêté');
select is((select count(*)::int from public.notifications
           where type = 'client_approval_request' and repair_order_id = '50000000-0000-0000-0000-000000000190'), 2,
          'Direction et réception prévenues');
select ok(exists (select 1 from public.ro_events where repair_order_id = '50000000-0000-0000-0000-000000000190'
                  and label like 'Travail en plus signalé : Flexible de frein AR gauche%'),
          'Historique de l''OR : travail en plus signalé');

-- ------------------------------------------------------------ OR en pause : le technicien ne peut plus rien saisir
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$ select public.start_timer('50000000-0000-0000-0000-000000000190') $$,
                 '42501', 'OR en pause : en attente de l''accord du client pour le travail en plus.',
                 'Badgeage refusé pendant la pause');
select throws_ok($$ insert into public.ro_lines (repair_order_id, kind, line_type, description)
                    values ('50000000-0000-0000-0000-000000000190', 'done', 'labor', 'Autre') $$,
                 '42501', null, 'Ajout de tâche refusé pendant la pause');
update public.ro_lines set estimated_hours = 3 where id = '60000000-0000-0000-0000-00000000190a';
select is((select estimated_hours from public.ro_lines where id = '60000000-0000-0000-0000-00000000190a'),
          1::numeric(5,2), 'Modification d''une tâche refusée pendant la pause');
select throws_ok($$ select public.complete_repair_order('50000000-0000-0000-0000-000000000190', false) $$,
                 '42501', null, 'Fin de l''OR refusée pendant la pause');
reset role;

-- ------------------------------------------------------------ Le bureau prépare le devis complémentaire
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.create_complementary_quote('50000000-0000-0000-0000-000000000190') as cq \gset
select is((select parent_quote_id from public.quotes where id = :'cq'), '70000000-0000-0000-0000-000000000190'::uuid,
          'Devis complémentaire rattaché au devis d''origine');
select is(public.create_complementary_quote('50000000-0000-0000-0000-000000000190'), :'cq'::uuid,
          'Devis pas encore répondu : repris, pas de doublon');
select results_eq(format($$ select line_type::text, description, quantity, source_ro_line_id from public.quote_lines where quote_id = %L $$, :'cq'),
                  $$ values ('labor', 'Flexible de frein AR gauche fissuré, à remplacer', 1::numeric(10,2),
                             '60000000-0000-0000-0000-00000000190a'::uuid) $$,
                  'Seul le travail en plus est au devis, au temps estimé');
insert into public.quote_lines (id, quote_id, section, position, line_type, description, unit_price, quantity, vat_rate)
values ('80000000-0000-0000-0000-00000000190b', :'cq', 'planned', 2, 'part', 'Flexible de frein AR', 46, 1, 20);
select is(public.assign_quote_number(:'cq', true), 'DV09990-1', 'Numéro : devis d''origine suivi de -1');

select throws_ok(format($$ select public.create_repair_order_from_quote(%L) $$, :'cq'),
                 'P0001', null, 'Un devis complémentaire ne crée pas d''OR');
select throws_ok(format($$ select public.record_complementary_response(%L, 'phone', 'M. Dupont', now(), '{}'::jsonb) $$, :'cq'),
                 '22023', 'Indique la réponse du client pour chaque ligne', 'Réponse exigée pour chaque ligne');
select throws_ok(format($$ select public.record_complementary_response(%L, 'phone', ' ', now(), '{}'::jsonb) $$, :'cq'),
                 '22023', 'Indique qui a répondu', 'Interlocuteur obligatoire');
reset role;

-- ------------------------------------------------------------ Réponse au téléphone : main d'œuvre acceptée, pièce refusée
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select id as labor_line from public.quote_lines where quote_id = :'cq' and line_type = 'labor' \gset
select lives_ok(format($$ select public.record_complementary_response(%L, 'phone', 'M. Dupont', now() - interval '5 minutes',
                         jsonb_build_object(%L, 'accepted', '80000000-0000-0000-0000-00000000190b', 'refused')) $$,
                       :'cq', :'labor_line'),
                'Réponse enregistrée ligne par ligne');
reset role;

select results_eq(format($$ select status::text, response_channel, responded_by_name, accepted_by_name from public.quotes where id = %L $$, :'cq'),
                  $$ values ('accepted', 'phone', 'M. Dupont', 'M. Dupont') $$,
                  'Accord tracé : moyen, interlocuteur');
select results_eq($$ select kind::text, billed_hours, estimated_hours, approval_requested_at from public.ro_lines
                     where id = '60000000-0000-0000-0000-00000000190a' $$,
                  $$ values ('done', 1::numeric(6,2), null::numeric(5,2), null::timestamptz) $$,
                  'Travail accepté : dans les travaux effectués, facturé au devis, temps réel à saisir');
select is((select count(*)::int from public.ro_lines where repair_order_id = '50000000-0000-0000-0000-000000000190'
           and line_type = 'part'), 0, 'Pièce refusée : pas ajoutée à l''OR');
select is((select awaiting_approval_since from public.repair_orders where id = '50000000-0000-0000-0000-000000000190'),
          null, 'Réponse reçue : l''OR sort de pause');
select is((select count(*)::int from public.notifications
           where type = 'client_approval_answer' and recipient_profile_id = '00000000-0000-0000-0000-0000000000a1'), 1,
          'Technicien prévenu');
select is((select description from public.v_refused_work where quote_id = :'cq'), 'Flexible de frein AR',
          'Travaux refusés : la pièce refusée');
select matches(public.refused_work_mention('50000000-0000-0000-0000-000000000190'),
               '^Travaux conseillés et refusés par le client : Flexible de frein AR \(devis DV09990-1, .*, M\. Dupont par téléphone\)$',
               'Mention des travaux refusés');

-- Le technicien peut reprendre
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
update public.ro_lines set estimated_hours = 1.5 where id = '60000000-0000-0000-0000-00000000190a';
select is((select estimated_hours from public.ro_lines where id = '60000000-0000-0000-0000-00000000190a'),
          1.5::numeric(5,2), 'Après la réponse : le technicien saisit son temps réel');
reset role;

-- Facture : la mention s'imprime sous les travaux
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000000190'::uuid]) as inv \gset
select ok(exists (select 1 from public.invoice_lines where invoice_id = :'inv' and line_type = 'text'
                  and description like 'Travaux conseillés et refusés par le client : Flexible de frein AR%'),
          'Facture : mention des travaux refusés');
reset role;

-- ------------------------------------------------------------ Refus complet puis « Reprendre sans ce travail »
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours)
values ('60000000-0000-0000-0000-00000000190c', '50000000-0000-0000-0000-000000000190', 'planned', 1, 'labor',
        'Silentbloc de barre', 2);
select public.request_client_approval('60000000-0000-0000-0000-00000000190c', :'photo');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.create_complementary_quote('50000000-0000-0000-0000-000000000190') as cq2 \gset
select public.set_quote_response(:'cq2', 'refused');
reset role;
select is((select count(*)::int from public.ro_lines where id = '60000000-0000-0000-0000-00000000190c'), 0,
          'Refus : le travail est retiré des « à prévoir »');
select is((select number from public.quotes where id = :'cq2'), 'DV09990-2', 'Deuxième devis complémentaire : -2');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description)
values ('60000000-0000-0000-0000-00000000190d', '50000000-0000-0000-0000-000000000190', 'planned', 2, 'labor', 'Rotule');
select public.request_client_approval('60000000-0000-0000-0000-00000000190d', :'photo');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.resume_without_client_approval('50000000-0000-0000-0000-000000000190');
reset role;
select results_eq($$ select r.awaiting_approval_since, l.kind::text, l.approval_requested_at
                     from public.repair_orders r join public.ro_lines l on l.repair_order_id = r.id
                     where l.id = '60000000-0000-0000-0000-00000000190d' $$,
                  $$ values (null::timestamptz, 'planned', null::timestamptz) $$,
                  'Repris sans ce travail : fin de pause, le travail reste à prévoir');

select * from finish();
rollback;
