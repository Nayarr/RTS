-- =============================================================================
-- Remplacement d'un extincteur ou des étiquettes angles morts : 0,3 h au devis et à la facture
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

\ir helpers/fixtures.psql

select results_eq(
  $$ select public.is_short_replacement(t) from unnest(array[
       'Remplacement Extincteur 6 kg camion', 'Étiquettes angles morts', 'Forfait angle mort',
       'Contrôle des extincteurs', 'Étiquette contrôle hayon', 'Remplacement embrayage']) t $$,
  $$ values (true), (true), (true), (false), (false), (false) $$,
  'Extincteurs et angles morts, pas les contrôles ni le hayon');

set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status) values
  ('50000000-0000-0000-0000-000000001791', 'OR91791', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Contrôle', 'in_progress');
set local session_replication_role = origin;

select public.sync_inspection_work('50000000-0000-0000-0000-000000001791', '{}'::jsonb,
  '{"controles": {"etiquettes": "HS", "hayon": "HS", "extincteur1": "HS", "extincteur6": "HS"}}'::jsonb);
select results_eq(
  $$ select description, standard_hours from public.ro_lines
     where repair_order_id = '50000000-0000-0000-0000-000000001791' order by description collate "C" $$,
  $$ values ('Remplacement Extincteur 1 kg cabine'::text, 0.30::numeric),
            ('Remplacement Extincteur 6 kg camion', 0.30),
            ('Remplacement Étiquette contrôle hayon', null),
            ('Remplacement Étiquettes angles morts', 0.30) $$,
  'Fiche de contrôle : 0,3 h au barème, sauf l''étiquette du hayon');

-- Le technicien met 0,5 h
select set_config('rts.system', 'on', true);
update public.ro_lines set estimated_hours = 0.5, unit_price = 90
 where repair_order_id = '50000000-0000-0000-0000-000000001791';
select set_config('rts.system', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000001791') as quote \gset
select results_eq(
  format($$ select quantity, net_ht from public.quote_lines where quote_id = %L
            and description = 'Remplacement Extincteur 6 kg camion' $$, :'quote'),
  $$ values (0.30::numeric, 27.00::numeric) $$, 'Devis : 0,3 h');

reset role;
select set_config('rts.system', 'on', true);
update public.ro_lines set kind = 'done' where repair_order_id = '50000000-0000-0000-0000-000000001791';
select set_config('rts.system', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000001791'::uuid]) as invoice \gset
select results_eq(
  format($$ select quantity, net_ht from public.invoice_lines where invoice_id = %L
            and description = 'Remplacement Étiquettes angles morts' $$, :'invoice'),
  $$ values (0.30::numeric, 27.00::numeric) $$, 'Facture : 0,3 h');

select * from finish();
rollback;
