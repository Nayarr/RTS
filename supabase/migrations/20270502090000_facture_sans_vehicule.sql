-- =============================================================================
-- Facture libre : sans OR ni véhicule (une pièce, de l'huile, de l'essence vendues au comptoir)
--   * Créée par la direction seulement (create_free_invoice), contrôle fait dans la base.
--   * Les autres rôles ne créent plus de facture en écriture directe, et ne détachent plus un brouillon de son OR,
--     de son contrat ou de son client. Contrats, locations, parking, stationnement, ventes et copies : inchangés,
--     ils passent par leurs fonctions.
--   * Rentabilité par client : ces factures y comptent, sur une ligne « Sans véhicule ».
-- Ensuite c'est une facture comme les autres : lignes, émission, envoi, paiement, avoir, exports.
-- =============================================================================

-- Rattachée à rien : ni OR, ni contrat, ni location, ni parking, ni véhicule. Les factures reprises de l'ancienne
-- appli n'en sont pas.
create function public.invoice_is_free(p_invoice_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.invoices i
    where i.id = p_invoice_id and not i.is_legacy_import and i.legacy_id is null
      and coalesce(btrim(i.vehicle_label), '') = ''
      and i.maintenance_contract_id is null and i.rental_id is null and i.parking_contract_id is null
      and not exists (select 1 from public.invoice_repair_orders iro where iro.invoice_id = i.id));
