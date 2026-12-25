-- =============================================================================
-- Bouton « Divers » des devis et factures : lignes prêtes à ajouter, réglées par la direction
--   * Catalogue misc_lines : libellé, prix HT facultatif, quantité, ordre, actif. Un document garde une copie :
--     modifier ou retirer une ligne du catalogue ne change aucun devis ni aucune facture.
--   * Au départ : « Fournitures et recyclage » (prix : celui des Réglages, jamais recopié ici) et « Carburant ».
--   * Sur les documents, ces lignes sont des 'consumable', comme la ligne automatique : pas de tâche pour le
--     technicien ni de pièce à commander sur l'OR, reprises du devis accepté sur la facture (20270427090000).
--   * Cette reprise ne connaissait que les fournitures : chaque ligne est maintenant suivie une par une, et une ligne
--     Divers du devis accepté absente du brouillon est signalée comme les autres.
-- =============================================================================

create table public.misc_lines (
  id          uuid primary key default gen_random_uuid(),
  label       text not null check (char_length(btrim(label)) between 1 and 120 and label !~ '[\n\r]'),
  unit_price  numeric(12,2) check (unit_price >= 0),
  quantity    numeric(10,2) not null default 1 check (quantity > 0),
  -- 1000 : ligne ajoutée après les autres, jusqu'au prochain rangement
  position    integer not null default 1000,
  is_active   boolean not null default true,
  is_supplies boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint misc_lines_supplies_check
    check (not is_supplies or (label = 'Fournitures et recyclage' and unit_price is null))
);
comment on table public.misc_lines is 'Lignes proposées par le bouton « Divers » des devis et factures.';
comment on column public.misc_lines.unit_price is 'Prix de vente HT proposé (vide : à saisir sur le document).';
comment on column public.misc_lines.is_supplies is
  '« Fournitures et recyclage » : libellé fixe, prix lu dans company_settings.supplies_fee_ht, ne se supprime pas.';

create unique index misc_lines_label_key on public.misc_lines (lower(btrim(label)));
create unique index misc_lines_supplies_key on public.misc_lines (is_supplies) where is_supplies;

create trigger set_updated_at before update on public.misc_lines
  for each row execute function public.set_updated_at();

insert into public.misc_lines (label, position, is_supplies) values
  ('Fournitures et recyclage', 0, true),
  ('Carburant', 1, false);

-- Lecture : ceux qui font les devis et factures. Écriture : direction (rôle actif du compte).
alter table public.misc_lines enable row level security;
create policy misc_lines_select on public.misc_lines for select to authenticated using ((select public.can_bill()));
create policy misc_lines_insert on public.misc_lines for insert to authenticated
  with check ((select public.is_direction()));
create policy misc_lines_update on public.misc_lines for update to authenticated
  using ((select public.is_direction())) with check ((select public.is_direction()));
create policy misc_lines_delete on public.misc_lines for delete to authenticated
  using ((select public.is_direction()) and not is_supplies);
revoke all on public.misc_lines from anon, authenticated;
grant select, delete on public.misc_lines to authenticated;
-- is_supplies ne se choisit pas
grant insert (label, unit_price, quantity, position, is_active), update (label, unit_price, quantity, position, is_active)
  on public.misc_lines to authenticated;

