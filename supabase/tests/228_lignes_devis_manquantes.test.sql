-- =============================================================================
-- Brouillon de facture : lignes du devis accepté absentes, signalées et ajoutées au choix du bureau
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

\ir helpers/fixtures.psql

create function pg_temp.missing(p_invoice_id uuid)
returns table (label text, net_ht numeric, reason text)
language sql as $$
  select split_part(description, E'\n', 1), net_ht, reason from public.invoice_missing_quote_lines(p_invoice_id);
$$;
grant execute on function pg_temp.missing(uuid) to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

-- ------------------------------------------------------------ Devis libre, OR complet
select id as q1 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, discount_percent, vat_rate)
values (:'q1', 'planned', 1, 'labor', 'Serrage de la caisse', 2, 90, 0, 20),
       (:'q1', 'planned', 2, 'labor', E'Transport routier\nAller et retour', 1, 40, 10, 20),
       (:'q1', 'planned', 3, 'part', 'Capteur', 1, 500, 0, 20),
       (:'q1', 'planned', 4, 'text', 'Mention sans prix', 1, null, 0, 20);
select public.set_quote_response(:'q1', 'accepted');
select public.create_repair_order_from_quote(:'q1') as r1 \gset
select public.build_invoice_draft(array[:'r1']::uuid[]) as i0 \gset
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i0'), 'Devis repris en entier : rien à signaler');

-- Ligne retirée du brouillon par le bureau
delete from public.invoice_lines where invoice_id = :'i0' and description = 'Capteur';
select results_eq(format($$ select * from pg_temp.missing(%L) $$, :'i0'),
                  $$ values ('Capteur', 500.00::numeric, 'missing') $$, 'Ligne enlevée du brouillon : signalée');
select public.add_missing_quote_lines(:'i0', array(select quote_line_id from public.invoice_missing_quote_lines(:'i0')));
select is((select l.description from public.invoice_lines il join public.ro_lines l on l.id = il.source_ro_line_id
           where il.invoice_id = :'i0' and il.source_quote_line_id is not null), 'Capteur',
          'Ligne remise au brouillon : reliée à sa ligne de l''OR');
delete from public.invoices where id = :'i0';

-- ------------------------------------------------------------ Travail retiré de l'OR par le technicien
reset role;
set local session_replication_role = replica;
delete from public.ro_lines where repair_order_id = :'r1' and description like 'Transport routier%';
insert into public.ro_events (repair_order_id, label)
values (:'r1', 'Travail retiré par le technicien (non fait) : Transport routier');
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_invoice_draft(array[:'r1']::uuid[]) as i1 \gset
select is((select count(*)::int from public.invoice_lines where invoice_id = :'i1' and description like 'Transport routier%'), 0,
          'Travail retiré : pas facturé d''office');
select results_eq(format($$ select * from pg_temp.missing(%L) $$, :'i1'),
                  $$ values ('Transport routier', 36.00::numeric, 'removed') $$,
                  'Travail retiré par le technicien : signalé avec son montant');
select quote_line_id as l1 from public.invoice_missing_quote_lines(:'i1') \gset
select is(public.add_missing_quote_lines(:'i1', array[:'l1']::uuid[]), 1, 'Ajout au brouillon');
select results_eq(
  format($$ select description, unit_price, quantity, discount_percent, vat_rate, repair_order_id
            from public.invoice_lines where invoice_id = %L and source_quote_line_id = %L $$, :'i1', :'l1'),
  format($$ values (E'Transport routier\nAller et retour', 40.00::numeric, 1.00::numeric, 10.00::numeric, 20.00::numeric, %L::uuid) $$, :'r1'),
  'Ligne ajoutée aux conditions du devis, sous son OR');
select results_eq(
  format($$ select split_part(description, E'\n', 1) from public.invoice_lines
            where invoice_id = %L and line_type in ('labor', 'part') order by position $$, :'i1'),
  $$ values ('Serrage de la caisse'), ('Transport routier'), ('Capteur') $$,
  'Elle suit les travaux de l''OR, avant les pièces');
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i1'), 'Ligne ajoutée : plus signalée');
select throws_ok(format($$ select public.add_missing_quote_lines(%L, array[%L]::uuid[]) $$, :'i1', :'l1'), 'P0001', null,
                 'Pas d''ajout en double');
