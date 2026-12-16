-- =============================================================================
-- Pièces : mémoire des achats
--
-- Une pièce (public.parts) est un groupe d'équivalence : ses références (constructeur ou de marque)
-- sont dans part_references, ses achats dans part_purchases.
-- - Références comparées sans casse, espaces, tirets ni points (normalize_key) : « hu 711-x » = « HU711X ».
--   Une référence constructeur appartient à une seule pièce ; une référence de marque aussi (pour une
--   même marque).
-- - Un achat est une pièce posée sur un OR (ligne de pièce de ro_lines avec un prix d'achat), daté du
--   jour où la ligne est ajoutée. Un devis n'est jamais un achat. L'achat suit la ligne : modifiée, il
--   est mis à jour ; supprimée, il disparaît.
-- - Ligne d'OR avec une référence déjà connue : rattachée à la pièce existante, ses nouvelles
--   références y sont ajoutées. Rien de connu : nouvelle pièce.
-- - Les fiches regroupées (reprise, fusion) restent en base, inactives, avec merged_into_id : les
--   lignes des factures émises, qui ne peuvent plus changer, gardent leur part_id et comptent pour la
--   pièce gardée.
-- - Le prix de vente reste sur la pièce, modifiable. Pas de stock. Les pneus (is_tire) ne changent pas.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Pièce regroupée dans une autre
-- ---------------------------------------------------------------------------
alter table public.parts
  add column merged_into_id uuid references public.parts (id) on delete set null,
  add constraint parts_merged_into_self check (merged_into_id is distinct from id);
comment on column public.parts.merged_into_id is
  'Pièce gardée quand cette fiche a été regroupée (reprise ou fusion) : fiche inactive, ses lignes comptent pour la pièce gardée.';
create index parts_merged_into_idx on public.parts (merged_into_id) where merged_into_id is not null;

-- Pièce gardée d'une fiche (elle-même si elle n'a pas été regroupée)
create function public.part_root(p_part_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p.merged_into_id, p.id) from public.parts p where p.id = p_part_id;
$$;
revoke execute on function public.part_root(uuid) from public, anon;
grant execute on function public.part_root(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Références d'une pièce
-- ---------------------------------------------------------------------------
create table public.part_references (
  id          uuid primary key default gen_random_uuid(),
  part_id     uuid not null references public.parts (id) on delete cascade,
  kind        text not null check (kind in ('oem', 'brand')),
  ref         text not null check (btrim(ref) <> '' and char_length(ref) <= 120),
  ref_key     text generated always as (public.normalize_key(ref)) stored,
  brand       text check (char_length(brand) <= 120),
  brand_key   text generated always as (public.normalize_key(brand)) stored,
  created_at  timestamptz not null default now(),
  constraint part_references_key_check check (ref_key <> ''),
  constraint part_references_oem_without_brand check (kind = 'brand' or brand is null)
);
comment on table public.part_references is
  'Références d''une pièce : constructeur (oem) ou de marque (brand, avec la marque). Apprises des achats.';
create unique index part_references_unique on public.part_references (kind, ref_key, brand_key);
create index part_references_part_idx on public.part_references (part_id);
create index part_references_ref_key_idx on public.part_references (ref_key);

-- ---------------------------------------------------------------------------
-- Achats : pièces posées sur les OR
-- ---------------------------------------------------------------------------
create table public.part_purchases (
  id                uuid primary key default gen_random_uuid(),
  part_id           uuid not null references public.parts (id) on delete cascade,
  ro_line_id        uuid not null unique references public.ro_lines (id) on delete cascade,
  repair_order_id   uuid not null references public.repair_orders (id) on delete cascade,
  supplier_id       uuid references public.suppliers (id) on delete set null,
  brand             text,
  manufacturer_ref  text,
  oem_ref           text,
  purchased_on      date not null,
  unit_price        numeric(12,2) not null check (unit_price >= 0),
  quantity          numeric(10,2) not null check (quantity > 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.part_purchases is
  'Achats d''une pièce : une ligne de pièce d''OR avec un prix d''achat, datée du jour de son ajout.';
create index part_purchases_part_idx on public.part_purchases (part_id, purchased_on);
create index part_purchases_supplier_idx on public.part_purchases (supplier_id);

-- Lecture : bureau et comptable (comme les pièces) ; écriture par la base seulement
alter table public.part_references enable row level security;
alter table public.part_purchases enable row level security;
create policy part_references_select on public.part_references for select to authenticated
  using (public.is_office() or public.is_accountant());
create policy part_purchases_select on public.part_purchases for select to authenticated
  using (public.is_office() or public.is_accountant());
revoke all on public.part_references, public.part_purchases from anon;
grant select on public.part_references, public.part_purchases to authenticated;

-- Clé d'une référence qui identifie une pièce : au moins 3 caractères dont un chiffre (« NC »,
-- « divers » ou « 1 » ne rattachent rien). Vide sinon.
create function public.part_ref_key(p_ref text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when length(k) >= 3 and k ~ '[0-9]' then k else '' end
  from (select public.normalize_key(p_ref) as k) x;
$$;
revoke execute on function public.part_ref_key(text) from public, anon;
grant execute on function public.part_ref_key(text) to authenticated;

-- Références d'une saisie ajoutées à une pièce (une référence déjà rattachée à une autre pièce y reste).
-- Usage interne.
create function public.part_add_references(p_part_id uuid, p_oem_ref text, p_brand text, p_manufacturer_ref text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_part_id;
  v_oem text := public.part_ref_key(p_oem_ref);
  v_ref text := public.part_ref_key(p_manufacturer_ref);
  v_brand text := public.normalize_key(p_brand);
begin
  if v_oem <> '' then
    insert into public.part_references (part_id, kind, ref)
    values (v_id, 'oem', btrim(p_oem_ref))
    on conflict do nothing;
    update public.parts set oem_ref = btrim(p_oem_ref)
    where id = v_id and oem_ref is null
      and exists (select 1 from public.part_references r
                  where r.part_id = v_id and r.kind = 'oem' and r.ref_key = v_oem);
  end if;
  if v_ref <> '' then
    -- Référence déjà connue sans marque : la marque saisie la complète
    if v_brand <> '' and not exists (select 1 from public.part_references r
                                     where r.kind = 'brand' and r.ref_key = v_ref and r.brand_key = v_brand) then
      update public.part_references set brand = btrim(p_brand)
      where part_id = v_id and kind = 'brand' and ref_key = v_ref and brand_key = '';
    end if;
    if not exists (select 1 from public.part_references r
                   where r.part_id = v_id and r.kind = 'brand' and r.ref_key = v_ref
                     and (r.brand_key = v_brand or v_brand = '')) then
      insert into public.part_references (part_id, kind, ref, brand)
      values (v_id, 'brand', btrim(p_manufacturer_ref), nullif(btrim(p_brand), ''))
      on conflict do nothing;
    end if;
  end if;
end;
$$;
revoke execute on function public.part_add_references(uuid, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Pièce d'une ligne : retrouvée par ses références, créée sinon ; références apprises
-- ---------------------------------------------------------------------------
-- Usage interne (déclencheurs, reprise, resolve_part). p_part_id : pièce déjà choisie (gardée, ses
-- nouvelles références y sont ajoutées). Renvoie null sans pièce choisie ni référence.
create function public.part_link(
  p_part_id uuid, p_designation text, p_oem_ref text, p_brand text, p_manufacturer_ref text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_tire boolean := false;
  v_oem text := public.part_ref_key(p_oem_ref);
  v_ref text := public.part_ref_key(p_manufacturer_ref);
  v_brand text := public.normalize_key(p_brand);
begin
  if p_part_id is not null then
    select coalesce(p.merged_into_id, p.id), p.is_tire into v_id, v_tire from public.parts p where p.id = p_part_id;
    -- Pneu du stock : hors de la mémoire des achats
    if v_tire then
      return p_part_id;
    end if;
  end if;

  -- Référence constructeur connue
  if v_id is null and v_oem <> '' then
    select r.part_id into v_id from public.part_references r where r.kind = 'oem' and r.ref_key = v_oem;
  end if;
  -- Référence de marque connue (même marque ; sans marque saisie : si une seule pièce l'a)
  if v_id is null and v_ref <> '' then
    select r.part_id into v_id from public.part_references r
    where r.kind = 'brand' and r.ref_key = v_ref and r.brand_key = v_brand;
    if v_id is null and v_brand = '' then
      select min(r.part_id::text)::uuid into v_id from public.part_references r
      where r.kind = 'brand' and r.ref_key = v_ref
      having count(distinct r.part_id) = 1;
    end if;
  end if;
  v_id := coalesce(public.part_root(v_id), v_id);

  if v_id is null then
    if v_oem = '' and v_ref = '' then
      return null;
    end if;
    insert into public.parts (designation, oem_ref, manufacturer_ref, brand)
    values (coalesce(nullif(btrim(p_designation), ''), 'Pièce'), nullif(btrim(p_oem_ref), ''),
            nullif(btrim(p_manufacturer_ref), ''), nullif(btrim(p_brand), ''))
    returning id into v_id;
    perform set_config('rts.part_created', v_id::text, true);
  end if;

  perform public.part_add_references(v_id, p_oem_ref, p_brand, p_manufacturer_ref);
  return v_id;
end;
$$;
revoke execute on function public.part_link(uuid, text, text, text, text) from public, anon, authenticated;

-- Pièce d'une saisie du bureau (devis, facture, OR) : par ses références, sinon une pièce sans
-- référence de même désignation, sinon nouvelle pièce. created : pièce créée par cet appel.
create function public.resolve_part(
  p_designation text, p_oem_ref text default null, p_brand text default null,
  p_manufacturer_ref text default null, p_part_id uuid default null
)
returns table (part_id uuid, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_office() then
    raise exception 'Base de pièces modifiable par le bureau seulement' using errcode = '42501';
  end if;
  if coalesce(btrim(p_designation), '') = '' then
    raise exception 'Indique la désignation' using errcode = '22023';
  end if;
  perform set_config('rts.part_created', '', true);
  v_id := public.part_link(p_part_id, p_designation, p_oem_ref, p_brand, p_manufacturer_ref);
  if v_id is null then
    select p.id into v_id from public.parts p
    where p.is_active and not p.is_tire and p.merged_into_id is null
      and lower(btrim(p.designation)) = lower(btrim(p_designation))
      and not exists (select 1 from public.part_references r where r.part_id = p.id)
    order by p.updated_at desc
    limit 1;
  end if;
  if v_id is null then
    insert into public.parts (designation) values (btrim(p_designation)) returning id into v_id;
    perform set_config('rts.part_created', v_id::text, true);
  end if;
  update public.parts set is_active = true where id = v_id and not is_active;
  return query select v_id, coalesce(current_setting('rts.part_created', true), '') = v_id::text;
end;
$$;
revoke execute on function public.resolve_part(text, text, text, text, uuid) from public, anon;
grant execute on function public.resolve_part(text, text, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Lignes de pièce des OR : pièce retrouvée, achat enregistré
-- ---------------------------------------------------------------------------
create function public.ro_lines_part_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.line_type = 'part'
     and (tg_op = 'INSERT'
          or new.part_id is distinct from old.part_id
          or new.oem_ref is distinct from old.oem_ref
          or new.manufacturer_ref is distinct from old.manufacturer_ref
          or new.brand is distinct from old.brand
          or new.line_type is distinct from old.line_type) then
    new.part_id := coalesce(
      public.part_link(new.part_id, new.description, new.oem_ref, new.brand, new.manufacturer_ref),
      new.part_id);
  end if;
  return new;
end;
$$;
revoke execute on function public.ro_lines_part_link() from public, anon, authenticated;

create trigger ro_lines_part_link
  before insert or update on public.ro_lines
  for each row execute function public.ro_lines_part_link();

create function public.ro_lines_part_purchase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part uuid;
begin
  if new.line_type = 'part' and new.part_id is not null and new.purchase_price is not null then
    select coalesce(p.merged_into_id, p.id) into v_part from public.parts p where p.id = new.part_id and not p.is_tire;
  end if;
  if v_part is null then
    delete from public.part_purchases where ro_line_id = new.id;
    return null;
  end if;
  insert into public.part_purchases (part_id, ro_line_id, repair_order_id, supplier_id, brand, manufacturer_ref,
                                     oem_ref, purchased_on, unit_price, quantity)
  values (v_part, new.id, new.repair_order_id, new.supplier_id, new.brand, new.manufacturer_ref, new.oem_ref,
          (new.created_at at time zone 'Europe/Paris')::date, new.purchase_price, new.quantity)
  on conflict (ro_line_id) do update
    set part_id = excluded.part_id, repair_order_id = excluded.repair_order_id,
        supplier_id = excluded.supplier_id, brand = excluded.brand,
        manufacturer_ref = excluded.manufacturer_ref, oem_ref = excluded.oem_ref,
        unit_price = excluded.unit_price, quantity = excluded.quantity, updated_at = now();
  return null;
end;
$$;
revoke execute on function public.ro_lines_part_purchase() from public, anon, authenticated;

create trigger ro_lines_part_purchase
  after insert or update on public.ro_lines
  for each row execute function public.ro_lines_part_purchase();

-- ---------------------------------------------------------------------------
-- Fiche saisie ou modifiée (page des pièces) : ses références suivent
-- ---------------------------------------------------------------------------
create function public.parts_sync_references()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_tire and new.merged_into_id is null then
    perform public.part_add_references(new.id, new.oem_ref, new.brand, new.manufacturer_ref);
  end if;
  return null;
end;
$$;
revoke execute on function public.parts_sync_references() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Statistiques : les lignes des fiches regroupées comptent pour la pièce gardée
-- ---------------------------------------------------------------------------
create or replace view public.v_part_stats
with (security_invoker = on) as
select
  p.id,
  p.designation,
  p.vehicle_ref,
  p.manufacturer_ref,
  p.brand,
  p.oem_ref,
  p.supplier_id,
  sp.name as supplier_name,
  p.purchase_price,
  p.shipping_cost,
  p.margin_kind,
  p.margin_value,
  p.sale_price,
  coalesce(s.invoices_count, 0) as invoices_count,
  coalesce(q.quotes_count, 0) as quotes_count,
  coalesce(s.quantity_sold, 0) as quantity_sold,
  coalesce(s.revenue_ht, 0) as revenue_ht,
  coalesce(s.margin_ht, 0) as margin_ht,
  s.last_sold_at
from public.parts p
left join public.suppliers sp on sp.id = p.supplier_id
left join lateral (
  select count(distinct il.invoice_id) as invoices_count,
         sum(il.quantity) as quantity_sold,
         sum(il.net_ht) as revenue_ht,
         sum(il.net_ht - coalesce(il.purchase_price, 0) * il.quantity - coalesce(il.shipping_cost, 0)) as margin_ht,
         max(i.issued_at) as last_sold_at
  from public.invoice_lines il
  join public.invoices i on i.id = il.invoice_id
  join public.parts lp on lp.id = il.part_id
  where coalesce(lp.merged_into_id, lp.id) = p.id and i.status = 'issued'
    and i.issued_at >= public.go_live_at() and not i.stats_excluded
) s on true
left join lateral (
  select count(distinct ql.quote_id) as quotes_count
  from public.quote_lines ql
  join public.parts lp on lp.id = ql.part_id
  where coalesce(lp.merged_into_id, lp.id) = p.id
) q on true
where p.is_active and not p.is_tire;

-- ---------------------------------------------------------------------------
-- Reprise de l'existant
-- ---------------------------------------------------------------------------
-- 1. Fiches regroupées : même référence constructeur, ou même référence de marque (même marque).
--    Seules les références d'au moins 3 caractères avec un chiffre comptent (part_ref_key).
-- 2. Pièce gardée : fiche active d'abord, puis la plus utilisée sur les lignes, puis la plus récente.
--    Les autres deviennent inactives, avec merged_into_id.
-- 3. Références de toutes les fiches du groupe rattachées à la pièce gardée.
-- 4. Lignes de pièce des OR avec un prix d'achat : achats (pièce de la ligne, ou retrouvée par ses
--    références ; les lignes elles-mêmes ne changent pas).
do $migration$
declare
  v_changed integer;
begin
  create temporary table reprise_parts on commit drop as
  select p.id, p.id::text as comp,
         p.is_active,
         p.updated_at,
         (select count(*) from public.ro_lines l where l.part_id = p.id)
         + (select count(*) from public.quote_lines l where l.part_id = p.id)
         + (select count(*) from public.invoice_lines l where l.part_id = p.id) as uses
  from public.parts p
  where not p.is_tire and p.merged_into_id is null;

  create temporary table reprise_keys on commit drop as
  select p.id, 'O:' || public.part_ref_key(p.oem_ref) as k
  from public.parts p join reprise_parts r on r.id = p.id
  where public.part_ref_key(p.oem_ref) <> ''
  union
  select p.id, 'M:' || public.part_ref_key(p.manufacturer_ref) || '|' || public.normalize_key(p.brand)
  from public.parts p join reprise_parts r on r.id = p.id
  where public.part_ref_key(p.manufacturer_ref) <> '';

  -- Composantes connexes : chaque fiche prend le plus petit identifiant de son groupe
  loop
    with key_comp as (
      select k.k, min(r.comp) as comp from reprise_keys k join reprise_parts r on r.id = k.id group by k.k
    ),
    new_comp as (
      select k.id, min(kc.comp) as comp from reprise_keys k join key_comp kc on kc.k = k.k group by k.id
    )
    update reprise_parts r set comp = n.comp
    from new_comp n
    where n.id = r.id and n.comp < r.comp;
    get diagnostics v_changed = row_count;
    exit when v_changed = 0;
  end loop;

  create temporary table reprise_kept on commit drop as
  select distinct on (comp) comp, id as kept
  from reprise_parts
  order by comp, is_active desc, uses desc, updated_at desc, id;

  update public.parts p
     set merged_into_id = k.kept, is_active = false
  from reprise_parts r
  join reprise_kept k on k.comp = r.comp
  where p.id = r.id and r.id <> k.kept;

  -- Pièce gardée active si une fiche du groupe l'était ; sa référence constructeur si elle n'en a pas
  update public.parts p
     set is_active = true
  from reprise_kept k
  where p.id = k.kept and not p.is_active
    and exists (select 1 from reprise_parts r where r.comp = k.comp and r.is_active);
  update public.parts p
     set oem_ref = coalesce((select m.oem_ref from public.parts m join reprise_parts r on r.id = m.id
                             where r.comp = k.comp and public.part_ref_key(m.oem_ref) <> ''
                             order by r.is_active desc, r.uses desc, r.updated_at desc limit 1), p.oem_ref)
  from reprise_kept k
  where p.id = k.kept and public.part_ref_key(p.oem_ref) = '';

  -- Références (la pièce gardée d'abord, puis les fiches les plus utilisées)
  insert into public.part_references (part_id, kind, ref)
  select k.kept, 'oem', btrim(m.oem_ref)
  from public.parts m
  join reprise_parts r on r.id = m.id
  join reprise_kept k on k.comp = r.comp
  where public.part_ref_key(m.oem_ref) <> ''
  order by (m.id = k.kept) desc, r.uses desc, r.updated_at desc
  on conflict do nothing;

  insert into public.part_references (part_id, kind, ref, brand)
  select k.kept, 'brand', btrim(m.manufacturer_ref), nullif(btrim(m.brand), '')
  from public.parts m
  join reprise_parts r on r.id = m.id
  join reprise_kept k on k.comp = r.comp
  where public.part_ref_key(m.manufacturer_ref) <> ''
  order by (m.id = k.kept) desc, r.uses desc, r.updated_at desc
  on conflict do nothing;
end;
$migration$;

-- Achats : lignes de pièce des OR avec un prix d'achat
insert into public.part_purchases (part_id, ro_line_id, repair_order_id, supplier_id, brand, manufacturer_ref,
                                   oem_ref, purchased_on, unit_price, quantity)
select x.part_id, l.id, l.repair_order_id, l.supplier_id, l.brand, l.manufacturer_ref, l.oem_ref,
       (l.created_at at time zone 'Europe/Paris')::date, l.purchase_price, l.quantity
from public.ro_lines l
cross join lateral (
  select public.part_link(l.part_id, l.description, l.oem_ref, l.brand, l.manufacturer_ref) as part_id
) x
where l.line_type = 'part' and l.purchase_price is not null and x.part_id is not null
  and not exists (select 1 from public.parts t where t.id = x.part_id and t.is_tire)
order by l.created_at;

-- Créé après la reprise : les fiches regroupées n'apportent pas leurs références deux fois
create trigger parts_sync_references
  after insert or update of oem_ref, manufacturer_ref, brand on public.parts
  for each row execute function public.parts_sync_references();
