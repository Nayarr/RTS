-- =============================================================================
-- Pièces : recherche par n'importe quelle référence, ajout d'une référence, fusion (direction)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Recherche : une ligne par pièce, trouvée par sa désignation, sa marque, sa référence véhicule,
-- son fournisseur ou l'une de ses références (constructeur ou de marque, sans casse ni séparateurs)
-- ---------------------------------------------------------------------------
create or replace function public.search_parts(p_term text, p_limit integer default 200)
returns setof public.parts
language sql
stable
set search_path = ''
as $$
  with term as (
    select lower(btrim(coalesce(p_term, ''))) as text, public.normalize_key(p_term) as key
  ),
  found as (
    select p.id, p.oem_key,
           (t.key <> '' and exists (select 1 from public.part_references r
                                    where r.part_id = p.id and r.ref_key = t.key)) as exact
    from public.parts p
    left join public.suppliers s on s.id = p.supplier_id
    cross join term t
    where p.is_active and not p.is_tire and p.merged_into_id is null
      and (
        t.text = ''
        or position(t.text in lower(p.designation)) > 0
        or position(t.text in lower(coalesce(p.brand, ''))) > 0
        or position(t.text in lower(coalesce(p.vehicle_ref, ''))) > 0
        or position(t.text in lower(coalesce(s.name, ''))) > 0
        or (t.key <> '' and (position(t.key in coalesce(p.manufacturer_key, '')) > 0
                             or position(t.key in coalesce(p.oem_key, '')) > 0))
        or exists (select 1 from public.part_references r
                   where r.part_id = p.id
                     and ((t.key <> '' and position(t.key in r.ref_key) > 0)
                          or (t.text <> '' and position(t.text in lower(coalesce(r.brand, ''))) > 0)))
        or (t.key ~ '[0-9]' and (position(t.key in public.normalize_key(p.designation)) > 0
                                 or position(t.key in public.normalize_key(p.vehicle_ref)) > 0))
      )
  )
  -- Fiches de même référence constructeur (saisies avant la mémoire des achats) : proposées aussi
  select p.*
  from public.parts p
  where p.is_active and not p.is_tire and p.merged_into_id is null
    and (p.id in (select id from found)
         or p.oem_key in (select oem_key from found where oem_key is not null))
  order by exists (select 1 from found f where f.id = p.id and f.exact) desc,
           case when p.oem_key is null then p.designation
                else min(p.designation) over (partition by p.oem_key) end,
           p.oem_key nulls last, p.designation, p.manufacturer_ref
  limit greatest(coalesce(p_limit, 200), 1);
$$;