select lives_ok(format($$ update public.invoice_lines set discount_percent = 100 where source_quote_line_id = %L $$, :'l1'),
                'Ligne ajoutée modifiable : ristourne');
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i1'), 'Ligne offerte : pas signalée');

-- Facture émise : ni alerte ni ajout
select public.duplicate_invoice(:'i1') as copie \gset
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'copie'), 'Facture dupliquée : ses lignes sont reconnues');
delete from public.invoices where id = :'copie';
update public.ro_lines set order_status = 'received' where repair_order_id = :'r1' and line_type = 'part';
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'Facture émise avec la ligne ajoutée');
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i1'), 'Facture émise : aucune alerte');
select throws_ok(format($$ select public.add_missing_quote_lines(%L, array[%L]::uuid[]) $$, :'i1', :'l1'), 'P0001',
                 'Facture émise : elle ne se modifie plus', 'Facture émise : ajout refusé');

-- ------------------------------------------------------------ Devis fait depuis un OR
reset role;
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at)
values ('50000000-0000-0000-0000-000000002281', 'OR92281', '30000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'in_progress', now());
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price)
values ('50000000-0000-0000-0000-000000002281', 'done', 1, 'labor', 'Recherche de panne', 1, 1, 90);
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002281') as q2 \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
values (:'q2', 'planned', 50, 'package', 'Essai routier', 1, 45, 20);
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002281']::uuid[]) as i2 \gset
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i2'), 'Devis pas encore accepté : aucune alerte');
select public.set_quote_response(:'q2', 'accepted');
select results_eq(format($$ select * from pg_temp.missing(%L) $$, :'i2'),
                  $$ values ('Essai routier', 45.00::numeric, 'no_order') $$,
                  'Devis accepté sans OR pour ses travaux : signalé, sans les travaux déjà faits');
select throws_ok(
  format($$ select public.add_missing_quote_lines(%L, array(select quote_line_id from public.invoice_missing_quote_lines(%L))) $$,
         :'i2', :'i2'), 'P0001', null, 'Ajout refusé : le nouvel OR les facturera');
select public.create_repair_order_from_quote(:'q2') as r2 \gset
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i2'), 'OR créé : l''OR d''origine n''a plus rien à signaler');
select public.build_invoice_draft(array[:'r2']::uuid[]) as i3 \gset
select is_empty(format($$ select * from pg_temp.missing(%L) $$, :'i3'), 'Nouvel OR : le devis y est en entier');

-- ------------------------------------------------------------ Pneu du stock : réservé une fois, au devis puis au brouillon
reset role;
insert into public.parts (id, designation) values ('80000000-0000-0000-0000-000000002281', 'Pneu du test');
set local session_replication_role = replica;
insert into public.tires (id, part_id, line_id, brand_id, stock_qty)
values ('81000000-0000-0000-0000-000000002281', '80000000-0000-0000-0000-000000002281',
        '82000000-0000-0000-0000-000000002281', '83000000-0000-0000-0000-000000002281', 4);
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select id as q3 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate, part_id)
values (:'q3', 'planned', 1, 'part', 'Pneu', 2, 300, 20, '80000000-0000-0000-0000-000000002281');
select public.set_quote_response(:'q3', 'accepted');
select public.create_repair_order_from_quote(:'q3') as r3 \gset
reset role;
set local session_replication_role = replica;
delete from public.ro_lines where repair_order_id = :'r3';
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((select reserved from public.tire_reserved_quantities() where tire_id = '81000000-0000-0000-0000-000000002281'), 2,
          'Pneu du devis : réservé');
select public.build_invoice_draft(array[:'r3']::uuid[]) as i4 \gset
select public.add_missing_quote_lines(:'i4', array(select quote_line_id from public.invoice_missing_quote_lines(:'i4')));
select is((select reserved from public.tire_reserved_quantities() where tire_id = '81000000-0000-0000-0000-000000002281'), 2,
          'Ajouté au brouillon : toujours réservé, une seule fois');

-- ------------------------------------------------------------ Droits
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicien
select throws_ok(format($$ select * from public.invoice_missing_quote_lines(%L) $$, :'i3'), '42501', null,
                 'Technicien : lecture refusée');
select throws_ok(format($$ select public.add_missing_quote_lines(%L, array[%L]::uuid[]) $$, :'i3', :'l1'), '42501', null,
                 'Technicien : ajout refusé');
select * from finish();
rollback;
