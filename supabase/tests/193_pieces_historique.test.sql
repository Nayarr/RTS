-- =============================================================================
-- Pièces : chiffres des achats et alerte de hausse (même fournisseur)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

\ir helpers/fixtures.psql

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr');
insert into public.profiles (id, email, full_name, role)
values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Comptable', 'accountant');
insert into public.suppliers (id, name) values
  ('9b000000-0000-0000-0000-000000000191', 'Distri PL'),
  ('9b000000-0000-0000-0000-000000000192', 'Autodistribution');
insert into public.repair_orders (id, vehicle_id, requested_work, technician_id)
values ('50000000-0000-0000-0000-000000000191', '30000000-0000-0000-0000-000000000001', 'Vidange',
        '10000000-0000-0000-0000-0000000000a1');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
insert into public.ro_lines (repair_order_id, kind, line_type, description, quantity, purchase_price, supplier_id,
                             brand, manufacturer_ref, oem_ref, created_at) values
  ('50000000-0000-0000-0000-000000000191', 'done', 'part', 'Filtre à huile', 1, 11.90,
   '9b000000-0000-0000-0000-000000000192', 'Bosch', 'F 026 407 108', '5010477842', '2026-10-18 09:00+02'),
  ('50000000-0000-0000-0000-000000000191', 'done', 'part', 'Filtre à huile', 1, 11.60,
   '9b000000-0000-0000-0000-000000000191', 'Mann', 'HU 711', '5010477842', '2026-11-14 09:00+01'),
  ('50000000-0000-0000-0000-000000000191', 'done', 'part', 'Filtre à huile', 2, 12.40,
   '9b000000-0000-0000-0000-000000000191', 'Mann', 'HU 711', '5010477842', '2026-12-03 09:00+01');
select part_id as filtre from public.part_purchases where repair_order_id = '50000000-0000-0000-0000-000000000191' limit 1 \gset

select is((select count(distinct part_id) from public.part_purchases
           where repair_order_id = '50000000-0000-0000-0000-000000000191'), 1::bigint,
          'Les trois achats sont sur la même pièce');
select results_eq(
  format($$ select purchases_count, first_purchase_on, last_price, last_supplier_name, last_brand, last_ref
            from public.v_part_figures where part_id = %L $$, :'filtre'),
  $$ values (3::bigint, date '2026-10-18', 12.40::numeric, 'Distri PL'::text, 'Mann'::text, 'HU 711'::text) $$,
  'Dernier achat : prix, fournisseur, marque et référence');
select results_eq(
  format($$ select lowest_price, lowest_supplier_name, lowest_on from public.v_part_figures where part_id = %L $$, :'filtre'),
  $$ values (11.60::numeric, 'Distri PL'::text, date '2026-11-14') $$, 'Plus bas enregistré');
select results_eq(
  format($$ select previous_price, previous_on, rise_percent, other_price, other_supplier_name
            from public.v_part_figures where part_id = %L $$, :'filtre'),
  $$ values (11.60::numeric, date '2026-11-14', 6.9::numeric, 11.90::numeric, 'Autodistribution'::text) $$,
  'Hausse chez le même fournisseur (+6,9 %), autre fournisseur moins cher');

-- Baisse : plus d'alerte
update public.ro_lines set purchase_price = 11.50 where purchase_price = 12.40;
select is((select rise_percent from public.v_part_figures where part_id = :'filtre'), null,
          'Dernier prix plus bas que le précédent : pas d''alerte');

select results_eq(
  format($$ select repair_order_number is not null, plate from public.v_part_purchases
            where part_id = %L order by purchased_on desc limit 1 $$, :'filtre'),
  $$ values (true, 'AB-123-CD'::text) $$, 'Achat avec son OR et sa plaque');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');  -- comptable
select is((select purchases_count from public.v_part_figures where part_id = :'filtre'), 3::bigint,
          'Le comptable lit les chiffres');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicien
select is((select count(*) from public.v_part_purchases where part_id = :'filtre'), 0::bigint,
          'Le technicien ne voit pas les achats');
select is((select coalesce(sum(purchases_count), 0) from public.v_part_figures where part_id = :'filtre'), 0::numeric,
          'Ni leurs chiffres');

select * from finish();
rollback;
