-- =============================================================================
-- Devis abandonné : raison obligatoire, tout est gardé, plus compté nulle part
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(68);

\ir helpers/fixtures.psql

-- Devis libre accepté : une main d'œuvre et une pièce
create function pg_temp.accepted_quote()
returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  select id into v_id from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl');
  insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
  values (v_id, 'planned', 1, 'labor', 'Freins', 2, 90, 20), (v_id, 'planned', 2, 'part', 'Capteur', 1, 500, 20);
  perform public.set_quote_response(v_id, 'accepted');
  return v_id;
end;
$$;
grant execute on function pg_temp.accepted_quote() to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

-- ------------------------------------------------------------ Devis accepté sans OR
select pg_temp.accepted_quote() as q1 \gset
select accepted_at as q1_accepted, number as q1_number from public.quotes where id = :'q1' \gset
select (public.office_dashboard() ->> 'quotes_to_convert')::int as to_convert \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select (public.monthly_report(current_date) #>> '{figures,quotes_accepted}')::int as accepted_month \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');

select throws_ok(format($$ delete from public.quotes where id = %L $$, :'q1'), '42501',
                 'Un devis numéroté ou envoyé ne peut pas être supprimé : abandonne-le', 'Devis accepté : jamais supprimé');
select throws_ok(format($$ select public.abandon_quote(%L, null) $$, :'q1'), '22023', 'Indique la raison de l''abandon',
                 'Sans raison : refusé');
select throws_ok(format($$ select public.abandon_quote(%L, E' \n\t ') $$, :'q1'), '22023', 'Indique la raison de l''abandon',
                 'Raison vide : refusée');
select throws_ok(format($$ select public.abandon_quote(%L, repeat('a', 501)) $$, :'q1'), '22023', null, 'Raison trop longue : refusée');
select throws_ok($$ select public.abandon_quote(gen_random_uuid(), 'Test') $$, 'P0002', null, 'Devis introuvable');
select lives_ok(format($$ select public.abandon_quote(%L, '  Camion vendu ') $$, :'q1'), 'Réception : abandon d''un devis accepté');
select results_eq(
  format($$ select status::text, number, accepted_at, abandoned_at is not null, abandoned_by, abandon_reason,
                   abandoned_by_name, total_ht > 0
            from public.v_quotes_overview where id = %L $$, :'q1'),
  format($$ values ('accepted', %L, %L::timestamptz, true, '00000000-0000-0000-0000-0000000000e1'::uuid, 'Camion vendu',
                    'Réception', true) $$, :'q1_number', :'q1_accepted'),
  'Accord, numéro et lignes gardés ; auteur, date et raison exposés');
select throws_ok(format($$ select public.abandon_quote(%L, 'Encore') $$, :'q1'), 'P0001', 'Ce devis est déjà abandonné',
                 'Pas d''abandon en double');
select is((public.office_dashboard() ->> 'quotes_to_convert')::int, :to_convert - 1, 'Tableau de bord : plus à transformer');
select is((select x ->> 'abandoned_at' is not null from jsonb_array_elements(public.global_search(:'q1_number') -> 'quotes') x),
          true, 'Recherche : toujours trouvé, marqué abandonné');

-- Plus rien ne bouge
select throws_ok(format($$ delete from public.quotes where id = %L $$, :'q1'), '42501', null, 'Abandonné : pas supprimable');
select throws_ok(format($$ select public.create_repair_order_from_quote(%L) $$, :'q1'), 'P0001',
                 'Devis abandonné : aucun OR ne peut en être créé', 'Pas d''OR depuis un devis abandonné');
select throws_ok(format($$ select public.share_quote(%L) $$, :'q1'), 'P0001',
                 'Devis abandonné : il ne peut plus être modifié ni envoyé', 'Pas d''envoi');
select throws_ok(format($$ select public.request_quote_signature(%L) $$, :'q1'), 'P0001',
                 'Devis abandonné : il ne peut plus être signé', 'Pas de signature sur la borne');
select throws_ok(format($$ update public.quote_lines set unit_price = 1 where quote_id = %L $$, :'q1'), '42501',
                 'Devis abandonné : il ne peut plus être modifié', 'Lignes figées');
select lives_ok(format($$ update public.quotes set notes = 'Rappeler en mars' where id = %L $$, :'q1'), 'Notes encore modifiables');
select isnt(public.duplicate_quote(:'q1'), null, 'Un devis abandonné se duplique en brouillon');

-- Écriture directe
select id as draft from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
select throws_ok(format($$ update public.quotes set abandoned_at = now(), abandon_reason = 'x' where id = %L $$, :'draft'),
                 '42501', null, 'API : abandon direct refusé');
select throws_ok(format($$ update public.quotes set abandon_reason = 'Autre' where id = %L $$, :'q1'), 'P0001', null,
                 'API : raison non modifiable');
select throws_ok(format($$ update public.quotes set abandoned_at = null, abandoned_by = null, abandon_reason = null where id = %L $$, :'q1'),
                 '42501', null, 'API : reprise directe refusée');
select throws_ok($$ insert into public.quotes (client_id, abandoned_at, abandon_reason)
                    values ('20000000-0000-0000-0000-000000000001', now(), 'x') $$, '42501', null, 'API : création abandonnée refusée');
select throws_ok(format($$ select public.abandon_quote(%L, 'Test') $$, :'draft'), 'P0001', 'Brouillon sans numéro : supprime-le',
                 'Brouillon jamais numéroté : se supprime');
select public.assign_quote_number(:'draft');
select lives_ok(format($$ select public.abandon_quote(%L, 'Erreur de client') $$, :'draft'), 'Brouillon numéroté : s''abandonne');

-- Droits
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok(format($$ select public.abandon_quote(%L, 'Test') $$, :'q1'), '42501', null, 'Technicien : abandon refusé');
select pg_temp.act_as_anon();
select throws_ok(format($$ select public.abandon_quote(%L, 'Test') $$, :'q1'), '42501', null, 'Visiteur : abandon refusé');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok(format($$ select public.restore_quote(%L) $$, :'q1'), '42501', null, 'Réception : reprise refusée');

-- Reprise par la direction
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((public.monthly_report(current_date) #>> '{figures,quotes_accepted}')::int, :accepted_month - 1,
          'Rapport mensuel : plus compté comme accepté');
select lives_ok(format($$ select public.restore_quote(%L) $$, :'q1'), 'Direction : abandon annulé');
select results_eq(
  format($$ select status::text, accepted_at, abandoned_at, abandoned_by, abandon_reason from public.quotes where id = %L $$, :'q1'),
  format($$ values ('accepted', %L::timestamptz, null::timestamptz, null::uuid, null::text) $$, :'q1_accepted'),
  'Le devis retrouve son état d''avant');
select throws_ok(format($$ select public.restore_quote(%L) $$, :'q1'), 'P0001', 'Ce devis n''est pas abandonné', 'Rien à reprendre');

-- ------------------------------------------------------------ OR créé depuis le devis
select public.create_repair_order_from_quote(:'q1') as r1 \gset
select throws_like(format($$ select public.abandon_quote(%L, 'Test') $$, :'q1'), '%réalise ce devis : supprime d''abord cet OR%',
                   'OR en cours : abandon refusé');
select public.build_invoice_draft(array[:'r1']::uuid[]) as i1 \gset
select throws_like(format($$ select public.abandon_quote(%L, 'Test') $$, :'q1'), '%supprime d''abord son brouillon de facture%',
                   'Brouillon de facture : abandon refusé');
reset role;
update public.ro_lines set order_status = 'received' where repair_order_id = :'r1' and line_type = 'part';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.issue_invoice(:'i1');
select throws_like(format($$ select public.abandon_quote(%L, 'Test') $$, :'q1'), 'Devis déjà facturé%avoir du montant total%',
                   'Devis facturé : abandon refusé');
insert into public.credit_notes (invoice_id, reason, amount_ht, vat_rate)
select id, 'Annulation', total_ht, 20 from public.invoices where id = :'i1';
select lives_ok(format($$ select public.abandon_quote(%L, 'Annulé après avoir') $$, :'q1'), 'Facture annulée par avoir : abandon possible');
select is((select count(*)::int from public.ro_events where repair_order_id = :'r1' and label like 'Devis % abandonné : Annulé après avoir'
           and actor_id = '00000000-0000-0000-0000-0000000000d1'), 1, 'Abandon noté dans l''historique de l''OR');

-- OR supprimé : le devis peut être abandonné
select pg_temp.accepted_quote() as q2 \gset
select public.create_repair_order_from_quote(:'q2') as r2 \gset
delete from public.repair_orders where id = :'r2';
select lives_ok(format($$ select public.abandon_quote(%L, 'Client parti') $$, :'q2'), 'OR supprimé : abandon possible');

-- ------------------------------------------------------------ Devis envoyé : lien public et borne
select public.reset_client_portal('20000000-0000-0000-0000-000000000001') as portal \gset
select id as q3 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
values (:'q3', 'planned', 1, 'labor', 'Embrayage', 5, 90, 20);
select public.share_quote(:'q3') as token \gset
select public.request_quote_signature(:'q3');
select (public.office_dashboard() ->> 'quotes_awaiting_response')::int as awaiting \gset
select public.abandon_quote(:'q3', 'Prix à revoir');
select is((public.office_dashboard() ->> 'quotes_awaiting_response')::int, :awaiting - 1, 'Tableau de bord : plus en attente de réponse');
reset role;
select is((select string_agg(distinct status::text, ',') from public.signature_requests where quote_id = :'q3'), 'cancelled',
          'Demande de signature annulée');
select is(public.public_get_document(:'token') ->> 'status', 'abandoned', 'Lien public : affiché comme abandonné');
select ok(public.public_get_document(:'token')::text not like '%Prix à revoir%', 'Lien public : la raison reste interne');
select throws_ok(format($$ select public.public_respond_quote(%L, false, '') $$, :'token'), 'P0001',
                 'Ce devis a été annulé par l''atelier : contactez-le pour une nouvelle proposition', 'Lien public : refus impossible');
select throws_ok(format($$ select public.public_respond_quote(%L, true, 'Jean', gen_random_uuid()) $$, :'token'), 'P0001', null,
                 'Lien public : accord impossible');
select is((select jsonb_array_length(public.public_get_document(:'portal') -> 'quotes')), 0, 'Espace client : plus proposé');
select is((select count(*)::int from public.v_quotes_overview where id = :'q3' and status = 'sent' and abandoned_at is null), 0,
          'Plus dans les devis envoyés');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_ok(format($$ select public.set_quote_response(%L, 'accepted') $$, :'q3'), 'P0001', null, 'Réponse au bureau impossible');
select public.restore_quote(:'q3');
reset role;
select is((select status::text from public.open_quote_link(:'token')), 'sent', 'Repris : le lien accepte de nouveau une réponse');

-- ------------------------------------------------------------ Devis fait depuis un OR
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at)
values ('50000000-0000-0000-0000-000000002341', 'OR92341', '30000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'quote_pending', now() - interval '1 day');
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price, order_status, created_at)
values ('51000000-0000-0000-0000-000000002341', '50000000-0000-0000-0000-000000002341', 'done', 1, 'labor', 'Recherche de panne', 1, 1, 90, null, now() - interval '1 day'),
       ('51000000-0000-0000-0000-000000002342', '50000000-0000-0000-0000-000000002341', 'planned', 2, 'part', 'Disque', null, 1, 200, 'received', now() - interval '1 day');
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002341') as q4 \gset
update public.quote_lines set unit_price = 150 where quote_id = :'q4' and description = 'Disque';
update public.quote_lines set unit_price = 12 where quote_id = :'q4' and line_type = 'consumable';
select public.share_quote(:'q4');
select is((select quote_sent from public.v_repair_orders_overview where id = '50000000-0000-0000-0000-000000002341'), true,
          'Devis envoyé : signalé sur l''OR');
select public.abandon_quote(:'q4', 'À refaire');
select is((select quote_sent from public.v_repair_orders_overview where id = '50000000-0000-0000-0000-000000002341'), false,
          'Devis abandonné : l''OR n''attend plus de réponse');
select isnt(public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002341'), :'q4'::uuid,
            'Nouveau devis de l''OR : l''abandonné n''est pas repris');
select public.restore_quote(:'q4');
select public.set_quote_response(:'q4', 'accepted');
select isnt(public.pre_quote_work('50000000-0000-0000-0000-000000002341'), null, 'Accepté : travaux d''avant devis à régler');

select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002341']::uuid[]) as i4 \gset
select is((select unit_price from public.invoice_lines where invoice_id = :'i4' and description = 'Disque'), 150.00,
          'Pièce au prix du devis accepté');
select throws_like(format($$ select public.abandon_quote(%L, 'Test') $$, :'q4'), 'Un brouillon de facture reprend ce devis%',
                   'Pièce du devis au brouillon : abandon refusé');
delete from public.invoices where id = :'i4';
select lives_ok(format($$ select public.abandon_quote(%L, 'Trop cher') $$, :'q4'), 'Brouillon supprimé : abandon possible');
select is(public.pre_quote_work('50000000-0000-0000-0000-000000002341'), null, 'Abandonné : plus de travaux d''avant devis à régler');
reset role;
select is((select count(*)::int from public.accepted_quotes_billed_by('50000000-0000-0000-0000-000000002341')), 0,
          'Aucun devis accepté à facturer');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002341']::uuid[]) as i5 \gset
select is((select unit_price from public.invoice_lines where invoice_id = :'i5' and description = 'Disque'), 200.00,
          'Facture : prix de l''OR, plus celui du devis abandonné');
select is((select count(*)::int from public.invoice_lines where invoice_id = :'i5' and line_type = 'consumable' and unit_price = 12), 0,
          'Facture : fournitures du devis abandonné écartées');
select is_empty(format($$ select * from public.invoice_missing_quote_lines(%L) $$, :'i5'), 'Aucune ligne de devis manquante signalée');
select throws_like(format($$ select public.restore_quote(%L) $$, :'q4'), 'Les pièces ou travaux de ce devis ont été facturés%',
                   'Pièce facturée depuis : reprise refusée');
delete from public.invoices where id = :'i5';
select lives_ok($$ delete from public.ro_lines where id = '51000000-0000-0000-0000-000000002342' $$,
                'Ligne de l''OR reprise au devis abandonné : supprimable');
select is((select count(*)::int from public.quote_lines where quote_id = :'q4' and description = 'Disque'), 1,
          'La ligne du devis abandonné est gardée');

-- Autre devis accepté depuis pour le même OR
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002341') as q5 \gset
reset role;
update public.quotes set status = 'accepted', accepted_at = now() + interval '1 minute' where id = :'q5';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_like(format($$ select public.restore_quote(%L) $$, :'q4'), 'Le devis % a été accepté depuis pour le même OR%',
                   'Remplacé par un autre devis accepté : reprise refusée');

-- ------------------------------------------------------------ Devis complémentaire
select pg_temp.accepted_quote() as q6 \gset
select public.create_repair_order_from_quote(:'q6') as r6 \gset
reset role;
set local session_replication_role = replica;
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, quantity, approval_requested_at)
values (:'r6', 'planned', 50, 'labor', 'Durite', 1, 1, now());
update public.repair_orders set awaiting_approval_since = now() where id = :'r6';
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.create_complementary_quote(:'r6') as q7 \gset
select public.share_quote(:'q7');
select public.abandon_quote(:'q7', 'Mauvais chiffrage');
select is((select parent_quote_id from public.quotes where id = :'q7'), :'q6'::uuid, 'Complémentaire abandonné : lien au devis d''origine gardé');
select public.create_complementary_quote(:'r6') as q8 \gset
select isnt(:'q8'::uuid, :'q7'::uuid, 'Nouveau devis complémentaire possible');
select throws_ok(format($$ select public.restore_quote(%L) $$, :'q7'), 'P0001',
                 'Un autre devis complémentaire a été fait depuis pour cet OR', 'Complémentaire remplacé : reprise refusée');
