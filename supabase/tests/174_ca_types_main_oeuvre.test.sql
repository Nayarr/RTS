-- =============================================================================
-- CA par type de main d'œuvre : les types ajoutés dans les Réglages comptés à part
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

\ir helpers/fixtures.psql

update public.company_settings set go_live_on = null;

-- Deux types ajoutés par la direction
insert into public.labor_rates (id, label, labor_line_label, hourly_rate) values
  ('a7400000-0000-0000-0000-000000000001', 'Électricité', 'Main d''œuvre électricité', 100),
  ('a7400000-0000-0000-0000-000000000002', 'Peinture', 'Main d''œuvre peinture', 95);
select id as pl_rate from public.labor_rates where category = 'pl' \gset

-- Point de départ : CA déjà en base (rejouable sur une base qui a des factures)
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
create temp table before as select rate_id, amount_ht, hours from public.labor_revenue_by_category();
reset role;
grant select on before to authenticated;

-- Devis : une ligne Électricité (catégorie du véhicule, PL), une ligne PL
insert into public.quotes (id, client_id, vehicle_id, vehicle_type) values
  ('74000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 'pl');
insert into public.quote_lines (id, quote_id, position, line_type, description, unit_price, quantity, vat_rate, labor_category, labor_rate_id) values
  ('74100000-0000-0000-0000-000000000001', '74000000-0000-0000-0000-000000000001', 1, 'labor', 'Faisceau', 100, 2, 20, 'pl',
   'a7400000-0000-0000-0000-000000000001'),
  ('74100000-0000-0000-0000-000000000002', '74000000-0000-0000-0000-000000000001', 2, 'labor', 'Turbo', 90, 3, 20, 'pl',
   :'pl_rate');

select is((select labor_rate_id from public.quote_lines where id = '74100000-0000-0000-0000-000000000001'),
          'a7400000-0000-0000-0000-000000000001'::uuid, 'Devis : la ligne garde le type ajouté');
select is((select labor_rate_id from public.quote_lines where id = '74100000-0000-0000-0000-000000000002'), null,
          'Un taux de base n''est pas un type : la catégorie suffit');

-- OR issu du devis, puis facture issue de l'OR : le type suit la ligne
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work) values
  ('74200000-0000-0000-0000-000000000001', 'OR97401', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Faisceau');
insert into public.ro_lines (id, repair_order_id, position, kind, line_type, description, unit_price, quantity, labor_category, source_quote_line_id) values
  ('74300000-0000-0000-0000-000000000001', '74200000-0000-0000-0000-000000000001', 1, 'done', 'labor', 'Faisceau', 100, 2, 'pl',
   '74100000-0000-0000-0000-000000000001');
select is((select labor_rate_id from public.ro_lines where id = '74300000-0000-0000-0000-000000000001'),
          'a7400000-0000-0000-0000-000000000001'::uuid, 'OR : repris de la ligne du devis');

insert into public.invoices (id, client_id) values
  ('74400000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');
insert into public.invoice_lines (id, invoice_id, repair_order_id, position, line_type, description, unit_price, quantity, billed_hours, vat_rate, labor_category, source_ro_line_id) values
  ('74500000-0000-0000-0000-000000000001', '74400000-0000-0000-0000-000000000001', '74200000-0000-0000-0000-000000000001',
   1, 'labor', 'Faisceau', 100, 2, 2, 20, 'pl', '74300000-0000-0000-0000-000000000001'),
  ('74500000-0000-0000-0000-000000000002', '74400000-0000-0000-0000-000000000001', null,
   2, 'labor', 'Turbo', 90, 3, 3, 20, 'pl', null),
  ('74500000-0000-0000-0000-000000000003', '74400000-0000-0000-0000-000000000001', null,
   3, 'labor', 'Carrosserie', 95, 1, 1, 20, 'pl', null),
  ('74500000-0000-0000-0000-000000000004', '74400000-0000-0000-0000-000000000001', null,
   4, 'part', 'Phare', 200, 1, null, 20, null, null);
select is((select labor_rate_id from public.invoice_lines where id = '74500000-0000-0000-0000-000000000001'),
          'a7400000-0000-0000-0000-000000000001'::uuid, 'Facture : repris de la ligne de l''OR');

-- Ligne Peinture, puis ramenée en tôlerie par la pastille : le type s'efface
update public.invoice_lines set labor_rate_id = 'a7400000-0000-0000-0000-000000000002'
 where id = '74500000-0000-0000-0000-000000000003';
select is((select labor_rate_id from public.invoice_lines where id = '74500000-0000-0000-0000-000000000003'),
          'a7400000-0000-0000-0000-000000000002'::uuid, 'Type choisi sur une ligne de facture');
update public.invoice_lines set labor_category = 'tolerie' where id = '74500000-0000-0000-0000-000000000003';
select is((select labor_rate_id from public.invoice_lines where id = '74500000-0000-0000-0000-000000000003'), null,
          'Catégorie changée : la ligne revient à un taux de base');
update public.invoice_lines set labor_category = 'pl', labor_rate_id = 'a7400000-0000-0000-0000-000000000002'
 where id = '74500000-0000-0000-0000-000000000003';
select is((select labor_rate_id from public.invoice_lines where id = '74500000-0000-0000-0000-000000000003'),
          'a7400000-0000-0000-0000-000000000002'::uuid, 'Pastille : type ajouté choisi, catégorie changée avec lui');
-- Type ajouté → taux de base de la même catégorie → type ajouté
update public.invoice_lines set labor_category = 'pl', labor_rate_id = null
 where id = '74500000-0000-0000-0000-000000000003';
select is((select labor_rate_id from public.invoice_lines where id = '74500000-0000-0000-0000-000000000003'), null,
          'Pastille : retour au taux de base de la même catégorie');
update public.invoice_lines set labor_category = 'pl', labor_rate_id = 'a7400000-0000-0000-0000-000000000002'
 where id = '74500000-0000-0000-0000-000000000003';
update public.invoice_lines set labor_rate_id = 'a7400000-0000-0000-0000-000000000002'
 where id = '74500000-0000-0000-0000-000000000004';
select is((select labor_rate_id from public.invoice_lines where id = '74500000-0000-0000-0000-000000000004'), null,
          'Une pièce n''a pas de type de main d''œuvre');

set local session_replication_role = replica;
update public.invoices set status = 'issued', number = 'F97401', issued_at = now(), due_date = current_date,
       total_ht = 0, total_vat = 0, total_ttc = 0, client_name = 'Transports Dupont'
 where id = '74400000-0000-0000-0000-000000000001';
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
create temp view delta as
  select r.rate_id, r.category::text, r.label, r.amount_ht - coalesce(b.amount_ht, 0) as amount,
         r.hours - coalesce(b.hours, 0) as hours
  from public.labor_revenue_by_category() r left join before b on b.rate_id = r.rate_id;

select is((select amount from delta where label = 'Électricité'), 200.00::numeric, 'Électricité : 2 h × 100 €, à part');
select is((select hours from delta where label = 'Peinture'), 1.00::numeric, 'Peinture : 1 h facturée');
select is((select amount from delta where category = 'pl'), 270.00::numeric,
          'PL : seulement ses lignes (3 h × 90 €), sans les types ajoutés');
select is((select count(*)::int from public.labor_revenue_by_category()),
          (select count(*)::int from public.labor_rates), 'Un CA par taux horaire, même à 0 €');

-- Copie d'un devis : le type suit
select public.duplicate_quote('74000000-0000-0000-0000-000000000001') as copy \gset
select is((select labor_rate_id from public.quote_lines where quote_id = :'copy' and position = 1),
          'a7400000-0000-0000-0000-000000000001'::uuid, 'Devis dupliqué : le type suit la ligne');

-- Type supprimé : ses lignes retombent dans la catégorie du véhicule
reset role;
delete from public.labor_rates where id = 'a7400000-0000-0000-0000-000000000002';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((select amount from delta where category = 'pl'), 365.00::numeric,
          'Type supprimé : sa ligne compte dans la catégorie du véhicule');

select * from finish();
rollback;
