-- =============================================================================
-- Fiches clients : le comptable les lit, sans rien y modifier
--   - création et modification des clients : direction et réception seulement (le comptable
--     les avait pour compléter un client depuis un devis ou une facture) ;
--   - devis : le comptable choisit un client et un véhicule déjà en base, il n'en crée plus ;
--   - fiche véhicule : vidanges hors atelier, renouvellements d'échéances et anciens
--     propriétaires lisibles par le comptable, comme le reste de la fiche.
-- Le rôle pris en compte est le rôle actif : un compte comptable et direction, en direction,
-- garde tous ses droits.
-- =============================================================================

alter policy clients_insert on public.clients with check (public.is_office());
alter policy clients_update on public.clients using (public.is_office()) with check (public.is_office());

create policy vehicle_oil_changes_accountant_read on public.vehicle_oil_changes
  for select to authenticated using (public.is_accountant());
create policy vehicle_deadline_renewals_accountant_read on public.vehicle_deadline_renewals
  for select to authenticated using (public.is_accountant());
create policy vehicle_owner_changes_accountant_read on public.vehicle_owner_changes
  for select to authenticated using (public.is_accountant());

-- Devis sans OR : un client (ou un véhicule) inconnu n'est créé que par le bureau.
create or replace function public.create_quote(
  p_client_name text,
  p_plate text default null,
  p_vehicle_type public.vehicle_type default 'pl'
)
returns public.quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client_id uuid;
  v_vehicle public.vehicles;
  v_quote public.quotes;
begin
  perform public.assert_billing();
  if coalesce(btrim(p_client_name), '') = '' then
    raise exception 'Indique le client' using errcode = '22023';
  end if;

  select id into v_client_id from public.clients where name_key = public.normalize_key(p_client_name);
  if v_client_id is null then
    if not public.is_office() then
      raise exception 'Client inconnu : sa fiche est créée par la réception ou la direction'
        using errcode = '42501';
    end if;
    insert into public.clients (name) values (btrim(p_client_name)) returning id into v_client_id;
  end if;

  if public.normalize_key(coalesce(p_plate, '')) <> '' then
    select * into v_vehicle from public.vehicles where plate_key = public.normalize_key(p_plate);
    if not found then
      if not public.is_office() then
        raise exception 'Véhicule inconnu : sa fiche est créée par la réception ou la direction'
          using errcode = '42501';
      end if;
      insert into public.vehicles (plate, vehicle_type, client_id)
      values (upper(btrim(p_plate)), p_vehicle_type, v_client_id)
      returning * into v_vehicle;
    elsif v_vehicle.client_id is null and public.is_office() then
      -- Véhicule sans client : rattaché par le bureau seulement (le comptable ne modifie pas la fiche)
      update public.vehicles set client_id = v_client_id where id = v_vehicle.id returning * into v_vehicle;
    end if;
  end if;

  insert into public.quotes (client_id, vehicle_id, vehicle_type, created_by)
  values (v_client_id, v_vehicle.id, coalesce(v_vehicle.vehicle_type, p_vehicle_type), auth.uid())
  returning * into v_quote;
  return v_quote;
end;
$$;