select lives_ok(format($$ select public.resume_without_client_approval(%L) $$, :'r6'), 'L''OR sort de pause sans le devis abandonné');

-- ------------------------------------------------------------ Pneus réservés
reset role;
insert into public.parts (id, designation) values ('80000000-0000-0000-0000-000000002341', 'Pneu du test');
set local session_replication_role = replica;
insert into public.tires (id, part_id, line_id, brand_id, stock_qty)
values ('81000000-0000-0000-0000-000000002341', '80000000-0000-0000-0000-000000002341',
        '82000000-0000-0000-0000-000000002341', '83000000-0000-0000-0000-000000002341', 4);
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select id as q9 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate, part_id)
values (:'q9', 'planned', 1, 'part', 'Pneu', 2, 300, 20, '80000000-0000-0000-0000-000000002341');
select public.set_quote_response(:'q9', 'accepted');
select is((select reserved from public.tire_reserved_quantities() where tire_id = '81000000-0000-0000-0000-000000002341'), 2,
          'Devis accepté : pneus réservés');
select public.abandon_quote(:'q9', 'Client parti');
select is_empty($$ select * from public.tire_reserved_quantities() where tire_id = '81000000-0000-0000-0000-000000002341' $$,
                'Devis abandonné : pneus libérés');

select * from finish();
rollback;
