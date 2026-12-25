-- =============================================================================
-- Verrous : lignes et OR d'une facture émise, devis protégé, auteurs et dates posés par la base,
-- historiques en ajout seul, journal fiscal vérifié chaque nuit
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

\ir helpers/fixtures.psql

create temporary table t_ctx (key text primary key, id uuid);
grant all on t_ctx to authenticated;

-- ---------------------------------------------------------------- Facture émise : rien n'en sort
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
insert into t_ctx select 'ro', id from public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins');
insert into t_ctx select 'issued', public.build_invoice_draft(array[(select id from t_ctx where key = 'ro')]);
insert into public.invoice_lines (invoice_id, line_type, description, unit_price, quantity)
select id, 'part', 'Disque', 100, 1 from t_ctx where key = 'issued';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- facture sans OR : direction seule
insert into public.invoices (client_id) values ('20000000-0000-0000-0000-000000000001') returning id as draft \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select id as issued from t_ctx where key = 'issued' \gset
select id as ro from t_ctx where key = 'ro' \gset

-- Brouillon : une ligne peut encore changer de brouillon
insert into public.invoice_lines (invoice_id, line_type, description, unit_price, quantity)
values (:'draft', 'part', 'Vis', 1, 1) returning id as screw \gset
select lives_ok(format($$ update public.invoice_lines set invoice_id = %L where id = %L $$, :'issued', :'screw'),
                'Entre deux brouillons, une ligne se déplace');

select public.issue_invoice(:'issued');
select throws_ok(format($$ update public.invoice_lines set invoice_id = %L where invoice_id = %L $$, :'draft', :'issued'),
                 '42501', null, 'Facture émise : ses lignes ne partent pas sur une autre facture');
select throws_ok(format($$ update public.invoice_repair_orders set invoice_id = %L where invoice_id = %L $$, :'draft', :'issued'),
                 '42501', null, 'Facture émise : son OR reste rattaché');
select throws_ok(format($$ delete from public.invoice_lines where invoice_id = %L $$, :'issued'),
                 '42501', null, 'Facture émise : ses lignes ne se suppriment pas');
select throws_ok(format($$ insert into public.invoice_lines (invoice_id, description) values (%L, 'x') $$, :'issued'),
                 '42501', null, 'Facture émise : aucune ligne ajoutée');
select lives_ok(format($$ delete from public.invoices where id = %L $$, :'draft'), 'Un brouillon se supprime toujours');

-- ---------------------------------------------------------------- Devis : écriture directe limitée
select throws_ok($$ insert into public.quotes (client_id, status) values ('20000000-0000-0000-0000-000000000001', 'accepted') $$,
                 '42501', null, 'Un devis ne se crée pas déjà accepté');
insert into public.quotes (client_id, created_by)
values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1') returning id as quote \gset
select is((select created_by from public.quotes where id = :'quote'), '00000000-0000-0000-0000-0000000000e1',
          'Devis : créé au nom de celui qui l''écrit');
insert into public.quote_lines (quote_id, line_type, description, unit_price, quantity)
values (:'quote', 'part', 'Disque', 100, 1) returning id as line \gset
select is((select status::text from public.quotes where id = :'quote'), 'in_progress',
          'La première ligne passe toujours le devis en cours');
select lives_ok(format($$ update public.quotes set notes = 'Voir le chef' where id = %L $$, :'quote'), 'Les notes se modifient');
select throws_ok(format($$ update public.quotes set status = 'accepted' where id = %L $$, :'quote'),
                 '42501', null, 'Le statut ne se modifie pas directement');
select throws_ok(format($$ update public.quotes set number = 'D1' where id = %L $$, :'quote'),
                 '42501', null, 'Le numéro ne se modifie pas directement');
select throws_ok(format($$ update public.quotes set public_token = 'x' where id = %L $$, :'quote'),
                 '42501', null, 'Le lien ne se modifie pas directement');

-- Parcours du bureau : envoi, refus, réouverture, accord
select lives_ok(format($$ select public.share_quote(%L) $$, :'quote'), 'Envoi au client');
select throws_ok(format($$ delete from public.quotes where id = %L $$, :'quote'), '42501', null,
                 'Un devis envoyé ne se supprime pas');
select lives_ok(format($$ update public.quote_lines set unit_price = 110 where id = %L $$, :'line'),
                'Un devis envoyé se corrige encore');