-- ---------------------------------------------------------------------------
-- Ajout et retrait d'une référence (bureau)
-- ---------------------------------------------------------------------------
-- p_brand vide : référence constructeur ; sinon référence de la marque. Une référence déjà sur une
-- autre pièce est refusée : les deux fiches sont à fusionner.
create function public.add_part_reference(p_part_id uuid, p_ref text, p_brand text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part public.parts;
  v_kind text := case when coalesce(btrim(p_brand), '') = '' then 'oem' else 'brand' end;
  v_key text := public.part_ref_key(p_ref);
  v_other uuid;
  v_id uuid;
begin
  if not public.is_office() then
    raise exception 'Base de pièces modifiable par le bureau seulement' using errcode = '42501';
  end if;
  select * into v_part from public.parts where id = p_part_id;
  if v_part.id is null or v_part.is_tire or v_part.merged_into_id is not null then
    raise exception 'Pièce introuvable' using errcode = 'P0002';
  end if;
  if v_key = '' then
    raise exception 'Référence d''au moins 3 caractères dont un chiffre' using errcode = '22023';
  end if;
  select r.part_id into v_other from public.part_references r
  where r.kind = v_kind and r.ref_key = v_key and r.brand_key = public.normalize_key(p_brand);
  if v_other = p_part_id then
    raise exception 'Référence déjà sur cette pièce' using errcode = '23505';
  elsif v_other is not null then
    raise exception 'Référence déjà sur la pièce « % » : fusionne les deux fiches',
      (select designation from public.parts where id = v_other) using errcode = '23505';
  end if;
  insert into public.part_references (part_id, kind, ref, brand)
  values (p_part_id, v_kind, btrim(p_ref), nullif(btrim(p_brand), ''))
  returning id into v_id;
  -- Première référence constructeur : celle de la fiche
  if v_kind = 'oem' and public.part_ref_key(v_part.oem_ref) = '' then
    update public.parts set oem_ref = btrim(p_ref) where id = p_part_id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.add_part_reference(uuid, text, text) from public, anon;
grant execute on function public.add_part_reference(uuid, text, text) to authenticated;

create function public.remove_part_reference(p_reference_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref public.part_references;
begin
  if not public.is_office() then
    raise exception 'Base de pièces modifiable par le bureau seulement' using errcode = '42501';
  end if;
  delete from public.part_references where id = p_reference_id returning * into v_ref;
  if v_ref.id is null then
    return;
  end if;
  -- Référence affichée sur la fiche : remplacée par une autre de la pièce, ou vidée
  if v_ref.kind = 'oem' then
    update public.parts p
       set oem_ref = (select r.ref from public.part_references r
                      where r.part_id = p.id and r.kind = 'oem' order by r.created_at limit 1)
    where p.id = v_ref.part_id and public.part_ref_key(p.oem_ref) = v_ref.ref_key;
  else
    update public.parts p
       set (manufacturer_ref, brand) = (
         select r.ref, r.brand from public.part_references r
         where r.part_id = p.id and r.kind = 'brand' order by r.created_at limit 1)
    where p.id = v_ref.part_id and public.part_ref_key(p.manufacturer_ref) = v_ref.ref_key
      and public.normalize_key(p.brand) = v_ref.brand_key;
  end if;
end;
$$;
revoke execute on function public.remove_part_reference(uuid) from public, anon;
grant execute on function public.remove_part_reference(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Fusion de deux fiches (direction) : références et achats passent sur la pièce gardée, les lignes
-- d'OR, de devis et de facture brouillon pointent vers elle. Les lignes des factures émises, qui ne
-- changent plus, comptent pour elle (merged_into_id). La fiche fusionnée reste en base, inactive.
-- ---------------------------------------------------------------------------
create function public.merge_parts(p_source uuid, p_kept uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.parts;
  v_kept public.parts;
begin
  if not public.is_direction() then
    raise exception 'Fusion des pièces réservée à la direction' using errcode = '42501';
  end if;
  select * into v_source from public.parts where id = p_source for update;
  select * into v_kept from public.parts where id = p_kept for update;
  if v_source.id is null or v_kept.id is null
     or v_source.merged_into_id is not null or v_kept.merged_into_id is not null then
    raise exception 'Pièce introuvable' using errcode = 'P0002';
  end if;
  if v_source.id = v_kept.id then
    raise exception 'Choisis une autre pièce' using errcode = '22023';
  end if;
  if v_source.is_tire or v_kept.is_tire then
    raise exception 'Les pneus du stock ne se fusionnent pas' using errcode = '22023';
  end if;

  -- Références : celles que la pièce gardée a déjà (même clé) sont retirées de la fiche fusionnée
  delete from public.part_references s
  using public.part_references k
  where s.part_id = p_source and k.part_id = p_kept
    and s.kind = k.kind and s.ref_key = k.ref_key and (s.brand_key = k.brand_key or s.brand_key = '');
  update public.part_references set part_id = p_kept where part_id = p_source;
  update public.part_purchases set part_id = p_kept, updated_at = now() where part_id = p_source;

  -- Fiches déjà fusionnées dans la source : rattachées à la pièce gardée
  update public.parts set merged_into_id = p_kept where merged_into_id = p_source;
  update public.parts
     set merged_into_id = p_kept, is_active = false
  where id = p_source;
  update public.parts
     set is_active = true,
         oem_ref = case when public.part_ref_key(oem_ref) = '' then coalesce(v_source.oem_ref, oem_ref) else oem_ref end,
         sale_price = coalesce(sale_price, v_source.sale_price)
  where id = p_kept;

  -- Lignes : seule la pièce change (contexte système : devis acceptés et OR facturés compris)
  perform set_config('rts.system', 'on', true);
  update public.quote_lines set part_id = p_kept where part_id = p_source;
  update public.ro_lines set part_id = p_kept where part_id = p_source;
  update public.invoice_lines l set part_id = p_kept
  from public.invoices i
  where i.id = l.invoice_id and i.status <> 'issued' and l.part_id = p_source;
  perform set_config('rts.system', '', true);
end;
$$;
revoke execute on function public.merge_parts(uuid, uuid) from public, anon;
grant execute on function public.merge_parts(uuid, uuid) to authenticated;
