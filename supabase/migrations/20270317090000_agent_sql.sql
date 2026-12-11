-- =============================================================================
-- Agent Direction : recherches libres (SQL) en lecture seule
-- =============================================================================
-- L'agent écrit lui-même une requête pour croiser les données, quand aucun outil ne répond.
-- Protections, chacune suffisante pour empêcher une écriture ou la lecture d'un secret :
--   - la fonction s'exécute sous le rôle agent_lecture, qui ne lit que les vues du schéma
--     agent_lecture : ni tables, ni jetons, codes, signatures, permis, salaires ou texte des mails ;
--   - direction seulement (is_direction) ;
--   - une seule requête SELECT, placée en sous-requête, dans une fonction STABLE (aucune écriture) ;
--   - seules les fonctions SQL de la liste ci-dessous sont acceptées ;
--   - 200 lignes au plus, 6 secondes au plus.
-- Une vue change : mettre à jour supabase/functions/agent/schema.ts (structure donnée à l'agent).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'agent_lecture') then
    create role agent_lecture nologin noinherit;
  end if;
end;
$$;
create schema agent_lecture;
comment on schema agent_lecture is 'Vues lisibles par l''Agent Direction (requêtes libres, lecture seule).';
revoke all on schema agent_lecture from public;

-- ---------- Sources : vues de l'appli ----------
-- Ces vues s'appliquent avec les droits de celui qui lit (security_invoker) : le rôle agent_lecture
-- n'en aurait aucun. Ces fonctions les lisent à sa place ; leur schéma ne lui est pas ouvert, il ne
-- peut donc pas les appeler lui-même, seulement passer par les vues ci-dessous.
create schema agent_sources;
comment on schema agent_sources is 'Lectures internes des vues agent_lecture (jamais appelées directement).';
revoke all on schema agent_sources from public;

create function agent_sources.appointments_overview() returns setof public.v_appointments_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_appointments_overview $$;

create function agent_sources.contract_vehicle_status() returns setof public.v_contract_vehicle_status
language sql stable security definer set search_path = ''
as $$ select * from public.v_contract_vehicle_status $$;

create function agent_sources.contracts_overview() returns setof public.v_contracts_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_contracts_overview $$;

create function agent_sources.daily_attendance() returns setof public.v_daily_attendance
language sql stable security definer set search_path = ''
as $$ select * from public.v_daily_attendance $$;

create function agent_sources.invoice_line_economics() returns setof public.v_invoice_line_economics
language sql stable security definer set search_path = ''
as $$ select * from public.v_invoice_line_economics $$;

create function agent_sources.invoices_overview() returns setof public.v_invoices_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_invoices_overview $$;

create function agent_sources.quotes_overview() returns setof public.v_quotes_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_quotes_overview $$;

create function agent_sources.rentals_overview() returns setof public.v_rentals_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_rentals_overview $$;

create function agent_sources.repair_orders_overview() returns setof public.v_repair_orders_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_repair_orders_overview $$;

create function agent_sources.tire_lots() returns setof public.v_tire_lots
language sql stable security definer set search_path = ''
as $$ select * from public.v_tire_lots $$;

create function agent_sources.vehicles_overview() returns setof public.v_vehicles_overview
language sql stable security definer set search_path = ''
as $$ select * from public.v_vehicles_overview $$;

create function agent_sources.warranty_claims() returns setof public.v_warranty_claims
language sql stable security definer set search_path = ''
as $$ select * from public.v_warranty_claims $$;
revoke all on all functions in schema agent_sources from public;

-- ---------- Clients et véhicules ----------
create view agent_lecture.clients as
select c.id, c.name as nom, c.kind::text as genre, c.contact_name as contact, c.email, c.phone as telephone,
       c.billing_address as adresse, c.country as pays, c.account_type as type_compte,
       c.discount_percent as remise_pct, c.hourly_rate as taux_horaire, c.notes,
       (c.created_at at time zone 'Europe/Paris')::date as cree_le, c.archived_at is not null as archive
from public.clients c;

create view agent_lecture.vehicules as
select v.id, v.client_id, v.plate as plaque, v.vehicle_type::text as type, v.brand as marque, v.model as modele, v.vin,
       v.first_registration_date as premiere_immatriculation, v.ct_due_date as ct_echeance,
       v.tailgate_due_date as hayon_echeance, v.antipollution_due_date as antipollution_echeance,
       v.last_mileage as dernier_km, (v.last_visit at time zone 'Europe/Paris')::date as derniere_visite, v.notes,
       v.archived_at is not null as archive
from agent_sources.vehicles_overview() v;

create view agent_lecture.vidanges_hors_atelier as
select o.vehicle_id as vehicule_id, o.done_on as faite_le, o.mileage as km from public.vehicle_oil_changes o;

create view agent_lecture.relances_echeances as
select d.vehicle_id as vehicule_id, d.kind as controle, (d.sent_at at time zone 'Europe/Paris')::date as relance_le
from public.deadline_reminders d;

-- ---------- Atelier ----------
create view agent_lecture.ordres as
select r.id, r.number as numero, r.status::text as statut, r.client_id, r.vehicle_id as vehicule_id,
       r.client_name as client, r.plate as plaque, r.vehicle_type::text as type_vehicule, r.mileage as km,
       r.requested_work as travaux_demandes, r.technician_id as technicien_id, r.technician_name as technicien,
       r.intervention_type::text as intervention, r.roadside_address as lieu_depannage, r.roadside_km as km_depannage,
       r.planned_date as prevu_le, r.planned_end_date as prevu_jusqu_au, r.planned_start as heure_debut,
       (r.created_at at time zone 'Europe/Paris')::date as cree_le,
       (r.completed_at at time zone 'Europe/Paris')::date as termine_le,
       round(r.worked_seconds / 3600.0, 2) as heures_pointees, r.declared_hours as heures_declarees,
       r.parts_to_order_count as pieces_a_commander, r.parts_pending_count as pieces_attendues,
       r.maintenance_contract_id as contrat_id, r.origin_quote_id as devis_origine_id,
       r.sav_of_repair_order_id as sav_de_l_or_id, r.sav_responsible_name as sav_responsable
from agent_sources.repair_orders_overview() r;

create view agent_lecture.ordres_lignes as
select l.id, l.repair_order_id as ordre_id, l.kind::text as etat, l.line_type::text as type,
       l.description, l.labor_category::text as categorie, l.estimated_hours as heures_estimees,
       l.billed_hours as heures_facturees, l.quantity as quantite, l.unit_price as prix_unitaire_ht,
       l.purchase_price as prix_achat_ht, l.brand as marque, l.manufacturer_ref as ref_fabricant,
       l.order_status::text as commande, s.name as fournisseur,
       (l.created_at at time zone 'Europe/Paris')::date as ajoutee_le
from public.ro_lines l left join public.suppliers s on s.id = l.supplier_id;

create view agent_lecture.ordres_consommables as
select rc.repair_order_id as ordre_id, c.name as consommable, rc.quantity as quantite, rc.unit as unite,
       rc.unit_sale_price as prix_vente_ht, rc.unit_purchase_price as prix_achat_ht
from public.ro_consumables rc join public.consumables c on c.id = rc.consumable_id;

create view agent_lecture.temps_passes as
select t.repair_order_id as ordre_id, t.technician_id as technicien_id, n.display_name as technicien,
       (t.started_at at time zone 'Europe/Paris')::date as jour,
       round((extract(epoch from coalesce(t.ended_at, now()) - t.started_at) / 3600.0)::numeric, 2) as heures,
       t.ended_at is null as en_cours
from public.time_entries t join public.technicians n on n.id = t.technician_id;

create view agent_lecture.rendez_vous as
select a.id, a.client_id, a.vehicle_id as vehicule_id, a.client_name as client, a.plate as plaque,
       a.scheduled_date as jour, a.end_date as jusqu_au, a.start_time as heure, a.reason as motif, a.status::text as statut,
       a.technician_name as technicien, a.repair_order_id as ordre_id
from agent_sources.appointments_overview() a;

create view agent_lecture.sous_traitance as
select x.repair_order_id as ordre_id, x.service as prestation, s.name as fournisseur, x.cost_ht as cout_ht,
       x.resale_price_ht as revente_ht, x.sent_on as envoye_le, x.expected_return_on as retour_prevu_le,
       x.returned_on as revenu_le, x.status::text as statut
from public.subcontracts x left join public.suppliers s on s.id = x.supplier_id;

create view agent_lecture.garanties as
select w.repair_order_id as ordre_id, w.vehicle_id as vehicule_id, w.client_id, w.part_name as piece, w.brand as marque,
       w.reference, w.supplier_name as fournisseur, w.amount_ht as montant_ht, w.reason as motif, w.status::text as statut,
       (w.created_at at time zone 'Europe/Paris')::date as creee_le
from agent_sources.warranty_claims() w;

-- ---------- Devis, factures, argent ----------
create view agent_lecture.devis as
select q.id, q.number as numero, q.status::text as statut, q.client_id, q.vehicle_id as vehicule_id,
       q.repair_order_id as ordre_id, q.resulting_repair_order_id as ordre_cree_id, q.client_name as client, q.plate as plaque,
       q.total_ht, q.total_ttc, (q.created_at at time zone 'Europe/Paris')::date as cree_le,
       (q.sent_at at time zone 'Europe/Paris')::date as envoye_le, (q.accepted_at at time zone 'Europe/Paris')::date as accepte_le,
       (q.refused_at at time zone 'Europe/Paris')::date as refuse_le, q.valid_until as valable_jusqu_au,
       q.order_created as transforme_en_or
from agent_sources.quotes_overview() q;

create view agent_lecture.devis_lignes as
select l.quote_id as devis_id, l.section::text as partie, l.line_type::text as type, l.description,
       l.labor_category::text as categorie, l.quantity as quantite, l.unit_price as prix_unitaire_ht, l.net_ht,
       l.purchase_price as prix_achat_ht
from public.quote_lines l;

create view agent_lecture.factures as
select i.id, i.number as numero, i.status::text as statut, i.client_id, i.client_name as client,
       i.vehicle_label as vehicule, i.mileage as km, (i.issued_at at time zone 'Europe/Paris')::date as emise_le,
       i.due_date as echeance, i.total_ht, i.total_ttc, i.paid_ttc as paye_ttc, i.credited_ttc as avoirs_ttc,
       i.balance_due as reste_du_ttc, i.payment_status as etat_paiement, i.last_paid_on as dernier_paiement_le,
       i.reminders_count as nb_relances, (i.last_reminder_at at time zone 'Europe/Paris')::date as derniere_relance_le,
       f.rental_id as location_id, f.maintenance_contract_id as contrat_id, i.stats_excluded as hors_stats
from agent_sources.invoices_overview() i join public.invoices f on f.id = i.id;

create view agent_lecture.factures_ordres as
select x.invoice_id as facture_id, x.repair_order_id as ordre_id from public.invoice_repair_orders x;

create view agent_lecture.factures_lignes as
select l.invoice_id as facture_id, l.repair_order_id as ordre_id, l.line_type::text as type, l.description,
       l.labor_category::text as categorie, l.quantity as quantite, l.unit_price as prix_unitaire_ht,
       l.discount_percent as remise_pct, l.net_ht, l.purchase_price as prix_achat_ht, l.brand as marque,
       l.manufacturer_ref as ref_fabricant, s.name as fournisseur
from public.invoice_lines l left join public.suppliers s on s.id = l.supplier_id;

-- Ventes qui comptent dans les statistiques (mêmes règles que le CA de l'appli) : avoirs en négatif
create view agent_lecture.chiffre_affaires as
select e.invoice_id as facture_id, e.invoice_number as numero, (e.issued_at at time zone 'Europe/Paris')::date as jour,
       e.client_id, e.repair_order_id as ordre_id, e.line_type::text as type, e.net_ht as ca_ht,
       e.labor_ht as main_oeuvre_ht, e.parts_ht as pieces_ht, e.parts_margin_ht as marge_pieces_ht,
       e.billed_hours as heures_facturees
from agent_sources.invoice_line_economics() e
union all
select n.invoice_id, n.number, (n.issued_at at time zone 'Europe/Paris')::date, i.client_id, null, 'avoir',
       -n.amount_ht, 0, 0, 0, 0
from public.credit_notes n join public.invoices i on i.id = n.invoice_id
where public.invoice_in_stats(n.invoice_id);

create view agent_lecture.paiements as
select p.invoice_id as facture_id, p.amount_ttc as montant_ttc, p.method::text as moyen, p.paid_on as paye_le, p.note
from public.payments p;

create view agent_lecture.avoirs as
select n.number as numero, n.invoice_id as facture_id, (n.issued_at at time zone 'Europe/Paris')::date as emis_le,
       n.reason as motif, n.amount_ht as montant_ht, n.total_ttc as montant_ttc
from public.credit_notes n;

-- ---------- Équipe ----------
create view agent_lecture.techniciens as
select t.id, t.display_name as nom, t.is_active as actif, t.rest_group::text as groupe_repos from public.technicians t;

create view agent_lecture.pointages as
select d.technician_id as technicien_id, n.display_name as technicien, d.work_date as jour,
       round(d.worked_seconds / 3600.0, 2) as heures, round(d.overtime_seconds / 3600.0, 2) as heures_sup,
       d.late_minutes as retard_min, d.anomalies
from agent_sources.daily_attendance() d join public.technicians n on n.id = d.technician_id;

create view agent_lecture.conges as
select l.technician_id as technicien_id, n.display_name as technicien, l.leave_type::text as type, l.starts_on as du,
       l.ends_on as au, l.status::text as statut
from public.leave_requests l join public.technicians n on n.id = l.technician_id
where not l.is_deleted;

-- ---------- Pièces, stock, catalogue ----------
create view agent_lecture.pieces_catalogue as
select p.id, p.designation, p.brand as marque, p.manufacturer_ref as ref_fabricant, p.oem_ref as ref_constructeur,
       s.name as fournisseur, p.purchase_price as prix_achat_ht, p.sale_price as prix_vente_ht, p.is_tire as pneu
from public.parts p left join public.suppliers s on s.id = p.supplier_id
where p.is_active;

create view agent_lecture.fournisseurs as
select s.id, s.name as nom, s.email, s.phone as telephone from public.suppliers s;

create view agent_lecture.consommables as
select c.id, c.name as nom, c.unit as unite, c.stock_qty as stock, c.alert_threshold as seuil,
       c.purchase_price as prix_achat_ht, c.sale_price as prix_vente_ht
from public.consumables c where c.is_active;

create view agent_lecture.consommables_mouvements as
select m.consumable_id as consommable_id, (m.created_at at time zone 'Europe/Paris')::date as jour,
       m.quantity as quantite, m.reason::text as motif, m.repair_order_id as ordre_id
from public.consumable_movements m;

create view agent_lecture.pneus as
select t.id, t.category::text as categorie, t.size as dimension, t.profile::text as profil, t.brand_name as marque,
       t.model as modele, t.condition::text as etat, t.supplier_name as fournisseur, t.purchase_price as prix_achat_ht,
       t.sale_price as prix_vente_ht, t.stock_qty as stock, t.available_qty as disponible, t.sold_90d as vendus_90j
from agent_sources.tire_lots() t where t.is_active;

create view agent_lecture.pneus_mouvements as
select m.tire_id as pneu_id, (m.created_at at time zone 'Europe/Paris')::date as jour, m.quantity as quantite,
       m.reason::text as motif, m.repair_order_id as ordre_id, m.invoice_id as facture_id
from public.tire_movements m;

create view agent_lecture.forfaits as
select p.id, p.name as nom, p.category::text as categorie, p.standard_hours as heures_bareme, p.price as prix_ht
from public.service_packages p where p.is_active;

-- ---------- Location et contrats ----------
create view agent_lecture.flotte as
select f.id, f.plate as plaque, f.brand as marque, f.model as modele, f.category::text as categorie, f.mileage as km,
       f.daily_rate as prix_jour_ht, f.month_rate as prix_mois_ht, f.ct_due_date as ct_echeance,
       f.insurance_due_date as assurance_echeance, f.in_maintenance as en_maintenance, f.is_active as actif, f.sold_on as vendu_le
from public.fleet_vehicles f;

create view agent_lecture.locations as
select r.id, r.number as numero, r.kind::text as genre, r.status::text as statut, r.client_id, r.client_name as client,
       r.fleet_vehicle_id as flotte_id, r.plate as plaque, r.repair_order_id as ordre_id,
       (r.departure_at at time zone 'Europe/Paris')::date as depart_le,
       (r.planned_return_at at time zone 'Europe/Paris')::date as retour_prevu_le,
       (r.returned_at at time zone 'Europe/Paris')::date as rendu_le, r.is_late as en_retard, r.estimated_ht as montant_estime_ht
from agent_sources.rentals_overview() r;

create view agent_lecture.contrats as
select c.id, c.client_id, c.client_name as client, c.service_description as prestation, c.frequency_months as tous_les_mois,
       c.frequency_km as tous_les_km, c.monthly_price_ht as prix_mensuel_ht, c.starts_on as debut_le, c.ended_on as fin_le,
       c.is_active as actif
from agent_sources.contracts_overview() c;

create view agent_lecture.contrats_vehicules as
select x.contract_id as contrat_id, x.vehicle_id as vehicule_id, x.plate as plaque,
       (x.last_service_at at time zone 'Europe/Paris')::date as dernier_entretien_le, x.km_since_service as km_depuis,
       x.appointment_planned as rdv_pris, x.service_due as entretien_a_faire
from agent_sources.contract_vehicle_status() x;

-- ---------- Mails reçus (sans leur texte, écrit par des personnes extérieures) ----------
create view agent_lecture.mails_recus as
select m.id, m.client_id, m.mailbox as boite, (m.received_at at time zone 'Europe/Paris')::date as recu_le,
       m.category as categorie, m.urgency as urgence, m.needs_reply as reponse_attendue,
       (m.handled_at at time zone 'Europe/Paris')::date as traite_le
from public.inbox_emails m;

grant usage on schema agent_lecture to agent_lecture;
grant select on all tables in schema agent_lecture to agent_lecture;
-- Fonctions utilisées par les vues (une vue vérifie les tables avec les droits de son propriétaire,
-- mais ses fonctions avec ceux de l'appelant)
grant execute on function public.is_direction() to agent_lecture;
grant execute on all functions in schema agent_sources to agent_lecture;
grant execute on function public.invoice_in_stats(uuid) to agent_lecture;

-- ---------- Requête libre ----------
-- Mots qui peuvent précéder une parenthèse : mots-clés et fonctions sans danger. Tout le reste est
-- refusé (une fonction comme query_to_xml lancerait une autre requête).
create function public.agent_sql(p_sql text)
returns json
language plpgsql
stable
security definer
set search_path = agent_lecture, pg_temp
set statement_timeout = '6s'
as $$
declare
  v_sql text := regexp_replace(btrim(coalesce(p_sql, ''), E' \t\r\n'), ';\s*$', '');
  v_bare text;
  v_word text;
  v_rows json;
  v_allowed constant text[] := array[
    'and','or','not','in','exists','any','all','some','as','on','using','when','then','else','case','from','where',
    'select','with','having','by','distinct','union','intersect','except','join','lateral','between','over','filter',
    'values','limit','offset','materialized','is','like','ilike','interval','group','order','array','row','within',
    'cast','extract','coalesce','nullif','greatest','least','numeric','decimal','varchar','char',
    'count','sum','avg','min','max','string_agg','array_agg','bool_and','bool_or','every','stddev','variance','median',
    'percentile_cont','percentile_disc','mode','round','floor','ceil','ceiling','abs','mod','trunc','sign','power','sqrt',
    'date_trunc','date_part','age','now','to_char','to_date','make_date','make_interval','date','justify_days','justify_interval',
    'lower','upper','initcap','trim','btrim','ltrim','rtrim','replace','substring','substr','left','right','split_part',
    'position','strpos','length','char_length','concat','concat_ws','starts_with','regexp_replace','array_to_string',
    'array_length','cardinality','generate_series','row_number','rank','dense_rank','percent_rank','cume_dist','ntile',
    'lag','lead','first_value','last_value','nth_value','cube','rollup','sets'];
begin
  if not public.is_direction() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;
  if length(v_sql) > 6000 then
    raise exception 'requête trop longue' using errcode = '22023';
  end if;
  -- Textes entre apostrophes réduits à une apostrophe : un préfixe (E'…', U&'…') changerait leur lecture
  v_bare := regexp_replace(v_sql, '''([^'']|'''')*''', '''', 'g');
  if v_bare ~ '[[:alnum:]_&]''' or (length(v_sql) - length(replace(v_sql, '''', ''))) % 2 = 1 then
    raise exception 'texte entre apostrophes mal écrit : un espace avant, une apostrophe doublée à l''intérieur' using errcode = '22023';
  end if;
  -- Contrôles faits sans les textes entre apostrophes (un nom de client peut contenir une parenthèse)
  v_bare := lower(replace(v_bare, '''', ' '));
  if v_bare !~ '^\s*(select|with)\M' then
    raise exception 'une seule requête, qui commence par SELECT ou WITH' using errcode = '22023';
  end if;
  if v_bare ~ '[;"$\\]' or v_bare ~ '--|/\*' then
    raise exception 'caractères refusés : point-virgule, guillemets doubles, dollar, barre oblique inverse, commentaires'
      using errcode = '22023';
  end if;
  if v_bare ~ '\m(pg_|information_schema)' then
    raise exception 'seules les vues de la structure donnée sont lisibles' using errcode = '22023';
  end if;
  for v_word in
    select distinct m[1] from regexp_matches(v_bare, '([^][[:space:](),+*/<>=.:|%!~^&#@?-]+)[[:space:]]*\(', 'g') as m
  loop
    if v_word <> all (v_allowed) then
      raise exception 'fonction non autorisée : %', v_word using errcode = '22023';
    end if;
  end loop;

  -- 201 lignes lues pour savoir s'il en manque ; le retour à la ligne final ferme la sous-requête
  execute format('select coalesce(json_agg(row_to_json(q)), ''[]''::json) from (select * from (%s%s) r limit 201) q',
                 v_sql, E'\n')
    into v_rows;
  return v_rows;
end;
$$;
comment on function public.agent_sql(text) is
  'Agent Direction : une requête SELECT sur les vues du schéma agent_lecture (direction, lecture seule).';

-- La fonction s'exécute avec les seuls droits du rôle agent_lecture
grant agent_lecture to postgres;
grant create on schema public to agent_lecture;
alter function public.agent_sql(text) owner to agent_lecture;
revoke create on schema public from agent_lecture;
revoke all on function public.agent_sql(text) from public, anon, service_role;
grant execute on function public.agent_sql(text) to authenticated;