$$;
revoke execute on function public.invoice_is_free(uuid) from public, anon;
grant execute on function public.invoice_is_free(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Création (direction)
-- ---------------------------------------------------------------------------

alter table public.creation_requests
  drop constraint creation_requests_kind_check,
  add constraint creation_requests_kind_check
    check (kind in ('repair_order', 'appointment', 'quote', 'contract', 'free_invoice'));

-- Client choisi dans la liste (p_client_id), ou son nom : fiche retrouvée, sinon créée, comme pour un devis.
create function public.create_free_invoice(
  p_client_id uuid default null,
  p_client_name text default null,
  p_request_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client public.clients;
  v_invoice_id uuid;
begin
  -- Rôle actif du compte : la direction n'en a qu'un
  if not public.is_direction() then
    raise exception 'Seule la direction crée une facture sans véhicule' using errcode = '42501';
  end if;
  -- Même saisie déjà enregistrée : le même brouillon est renvoyé
  v_invoice_id := public.claim_creation_request(p_request_id, 'free_invoice');
  if exists (select 1 from public.invoices where id = v_invoice_id) then
    return v_invoice_id;
  end if;

  if p_client_id is not null then
    select * into v_client from public.clients where id = p_client_id;
    if not found then
      raise exception 'Client introuvable' using errcode = 'P0002';
    end if;
  elsif public.normalize_key(coalesce(p_client_name, '')) = '' then
    raise exception 'Indique le client' using errcode = '22023';
  else
    select * into v_client from public.clients where name_key = public.normalize_key(p_client_name);
    if not found then
      insert into public.clients (name) values (btrim(p_client_name)) returning * into v_client;
    end if;
  end if;
  if v_client.archived_at is not null then
    raise exception 'Client archivé (%) : réactive sa fiche d''abord', v_client.name using errcode = 'P0001';
  end if;

  insert into public.invoices (client_id, created_by) values (v_client.id, auth.uid()) returning id into v_invoice_id;
  -- Pas de travaux à l'atelier : « Fournitures et recyclage » s'ajoute à la main si besoin
  delete from public.invoice_lines where invoice_id = v_invoice_id;
  perform public.record_creation_request(p_request_id, 'free_invoice', v_invoice_id);
  return v_invoice_id;
end;
$$;
revoke execute on function public.create_free_invoice(uuid, text, uuid) from public, anon;
grant execute on function public.create_free_invoice(uuid, text, uuid) to authenticated;

-- Copie d'une facture libre : c'en est une autre, donc réservée aussi à la direction
do $$
declare
  -- Fins de ligne Windows (migration envoyée depuis Windows) retirées : le texte cherché est en LF
  v_def text := replace(pg_get_functiondef('public.duplicate_invoice(uuid)'::regprocedure), chr(13), '');
  v_new text := replace(v_def,
    E'  order by position;\n  return v_id;\n',
    E'  order by position;\n\n'
    || E'  if public.invoice_is_free(v_id) and not public.is_direction() then\n'
    || E'    raise exception ''Seule la direction crée une facture sans véhicule'' using errcode = ''42501'';\n'
    || E'  end if;\n  return v_id;\n');
begin
  if v_new = v_def then
    raise exception 'duplicate_invoice : texte à remplacer introuvable';
  end if;
  execute v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Écriture directe par l'API
-- ---------------------------------------------------------------------------

-- Sans « security definer » : dans les fonctions de facturation, current_user est leur propriétaire et rien ne
-- change ; en écriture directe, c'est « authenticated ».
create function public.invoices_direct_write_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' or public.is_direction() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    raise exception 'Seule la direction crée une facture sans véhicule' using errcode = '42501';
  end if;
  if (new.client_id, new.vehicle_label, new.maintenance_contract_id, new.rental_id, new.parking_contract_id,
      new.parking_period_start)
     is distinct from
     (old.client_id, old.vehicle_label, old.maintenance_contract_id, old.rental_id, old.parking_contract_id,
      old.parking_period_start) then
    raise exception 'Seule la direction change le client ou le véhicule d''une facture' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_direct_write_guard() from public, anon, authenticated;
create trigger invoices_direct_write_guard before insert or update on public.invoices
  for each row execute function public.invoices_direct_write_guard();

-- Brouillon supprimé : ses liens partent en cascade, au nom du propriétaire de la table (pas concerné)
create function public.invoice_repair_orders_direct_write_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and not public.is_direction() then
    raise exception 'Seule la direction détache une facture de son OR' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke execute on function public.invoice_repair_orders_direct_write_guard() from public, anon, authenticated;
create trigger invoice_repair_orders_direct_write_guard before update or delete on public.invoice_repair_orders
  for each row execute function public.invoice_repair_orders_direct_write_guard();

-- ---------------------------------------------------------------------------
-- Rentabilité par client : une ligne « Sans véhicule » (vehicle_id null, aucun OR)
-- ---------------------------------------------------------------------------

do $$
declare
  v_def text := replace(pg_get_functiondef('public.profitability_report(date, date)'::regprocedure), chr(13), '');
  v_step text;
  v_new text;
begin
  v_step := replace(v_def,
    E'  )\n  select\n    ro.client_id,\n',
    E'  ),\n  free as (\n'
    || E'    -- Factures sans OR ni véhicule ; avoir partiel : le prix d''achat reste payé\n'
    || E'    select e.client_id as id,\n'
    || E'           sum(round(e.labor_ht * k.share, 2)) as labor, sum(round(e.parts_ht * k.share, 2)) as parts,\n'
    || E'           sum(round(e.parts_margin_ht - e.parts_ht * (1 - k.share), 2)) as margin, sum(e.billed_hours) as hours,\n'
    || E'           sum(round(e.parking_ht * k.share, 2)) as parking, sum(round(e.rental_ht * k.share, 2)) as rental,\n'
    || E'           sum(round(e.vehicle_sale_ht * k.share, 2)) as sale\n'
    || E'    from public.v_invoice_line_economics e\n'
    || E'    join (\n'
    || E'      select i.id, public.invoice_kept_share(i.id, i.total_ttc) as share\n'
    || E'      from public.invoices i where i.status = ''issued'' and public.invoice_is_free(i.id)\n'
    || E'    ) k on k.id = e.invoice_id\n'
    || E'    where k.share > 0\n'
    -- Ligne rattachée à un OR : déjà comptée sur son véhicule
    || E'      and e.repair_order_id is null\n'
    || E'      and (p_from is null or e.issued_at >= (p_from::timestamp at time zone ''Europe/Paris''))\n'
    || E'      and (p_to is null or e.issued_at < (p_to::timestamp at time zone ''Europe/Paris''))\n'
    || E'    group by e.client_id\n'
    || E'  )\n  select x.* from (\n  select\n    ro.client_id,\n');
  if v_step = v_def then
    raise exception 'profitability_report : début de la requête introuvable';
  end if;
  v_new := replace(v_step,
    E'  group by ro.client_id, c.name, ro.vehicle_id, v.plate\n  order by sum(p.labor_ht + p.parts_ht + p.parking_ht + p.rental_ht + p.vehicle_sale_ht) desc, v.plate;\n',
    E'  group by ro.client_id, c.name, ro.vehicle_id, v.plate\n'
    || E'  union all\n'
    || E'  select f.id, c.name, null::uuid, ''Sans véhicule'', 0::bigint, f.labor, f.parts, f.margin,\n'
    || E'         f.parking, f.rental, f.sale, f.hours, 0::numeric,\n'
    || E'         coalesce(u.amount, 0)\n'
    || E'  from free f\n'
    || E'  join public.clients c on c.id = f.id\n'
    || E'  left join unpaid u on u.client_id = f.id\n'
    || E'  ) x(client_id, client_name, vehicle_id, plate, ro_count, labor_ht, parts_ht, parts_margin_ht, parking_ht,\n'
    || E'      rental_ht, vehicle_sale_ht, billed_hours, worked_hours, client_unpaid_ttc)\n'
    || E'  order by x.labor_ht + x.parts_ht + x.parking_ht + x.rental_ht + x.vehicle_sale_ht desc, x.plate;\n');
  if v_new = v_step then
    raise exception 'profitability_report : fin de la requête introuvable';
  end if;
  execute v_new;
end;
$$;