select lives_ok(format($$ select public.set_quote_response(%L, 'refused') $$, :'quote'), 'Refus saisi au bureau');
select lives_ok(format($$ select public.set_quote_response(%L, 'in_progress') $$, :'quote'), 'Devis rouvert');
select lives_ok(format($$ select public.set_quote_response(%L, 'accepted') $$, :'quote'), 'Accord saisi au bureau');
select throws_ok(format($$ update public.quotes set status = 'draft' where id = %L $$, :'quote'),
                 '42501', null, 'Un devis accepté ne redevient pas un brouillon');
select throws_ok(format($$ update public.quotes set client_id = '20000000-0000-0000-0000-000000000002' where id = %L $$, :'quote'),
                 '42501', null, 'Un devis accepté garde son client');
insert into public.quotes (client_id) values ('20000000-0000-0000-0000-000000000001') returning id as other \gset
select throws_ok(format($$ update public.quote_lines set quote_id = %L where id = %L $$, :'other', :'line'),
                 '42501', null, 'Les lignes d''un devis accepté restent sur ce devis');
select lives_ok(format($$ delete from public.quotes where id = %L $$, :'other'), 'Un brouillon sans numéro se supprime');

-- ---------------------------------------------------------------- Auteur et date
insert into public.payments (invoice_id, amount_ttc, method, recorded_by, created_at)
values (:'issued', 10, 'cash', '00000000-0000-0000-0000-0000000000d1', '2020-01-01') returning id as payment \gset
select is((select recorded_by from public.payments where id = :'payment'), '00000000-0000-0000-0000-0000000000e1',
          'Paiement : au nom de celui qui le saisit');
select ok((select created_at = now() from public.payments where id = :'payment'), 'Paiement : saisi maintenant');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, number, issued_at, created_by)
values (:'issued', 5, 20, '', '2020-01-01', '00000000-0000-0000-0000-0000000000d1') returning id as credit \gset
select is((select (issued_at, created_by)::text from public.credit_notes where id = :'credit'),
          (select (now(), '00000000-0000-0000-0000-0000000000e1'::uuid)::text), 'Avoir : daté du jour, au nom de son auteur');
select throws_ok(format($$ insert into public.ro_events (repair_order_id, label) values (%L, 'x') $$, :'ro'),
                 '42501', null, 'Historique de l''OR : écrit seulement par la base');

insert into public.client_messages (client_id, invoice_id, message_type, channel, sent_by, sent_at)
values ('20000000-0000-0000-0000-000000000001', :'issued', 'invoice_link', 'email',
        '00000000-0000-0000-0000-0000000000d1', '2020-01-01') returning id as message \gset
select is((select (sent_at, sent_by)::text from public.client_messages where id = :'message'),
          (select (now(), '00000000-0000-0000-0000-0000000000e1'::uuid)::text), 'Message : date et auteur posés par la base');
select throws_ok(format($$ delete from public.client_messages where id = %L $$, :'message'), '42501', null,
                 'Message : ne s''efface pas');
select lives_ok(format($$ select public.record_invoice_reminder(%L) $$, :'issued'), 'Relance enregistrée');
select throws_ok(format($$ delete from public.invoice_reminders where invoice_id = %L $$, :'issued'), '42501', null,
                 'Relance : ne s''efface pas');
select throws_ok(format($$ update public.invoice_reminders set sent_at = '2020-01-01' where invoice_id = %L $$, :'issued'),
                 '42501', null, 'Relance : ne se modifie pas');

-- ---------------------------------------------------------------- Verrou de la facture avant le reste dû
reset role;
select ok((select position('for update' in prosrc) > 0 from pg_proc where oid = 'public.payments_before_insert()'::regprocedure),
          'Paiement : la facture est verrouillée avant la lecture du reste dû');

-- ---------------------------------------------------------------- Vérification de nuit
select set_config('request.jwt.claims', '', true);
select ok(public.check_fiscal_journal(), 'Journal intact : aucune alerte');
select is((select count(*)::integer from public.notifications where type = 'fiscal_journal_alert'), 0, 'Pas de notification');
set local session_replication_role = replica;
update public.invoice_lines set description = 'Ligne retouchée' where invoice_id = :'issued';
set local session_replication_role = origin;
select ok(not public.check_fiscal_journal() and not public.check_fiscal_journal(), 'Document modifié : anomalie vue');
select is((select count(*)::integer from public.notifications
           where type = 'fiscal_journal_alert' and recipient_role = 'direction'), 1,
          'Direction prévenue une seule fois pour la même anomalie');
select is((select count(*)::integer from cron.job where jobname = 'rts-fiscal-check'), 1, 'Vérification planifiée chaque nuit');

select * from finish();
rollback;
