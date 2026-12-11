-- =============================================================================
-- Consommables déclarés par le mécano sur l'OR (huile, AdBlue, ampoules…)
--
-- Le mécano choisit un produit et sa quantité : le stock baisse comme quand le bureau l'ajoute,
-- sans jamais bloquer (une cuve vide passe en négatif). Il ne voit ni les prix ni les stocks.
-- La direction règle la liste proposée dans Réglages › Consommables (fluides, ampoules et divers).
-- Produit absent de la liste : le mécano l'écrit, sans stock ni facturation, le bureau le voit sur l'OR.
-- =============================================================================

-- ---------------------------------------------------------------- Liste réglable par la direction
alter table public.consumables
  add column category text not null default 'fluid' check (category in ('fluid', 'other')),
  add column workshop_visible boolean not null default true;
comment on column public.consumables.category is 'Groupe proposé au mécano : fluid (fluides) ou other (ampoules et divers).';
comment on column public.consumables.workshop_visible is 'Proposé au mécano sur son OR.';

-- Produits déjà créés : ce qui ne se compte pas en litres va dans « Ampoules et divers »
update public.consumables set category = 'other' where unit !~* '^\s*(l|litres?)\s*$';

-- ---------------------------------------------------------------- Produit hors liste, noté par le mécano
create table public.ro_free_consumables (
  id              uuid primary key default gen_random_uuid(),
  repair_order_id uuid not null references public.repair_orders (id) on delete cascade,
  label           text not null check (btrim(label) <> '' and length(label) <= 120),
  quantity        numeric(10,2) not null check (quantity > 0),
  created_by      uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now()
);
comment on table public.ro_free_consumables is 'Consommable hors catalogue noté par le mécano : ni stock ni facturation.';
create index ro_free_consumables_ro_idx on public.ro_free_consumables (repair_order_id);

alter table public.ro_free_consumables enable row level security;
create policy ro_free_consumables_select on public.ro_free_consumables for select to authenticated
  using (public.is_office());
create policy ro_free_consumables_delete on public.ro_free_consumables for delete to authenticated
  using (public.is_office());
revoke all on public.ro_free_consumables from anon, authenticated;
grant select, delete on public.ro_free_consumables to authenticated;

-- ---------------------------------------------------------------- Lecture : sans prix ni stock
create function public.workshop_consumables()
returns table (id uuid, name text, unit text, category text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.name, c.unit, c.category
  from public.consumables c
  where c.is_active and c.workshop_visible
    and (public.is_office() or public.current_technician_id() is not null)
  order by c.category, lower(c.name);
$$;

create function public.tech_order_consumables(p_repair_order_id uuid)
returns table (id uuid, name text, quantity numeric, unit text, is_mine boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select x.id, x.name, x.quantity, x.unit, x.created_by is not distinct from auth.uid()
  from (
    select u.id, c.name, u.quantity, u.unit, u.created_by, u.created_at
    from public.ro_consumables u
    join public.consumables c on c.id = u.consumable_id
    where u.repair_order_id = p_repair_order_id
    union all
    select f.id, f.label, f.quantity, null, f.created_by, f.created_at
    from public.ro_free_consumables f
    where f.repair_order_id = p_repair_order_id
  ) x
  where public.is_office()
     or exists (select 1 from public.repair_orders r
                where r.id = p_repair_order_id and r.technician_id = public.current_technician_id())
  order by x.created_at;
$$;

-- ---------------------------------------------------------------- Ajout et retrait par le mécano
-- p_consumable_id : produit de la liste ; sinon p_label : produit écrit à la main.
create function public.tech_add_consumable(
  p_repair_order_id uuid, p_quantity numeric, p_consumable_id uuid default null, p_label text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_repair_order_for_work(p_repair_order_id);
  if p_quantity is null or round(p_quantity, 2) <= 0 then
    raise exception 'Indique la quantité' using errcode = '22023';
  end if;

  if p_consumable_id is not null then
    if not exists (select 1 from public.consumables c
                   where c.id = p_consumable_id and c.is_active and c.workshop_visible) then
      raise exception 'Ce produit n''est plus dans la liste' using errcode = 'P0002';
    end if;
    -- Unité et prix repris du catalogue par la base (ro_consumables_defaults)
    insert into public.ro_consumables (repair_order_id, consumable_id, quantity)
    values (p_repair_order_id, p_consumable_id, p_quantity);
  else
    if btrim(coalesce(p_label, '')) = '' then
      raise exception 'Indique le produit' using errcode = '22023';
    end if;
    insert into public.ro_free_consumables (repair_order_id, label, quantity)
    values (p_repair_order_id, left(btrim(p_label), 120), p_quantity);
  end if;

  perform public.mark_in_progress_if_technician(p_repair_order_id);
end;
$$;

create function public.tech_remove_consumable(p_repair_order_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_repair_order_for_work(p_repair_order_id);
  -- Seulement ce qu'il a noté lui-même : les ajouts du bureau restent
  delete from public.ro_consumables
   where id = p_id and repair_order_id = p_repair_order_id and created_by = auth.uid();
  if not found then
    delete from public.ro_free_consumables
     where id = p_id and repair_order_id = p_repair_order_id and created_by = auth.uid();
    if not found then
      raise exception 'Ce consommable a été ajouté par quelqu''un d''autre' using errcode = '42501';
    end if;
  end if;
end;
$$;

revoke execute on function public.workshop_consumables() from public, anon;
revoke execute on function public.tech_order_consumables(uuid) from public, anon;
revoke execute on function public.tech_add_consumable(uuid, numeric, uuid, text) from public, anon;
revoke execute on function public.tech_remove_consumable(uuid, uuid) from public, anon;
grant execute on function public.workshop_consumables() to authenticated;
grant execute on function public.tech_order_consumables(uuid) to authenticated;
grant execute on function public.tech_add_consumable(uuid, numeric, uuid, text) to authenticated;
grant execute on function public.tech_remove_consumable(uuid, uuid) to authenticated;
