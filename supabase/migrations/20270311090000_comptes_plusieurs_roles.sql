-- =============================================================================
-- Plusieurs rôles par compte, avec bascule de vue
-- =============================================================================
-- profiles.role reste le rôle ACTIF : toutes les règles d'accès (current_app_role, is_office…) en
-- dépendent et ne changent pas. Les droits sont ceux de la vue choisie, jamais l'addition des rôles.
-- profiles.roles liste les rôles attribués par la direction ; set_active_role() bascule entre eux.
-- Direction et bornes restent des comptes à un seul rôle.

alter table public.profiles
  add column roles public.app_role[] not null default '{}',
  add column home_role public.app_role;

comment on column public.profiles.role is
  'Rôle actif du compte (vue en cours) : seul rôle pris en compte par les droits d''accès.';
comment on column public.profiles.roles is
  'Rôles attribués par la direction. Direction et bornes : seules. Le rôle actif en fait toujours partie.';
comment on column public.profiles.home_role is
  'Vue rétablie à chaque connexion (null : la dernière vue choisie reste).';

update public.profiles set roles = array[role];

-- Cohérence des rôles : liste sans doublon, rôle actif dedans, direction et bornes seules.
create function public.profiles_roles_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.role is distinct from old.role and new.roles = old.roles
     and not new.role = any (new.roles) then
    -- Ancienne façon de faire (un seul rôle modifié) : le nouveau rôle remplace la liste
    new.roles := array[new.role];
  end if;
  if new.roles is null or cardinality(new.roles) = 0 then
    new.roles := array[new.role];
  end if;
  new.roles := array(select distinct r from unnest(new.roles) as r order by r);
  if not new.role = any (new.roles) then
    new.role := case when new.home_role = any (new.roles) then new.home_role else new.roles[1] end;
  end if;
  if cardinality(new.roles) > 1 and new.roles && array['direction', 'kiosk', 'kiosk_signature']::public.app_role[] then
    raise exception 'La direction et les bornes ont un seul rôle' using errcode = '22023';
  end if;
  if new.home_role is not null and not new.home_role = any (new.roles) then
    new.home_role := null;
  end if;
  -- Même garde-fou que profiles_keep_one_direction, quand la direction est retirée par la liste
  if tg_op = 'UPDATE' and old.role = 'direction' and old.is_active and new.role <> 'direction'
     and not exists (select 1 from public.profiles where role = 'direction' and is_active and id <> old.id) then
    raise exception 'Impossible : il doit rester au moins un compte Direction actif' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke execute on function public.profiles_roles_sync() from public, anon, authenticated;

create trigger profiles_roles_sync
  before insert or update of role, roles, home_role on public.profiles
  for each row execute function public.profiles_roles_sync();

alter table public.profiles
  add constraint profiles_role_attributed check (role = any (roles));

-- Rôles du compte connecté (notifications de tous ses rôles, quelle que soit la vue).
create function public.current_app_roles()
returns public.app_role[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.roles from public.profiles p where p.id = auth.uid() and p.is_active), '{}');
$$;

revoke execute on function public.current_app_roles() from public, anon;
grant execute on function public.current_app_roles() to authenticated;

-- Bascule de vue : seulement vers un rôle attribué au compte.
create function public.set_active_role(p_role public.app_role)
returns public.app_role
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set role = p_role
  where id = auth.uid() and is_active and p_role = any (roles);
  if not found then
    raise exception 'Ce rôle n''est pas attribué à ton compte' using errcode = '42501';
  end if;
  return p_role;
end;
$$;

revoke execute on function public.set_active_role(public.app_role) from public, anon;
grant execute on function public.set_active_role(public.app_role) to authenticated;

-- Notifications : celles de tous les rôles du compte, pas seulement de la vue en cours.
drop policy notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (recipient_profile_id = auth.uid() or recipient_role = any (public.current_app_roles()));

-- Notifications push : envoyées à chaque compte qui a le rôle, quelle que soit sa vue.
create or replace function public.profiles_with_roles(p_roles public.app_role[])
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(id), '{}') from public.profiles where roles && p_roles and is_active;
$$;

-- Salarié d'une ligne de facture : un compte qui a le rôle direction ou réception.
do $migration$
declare
  v_def text := pg_get_functiondef('public.set_invoice_line_employee(uuid, uuid, uuid)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def,
    'where id = p_profile_id and role in (''direction'', ''reception''))',
    'where id = p_profile_id and roles && array[''direction'', ''reception'']::public.app_role[])');
  if v_new = v_def then
    raise exception 'set_invoice_line_employee : contrôle du salarié introuvable';
  end if;
  execute v_new;
end;
$migration$;

-- Comptable sans rôle technicien : fiche hors planning (un technicien-comptable reste au planning).
-- La bascule de vue (changement de profiles.role seul) ne touche plus la fiche.
create or replace function public.technicians_accountant_off_planning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.profiles p
    where p.id = new.profile_id and 'accountant' = any (p.roles) and not 'technician' = any (p.roles)
  ) then
    new.exclude_from_planning := true;
  end if;
  return new;
end;
$$;

drop trigger profiles_accountant_off_planning on public.profiles;

create trigger profiles_accountant_off_planning
  after insert on public.profiles
  for each row when ('accountant' = any (new.roles) and not 'technician' = any (new.roles))
  execute function public.profiles_accountant_off_planning();

create trigger profiles_accountant_off_planning_roles
  after update of role, roles on public.profiles
  for each row when (new.roles is distinct from old.roles
                     and 'accountant' = any (new.roles) and not 'technician' = any (new.roles))
  execute function public.profiles_accountant_off_planning();
