-- =============================================================================
-- Devis : nouvelle validité au renvoi, une notification par réponse, devis complémentaire d'un OR facturé
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

\ir helpers/fixtures.psql

insert into public.quotes (id, client_id, vehicle_id, status) values
  ('70000000-0000-0000-0000-000000000216', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'draft'),
  ('70000000-0000-0000-0000-000000000217', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'draft');
insert into public.quote_lines (quote_id, position, line_type, description, quantity, unit_price) values
  ('70000000-0000-0000-0000-000000000216', 0, 'part', 'Disques', 2, 100),
  ('70000000-0000-0000-0000-000000000217', 0, 'part', 'Flexible', 1, 40);
select public.paris_date(now()) as jour, quote_validity_days as duree from public.company_settings \gset

-- ---------------------------------------------------------------- Validité (date reculée hors de l'appli : un compte ne l'écrit pas)
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.share_quote('70000000-0000-0000-0000-000000000216') as jeton \gset
select is((select valid_until from public.quotes where id = '70000000-0000-0000-0000-000000000216'),
          :'jour'::date + :duree, 'Premier envoi : durée des Réglages, jour de Paris');
reset role;
update public.quotes set valid_until = :'jour'::date + 1 where id = '70000000-0000-0000-0000-000000000216';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.share_quote('70000000-0000-0000-0000-000000000216');
select is((select valid_until from public.quotes where id = '70000000-0000-0000-0000-000000000216'),
          :'jour'::date + 1, 'Encore valable : la date ne bouge pas');
reset role;
update public.quotes set valid_until = :'jour'::date - 1 where id = '70000000-0000-0000-0000-000000000216';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.share_quote('70000000-0000-0000-0000-000000000216'), :'jeton', 'Expiré, envoyé de nouveau : même lien');
select is((select valid_until from public.quotes where id = '70000000-0000-0000-0000-000000000216'),
          :'jour'::date + :duree, 'Nouvelle durée de validité');

-- ---------------------------------------------------------------- Une notification par réponse
select public.set_quote_response('70000000-0000-0000-0000-000000000216', 'refused');
select is((select count(*) from public.notifications where type = 'quote_response'
           and link = '/devis/70000000-0000-0000-0000-000000000216'), 1::bigint, 'Refus : réception prévenue');
select public.set_quote_response('70000000-0000-0000-0000-000000000216', 'in_progress');
select public.set_quote_response('70000000-0000-0000-0000-000000000216', 'accepted');
select is((select count(*) from public.notifications where type = 'quote_response'
           and link = '/devis/70000000-0000-0000-0000-000000000216'), 2::bigint, 'Rouvert puis accepté : prévenue de nouveau');
select is((select count(*) from public.notifications where type = 'quote_response' and title like '%accepté%'
           and link = '/devis/70000000-0000-0000-0000-000000000216'), 1::bigint, 'La seconde annonce l''accord');
reset role;
update public.quotes set valid_until = :'jour'::date - 1 where id = '70000000-0000-0000-0000-000000000216';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.share_quote('70000000-0000-0000-0000-000000000216');
select is((select valid_until from public.quotes where id = '70000000-0000-0000-0000-000000000216'),
          :'jour'::date - 1, 'Devis accepté renvoyé : sa date reste celle de l''accord');
reset role;

-- ---------------------------------------------------------------- Devis complémentaire
insert into public.repair_orders (id, vehicle_id, client_id, requested_work, status, origin_quote_id)
values ('50000000-0000-0000-0000-000000000216', '30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
        'Freins', 'in_progress', '70000000-0000-0000-0000-000000000216');
update public.quotes set parent_quote_id = '70000000-0000-0000-0000-000000000216',
                         complement_repair_order_id = '50000000-0000-0000-0000-000000000216'
 where id = '70000000-0000-0000-0000-000000000217';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select isnt(public.share_quote('70000000-0000-0000-0000-000000000217'), null, 'OR en cours : devis complémentaire envoyé');
reset role;
select set_config('rts.system', 'on', true);
update public.repair_orders set status = 'invoiced' where id = '50000000-0000-0000-0000-000000000216';
select set_config('rts.system', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok($$ select public.share_quote('70000000-0000-0000-0000-000000000217') $$, 'P0001',
                 'L''OR de ce devis complémentaire est déjà facturé : il ne peut plus être envoyé',
                 'OR facturé : le devis complémentaire ne part plus');

select * from finish();
rollback;