create function public.reorder_misc_lines(p_line_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_direction();
  if exists (select 1 from unnest(p_line_ids) as l(id)
             where not exists (select 1 from public.misc_lines m where m.id = l.id)) then
    raise exception 'Ligne Divers introuvable' using errcode = 'P0002';
  end if;
  update public.misc_lines m set position = l.ord - 1
  from unnest(p_line_ids) with ordinality as l(id, ord)
  where m.id = l.id and m.position is distinct from l.ord - 1;
end;
$$;
revoke execute on function public.reorder_misc_lines(uuid[]) from public, anon;
grant execute on function public.reorder_misc_lines(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Du devis accepté à la facture
-- ---------------------------------------------------------------------------

-- Ligne de fournitures (libellé automatique ou raccourci à la main), à distinguer des autres lignes Divers.
create function public.is_supplies_label(p_description text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select split_part(coalesce(p_description, ''), E'\n', 1)
         ~* '^\s*(petites\s+)?fournitures(\s+(et|&)\s+recyclage)?\s*$';
$$;
revoke execute on function public.is_supplies_label(text) from public, anon, authenticated;

-- Brouillon neuf : lignes 'consumable' des devis acceptés (fournitures et lignes Divers).
create or replace function public.apply_quote_supplies(p_invoice_id uuid, p_repair_order_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- La ligne des Réglages (sans OR) laisse la place à celle du devis accepté, ou à rien si elle en a été retirée.
  -- Gardée sans devis accepté, et si le seul devis est repris de l'ancienne appli ou complémentaire sans ligne de
  -- fournitures : il n'en dit rien (une ligne Carburant ne la remplace pas).
  if exists (
    select 1
    from unnest(p_repair_order_ids) as t(id)
    cross join lateral public.accepted_quotes_billed_by(t.id) q
    where (q.parent_quote_id is null and q.legacy_id is null)
       or exists (select 1 from public.quote_lines ql
                  where ql.quote_id = q.id and ql.line_type = 'consumable'
                    and public.is_supplies_label(ql.description)
                    and public.complement_line_decision(ql, q.status) = 'accepted')
  ) then
    delete from public.invoice_lines
    where invoice_id = p_invoice_id and line_type = 'consumable'
      and repair_order_id is null and source_ro_consumable_id is null;
  end if;

  insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity,
                                    discount_percent, vat_rate, purchase_price, source_quote_line_id)
  select p_invoice_id, t.id,
         -- Après les travaux et les pièces de l'OR, avant l'OR suivant (facture groupée)
         (t.ord::integer - 1) * 10000 + 9000
           + (row_number() over (partition by t.id order by q.parent_quote_id is not null, q.created_at, ql.position))::integer,
         'consumable', ql.description, ql.unit_price, ql.quantity, ql.discount_percent, ql.vat_rate, ql.purchase_price,
         ql.id
  from unnest(p_repair_order_ids) with ordinality as t(id, ord)
  cross join lateral public.accepted_quotes_billed_by(t.id) q
  join public.quote_lines ql on ql.quote_id = q.id
  where ql.line_type = 'consumable'
    and public.complement_line_decision(ql, q.status) = 'accepted'
    -- Déjà reprise sur la facture de l'OR d'origine, avant la création de l'OR du devis : une seule fois
    and not exists (
      select 1
      from public.invoice_lines il
      join public.invoices i on i.id = il.invoice_id
      where i.id <> p_invoice_id and il.repair_order_id = q.repair_order_id and q.repair_order_id <> t.id
        and il.line_type = 'consumable' and il.source_ro_consumable_id is null
        and (il.source_quote_line_id = ql.id
             -- Sans lien avec une ligne de devis (facture d'avant, dupliquée ou ligne ajoutée à la main) :
             -- fournitures, ou même ligne au même prix
             or (il.source_quote_line_id is null
                 and ((public.is_supplies_label(il.description) and public.is_supplies_label(ql.description))
                      or (lower(btrim(il.description)) = lower(btrim(ql.description))
                          and il.unit_price is not distinct from ql.unit_price))))
        and (i.status = 'draft'
             or coalesce((select sum(c.total_ttc) from public.credit_notes c where c.invoice_id = i.id), 0)
                < i.total_ttc - 0.01));
end;
$$;

-- Lignes du devis accepté absentes du brouillon : les lignes Divers comptent aussi, sauf les fournitures.
do $$
declare
  -- Fins de ligne Windows (migration envoyée depuis Windows) retirées : le texte cherché est en LF
  v_def text := replace(pg_get_functiondef('public.invoice_missing_quote_lines(uuid)'::regprocedure), chr(13), '');
  v_new text := replace(v_def,
    'ql.line_type not in (''text'', ''consumable'', ''travel'') and ql.net_ht > 0',
    'ql.line_type not in (''text'', ''travel'') and ql.net_ht > 0'
    || E'\n      and not (ql.line_type = ''consumable'' and public.is_supplies_label(ql.description))');
begin
  if v_new = v_def then
    raise exception 'invoice_missing_quote_lines : texte à remplacer introuvable';
  end if;
  execute v_new;

  -- Ligne Divers remise au brouillon : après les travaux et les pièces, pas au milieu des travaux
  v_def := replace(pg_get_functiondef('public.add_missing_quote_lines(uuid, uuid[])'::regprocedure), chr(13), '');
  v_new := replace(v_def,
    'filter (where il.repair_order_id = v_line.ro_id' || E'\n'
    || '                                        and (il.line_type = ''part'')',
    'filter (where il.repair_order_id = v_line.ro_id and v_line.line_type <> ''consumable''' || E'\n'
    || '                                        and (il.line_type = ''part'')');
  if v_new = v_def then
    raise exception 'add_missing_quote_lines : texte à remplacer introuvable';
  end if;
  execute v_new;
end;
$$;
