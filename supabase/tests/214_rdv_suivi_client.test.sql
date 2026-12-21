-- =============================================================================
-- Rendez-vous : créneaux en ligne sur plusieurs jours, client prévenu d'un déplacement, d'un refus
-- ou d'une demande restée sans réponse, sans jamais envoyer deux fois le même e-mail
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

\ir helpers/fixtures.psql

select ((public.paris_date(now())::timestamp + interval '10 hours') at time zone 'Europe/Paris') as now10 \gset
select ((public.paris_date(now())::timestamp + interval '1 day 10 hours') at time zone 'Europe/Paris') as next10 \gset

create function pg_temp.mails(p_kind text, p_now timestamptz) returns bigint language sql as $$
  select count(*) from jsonb_array_elements(public.prepare_auto_mails(p_now)) i where i ->> 'kind' = p_kind
$$;
-- Envoi réussi (ou en échec) de tous les e-mails prêts de ce type
create function pg_temp.send(p_kind text, p_now timestamptz, p_error text default null) returns void language sql as $$
  select public.record_auto_mail(i ->> 'key', p_kind, i ->> 'to', (i ->> 'client_id')::uuid, (i ->> 'vehicle_id')::uuid,
                                 (i ->> 'appointment_id')::uuid, 'msg', p_error)
  from jsonb_array_elements(public.prepare_auto_mails(p_now)) i where i ->> 'kind' = p_kind
$$;

-- ---------------------------------------------------------------- Créneaux : rendez-vous de plusieurs jours
-- Du lundi 14 h au mercredi 10 h (semaine sans férié), un seul poste
update public.technicians set exclude_from_planning = true;
insert into public.appointments (client_id, vehicle_id, scheduled_date, start_time, end_date, end_time, reason)
values ('20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002',
        '2027-06-07', '14:00', '2027-06-09', '10:00', 'Boîte de vitesses');
select isnt((select count(*) from public.booking_free_slots('2027-06-07', 1) where slot_time < '13:00'), 0::bigint,
            'Premier jour : libre avant l''arrivée du véhicule');
select is((select count(*) from public.booking_free_slots('2027-06-07', 1) where slot_time >= '14:00'), 0::bigint,
          'Premier jour : occupé après l''arrivée');
select is((select count(*) from public.booking_free_slots('2027-06-08', 1)), 0::bigint, 'Jour du milieu : occupé');
select is((select min(slot_time) from public.booking_free_slots('2027-06-09', 1)), '10:00'::time,
          'Dernier jour : libre dès l''heure de fin');
delete from public.appointments;

-- ---------------------------------------------------------------- Rendez-vous déplacé après le rappel
insert into public.appointments (id, client_id, vehicle_id, scheduled_date, start_time, reason)
values ('80000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000002', public.paris_date(now()) + 1, '10:00', 'Vidange');
update public.appointments set start_time = '09:00' where id = '80000000-0000-0000-0000-000000000001';
select is(pg_temp.mails('appointment_moved', :'now10'), 0::bigint, 'Client jamais prévenu : aucun e-mail de déplacement');
select pg_temp.send('appointment_reminder', :'now10');
update public.appointments set reason = 'Vidange et filtres' where id = '80000000-0000-0000-0000-000000000001';
select isnt((select reminder_sent_at from public.appointments where id = '80000000-0000-0000-0000-000000000001'), null,
            'Motif corrigé : le rappel reste noté');
update public.appointments set scheduled_date = public.paris_date(now()) + 2 where id = '80000000-0000-0000-0000-000000000001';
select is((select reminder_sent_at from public.appointments where id = '80000000-0000-0000-0000-000000000001'), null,
          'Déplacé : le rappel est à refaire');
select is(pg_temp.mails('appointment_moved', :'now10'), 1::bigint, 'Déplacé après le rappel : le client est prévenu');
select pg_temp.send('appointment_moved', :'now10');
select is(pg_temp.mails('appointment_moved', :'now10'), 0::bigint, 'L''e-mail de déplacement ne part qu''une fois');
select is(pg_temp.mails('appointment_reminder', :'next10'), 1::bigint, 'Nouveau rappel la veille du nouveau jour');
select pg_temp.send('appointment_reminder', :'next10');
select is(pg_temp.mails('appointment_reminder', :'next10'), 0::bigint, 'Ce rappel ne part qu''une fois');

-- Ramené à demain : l'e-mail de déplacement tient lieu de rappel
update public.appointments set scheduled_date = public.paris_date(now()) + 1 where id = '80000000-0000-0000-0000-000000000001';
select is(array[pg_temp.mails('appointment_moved', :'now10'), pg_temp.mails('appointment_reminder', :'now10')],
          array[1, 0]::bigint[], 'Déplacé à demain : un seul e-mail à la fois');
select pg_temp.send('appointment_moved', :'now10');
select is(array[pg_temp.mails('appointment_moved', :'now10'), pg_temp.mails('appointment_reminder', :'now10')],
          array[0, 0]::bigint[], 'Puis aucun rappel en double');

-- ---------------------------------------------------------------- Demande en ligne refusée ou sans réponse
insert into public.booking_links (token, kind, client_id, vehicle_id)
values ('jeton-refus', 'ct', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001');
select (public.public_booking('jeton-refus') -> 'slots' -> 0 ->> 'date') as d,
       (public.public_booking('jeton-refus') -> 'slots' -> 0 -> 'times' ->> 0) as t \gset
select public.public_book_appointment('jeton-refus', :'d', :'t');
select is(public.expire_booking_requests(:'now10'), 0, 'Demande à venir : elle attend la réponse du bureau');
update public.appointments set status = 'cancelled' where status = 'requested';
select is((select i ->> 'token' from jsonb_array_elements(public.prepare_auto_mails(:'now10')) i
           where i ->> 'kind' = 'appointment_declined'), 'jeton-refus', 'Refusée : e-mail avec le lien pour rechoisir');
select pg_temp.send('appointment_declined', :'now10');
select is(pg_temp.mails('appointment_declined', :'now10'), 0::bigint, 'L''e-mail de refus ne part qu''une fois');
select is((public.public_book_appointment('jeton-refus', :'d', :'t')) ->> 'status', 'requested',
          'Le même lien accepte une nouvelle demande');

update public.appointments set scheduled_date = public.paris_date(now()) - 1 where status = 'requested';
select is(public.expire_booking_requests(:'now10'), 1, 'Jour passé sans réponse : demande close');
select is((select count(*) from public.notifications where dedupe_key like 'appointment_expired:%'), 2::bigint,
          'Direction et réception prévenues');
select is(pg_temp.mails('appointment_declined', :'now10'), 1::bigint, 'Le client est prévenu lui aussi');
select isnt(jsonb_array_length(public.public_booking('jeton-refus') -> 'slots'), 0, 'La page repropose des créneaux');

select * from finish();
rollback;
