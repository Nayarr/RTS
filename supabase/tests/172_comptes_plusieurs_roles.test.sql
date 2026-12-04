-- =============================================================================
-- Plusieurs rôles par compte : liste des rôles, bascule de vue, droits de la vue active
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

\ir helpers/fixtures.psql

-- Compte existant : sa liste reprend son rôle
select is((select roles from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
          array['reception']::public.app_role[], 'Compte existant : roles = son rôle');

-- La direction donne à la réception le rôle technicien en plus
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
update public.profiles set roles = array['technician', 'reception']::public.app_role[], home_role = 'reception'
where id = '00000000-0000-0000-0000-0000000000e1';
select is((select role from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
          'reception'::public.app_role, 'Rôle actif gardé quand il reste attribué');
select is((select roles from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
          array['reception', 'technician']::public.app_role[], 'Liste rangée, sans doublon');

select throws_ok(
  $$ update public.profiles set roles = array['direction', 'reception']::public.app_role[]
     where id = '00000000-0000-0000-0000-0000000000e1' $$,
  '22023', null, 'La direction a un seul rôle');
select throws_ok(
  $$ update public.profiles set roles = array['kiosk', 'technician']::public.app_role[]
     where id = '00000000-0000-0000-0000-0000000000e1' $$,
  '22023', null, 'Une borne a un seul rôle');
reset role;
set local session_replication_role = replica;
update public.profiles set is_active = false where role = 'direction' and id <> '00000000-0000-0000-0000-0000000000d1';
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_ok(
  $$ update public.profiles set roles = array['reception']::public.app_role[]
     where id = '00000000-0000-0000-0000-0000000000d1' $$,
  'P0001', null, 'Toujours au moins une direction active, même en passant par la liste');

-- Bascule de vue par le compte lui-même
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.is_office(), true, 'Vue réception : droits du bureau');
select is(public.set_active_role('technician'), 'technician'::public.app_role, 'Bascule en vue technicien');
select is(public.is_office(), false, 'Vue technicien : plus les droits du bureau (pas d''addition des rôles)');
select throws_ok($$ select public.set_active_role('direction') $$, '42501', null,
                 'Bascule refusée vers un rôle non attribué');
update public.profiles set roles = array['direction']::public.app_role[]
where id = '00000000-0000-0000-0000-0000000000e1';
select is((select roles from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
          array['reception', 'technician']::public.app_role[], 'Le compte ne modifie pas lui-même ses rôles');

-- Notifications de tous ses rôles, quelle que soit la vue
reset role;
insert into public.notifications (recipient_role, type, title)
values ('reception', 'test', 'Pour la réception');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is((select count(*) from public.notifications where title = 'Pour la réception'), 1::bigint,
          'En vue technicien, les notifications de la réception restent visibles');
reset role;
select ok('00000000-0000-0000-0000-0000000000e1' = any (public.profiles_with_roles(array['reception']::public.app_role[])),
          'Push de la réception : envoyé même en vue technicien');

-- Retrait du rôle actif par la direction : la vue d'ouverture prend le relais
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
update public.profiles set roles = array['reception']::public.app_role[]
where id = '00000000-0000-0000-0000-0000000000e1';
select is((select role from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
          'reception'::public.app_role, 'Rôle actif retiré : retour à un rôle attribué');

select * from finish();
rollback;
