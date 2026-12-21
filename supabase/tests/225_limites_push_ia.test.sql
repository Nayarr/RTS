-- =============================================================================
-- Limites des notifications push (services connus, dix appareils, écriture par la fonction seule)
-- et réservation des demandes payantes avant l'appel
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

\ir helpers/fixtures.psql

-- ---------------------------------------------------------------- Services de push
select ok(public.is_push_service(e), 'Service connu : ' || e) from unnest(array[
  'https://fcm.googleapis.com/fcm/send/abc',
  'https://updates.push.services.mozilla.com/wpush/v2/abc',
  'https://web.push.apple.com/abc',
  'https://wns2-par02p.notify.windows.com/w/?token=abc']) e;
select ok(not public.is_push_service(e), 'Adresse refusée : ' || coalesce(e, 'vide')) from unnest(array[
  'https://127.0.0.1/x', 'https://fcm.googleapis.com.exemple.fr/x', 'https://moi@fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/x', null]) e;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select public.register_push_subscription('https://exemple.fr/x', 'p', 'a')$$, '22023', null,
                 'Abonnement ailleurs que chez un service de push : refusé');
select throws_ok($$insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth_key)
                   values (auth.uid(), 'https://exemple.fr/x', 'p', 'a')$$, '42501', null,
                 'Abonnement jamais écrit directement');
select throws_ok($$update public.push_subscriptions set endpoint = 'https://exemple.fr/x'$$, '42501', null,
                 'Abonnement jamais réécrit');

-- Dix appareils par compte : le moins utilisé laisse la place
reset role;
insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth_key, created_at)
select '00000000-0000-0000-0000-0000000000a1', 'https://fcm.googleapis.com/fcm/send/' || n, 'p', 'a',
       now() - make_interval(days => 20 - n)
  from generate_series(1, 10) n;
-- L'appareil le plus ancien sert encore tous les jours : gardé
update public.push_subscriptions set last_used_at = now() where endpoint like '%/send/1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select public.register_push_subscription('https://fcm.googleapis.com/fcm/send/11', 'p', 'a')$$,
                'Onzième appareil accepté');
select is((select count(*)::integer from public.push_subscriptions), 10, 'Dix appareils gardés');
select is((select count(*)::integer from public.push_subscriptions where endpoint like '%/send/2'), 0,
          'Le moins utilisé est retiré');
select lives_ok($$delete from public.push_subscriptions where endpoint like '%/send/11'$$,
                'Déconnexion : l''appareil se retire');
select throws_ok($$select public.reserve_usage('agent', auth.uid(), 5)$$, '42501', null,
                 'Compteurs réservés aux fonctions du serveur');

-- ---------------------------------------------------------------- Demandes payantes
reset role;
select set_config('request.jwt.claims', '', true);
select ok(public.reserve_usage('label_read', '00000000-0000-0000-0000-0000000000a1', 2) is not null, 'Première demande');
select ok(public.reserve_usage('label_read', '00000000-0000-0000-0000-0000000000a1', 2) is not null, 'Deuxième demande');
select is(public.reserve_usage('label_read', '00000000-0000-0000-0000-0000000000a1', 2), null,
          'Limite atteinte avant même la réponse des premières');
select ok(public.reserve_usage('label_read', '00000000-0000-0000-0000-0000000000b1', 2) is not null,
          'Limite propre à chaque personne');
update public.usage_reservations set created_at = now() - interval '25 hours'
 where profile_id = '00000000-0000-0000-0000-0000000000a1';
select ok(public.reserve_usage('label_read', '00000000-0000-0000-0000-0000000000a1', 2) is not null,
          'Limite sur 24 heures glissantes');

-- E-mails : envoyés et en cours comptés ensemble
insert into public.email_deliveries (recipient, subject, sent_at)
select 'a@exemple.fr', 'x', now() from generate_series(1, 3);
select public.reserve_emails(2, 5 + (select count(*)::integer - 3 from public.email_deliveries
                                      where sent_at > now() - interval '24 hours')) as reservation \gset
select is(public.reserve_emails(1, 5 + (select count(*)::integer - 3 from public.email_deliveries
                                         where sent_at > now() - interval '24 hours')), null,
          'Envoi en cours compté dans le plafond');
select public.release_usage(:'reservation');
select ok(public.reserve_emails(1, 5 + (select count(*)::integer - 3 from public.email_deliveries
                                         where sent_at > now() - interval '24 hours')) is not null,
          'Réservation rendue : place libérée');

select * from finish();
rollback;
