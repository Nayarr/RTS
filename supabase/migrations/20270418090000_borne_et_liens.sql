-- =============================================================================
-- Borne et liens des clients
--   1. Changement de code sur la borne : un code indisponible compte comme une tentative
--   2. « Changer le lien » de l'espace client renouvelle aussi les liens des factures et devis
--   3. La borne ne lit plus le détail des OR (l'écran atelier passe par workshop_board)
--   4. Aide au diagnostic : équipe active seulement ; fonctions internes retirées de l'API
--   5. Espace client : une facture à régler reste toujours dans la liste
-- =============================================================================

create or replace function public.kiosk_change_pin(p_current text, p_new text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tech public.technicians;
  v_owner uuid;
begin
  if not (public.is_kiosk() or public.is_direction()) then
    raise exception 'Accès refusé : compte borne requis' using errcode = '42501';
  end if;
  if public.kiosk_too_many_attempts() then
    return jsonb_build_object('ok', false, 'message', 'Trop de tentatives, patiente une minute.');
  end if;

  select * into v_tech from public.technicians where id = public.technician_by_pin(p_current);
  if v_tech.id is null then
    insert into public.kiosk_failed_attempts (attempted_by) values (auth.uid());
    return jsonb_build_object('ok', false, 'message', 'Code actuel incorrect');
  end if;
  if coalesce(p_new, '') !~ '^\d{4,6}$' then
    return jsonb_build_object('ok', false, 'message', 'Le nouveau code doit contenir 4 à 6 chiffres');
  end if;
  if p_new = p_current then
    return jsonb_build_object('ok', false, 'message', 'Choisis un code différent de l''actuel');
  end if;
  v_owner := public.technician_by_pin(p_new);
  if v_owner is not null and v_owner <> v_tech.id then
    -- Compté comme un code faux : même blocage que le pointage après plusieurs essais
    insert into public.kiosk_failed_attempts (attempted_by) values (auth.uid());
    -- Message neutre : ne dit pas à qui est le code
    return jsonb_build_object('ok', false, 'message', 'Ce code n''est pas disponible, choisis-en un autre');
  end if;

  update public.technician_pins
     set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 8)), algorithm = 'bcrypt', set_at = now()
   where technician_id = v_tech.id;
  return jsonb_build_object('ok', true, 'technician_name', v_tech.display_name);
end;
$$;

create or replace function public.reset_client_portal(p_client_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  perform public.assert_office();
  update public.clients
     set portal_token = public.generate_public_token()
   where id = p_client_id
  returning portal_token into v_token;
  if v_token is null then
    raise exception 'Client introuvable' using errcode = 'P0002';
  end if;
  -- L'ancien espace donnait aussi les liens de ces documents : ils changent avec lui
  update public.invoices set public_token = public.generate_public_token()
   where client_id = p_client_id and public_token is not null;
  update public.quotes set public_token = public.generate_public_token()
   where client_id = p_client_id and public_token is not null;
  return v_token;
end;
$$;

create or replace function public.can_read_repair_order(p_repair_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_bill() or exists (
    select 1 from public.repair_orders r
    where r.id = p_repair_order_id and r.technician_id = public.current_technician_id());
$$;

create or replace function public.search_knowledge(p_query text, p_limit integer default 6)
returns table (title text, page integer, content text, rank real)
language sql
stable
security definer
set search_path = ''
as $$
  with q as (
    select to_tsquery('french', string_agg(lexeme, ' | ')) as query
    from (
      select distinct unnest(tsvector_to_array(to_tsvector('french', coalesce(p_query, '')))) as lexeme
    ) words
    where length(lexeme) > 1
  )
  select d.title, c.page, c.content, ts_rank_cd(c.tsv, q.query) as rank
  from q, public.knowledge_chunks c
  join public.knowledge_documents d on d.id = c.document_id and d.status = 'ready'
  where q.query is not null and c.tsv @@ q.query
    and (public.can_bill() or public.current_technician_id() is not null)
  order by rank desc
  limit least(greatest(coalesce(p_limit, 6), 1), 12);
$$;

-- Appelées seulement par d'autres fonctions de la base
revoke execute on function
  public.refused_work_mention(uuid),
  public.client_vat_exemption(uuid),
  public.leave_rate_at(uuid, date)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Espace client : toutes les factures à régler, puis les plus récentes (40 au moins)
-- ---------------------------------------------------------------------------
do $do$
declare
  v_old constant text := $$          order by i.issued_at desc
          limit 40) x)$$;
  v_new constant text := $$          order by (b.balance_due > 0) desc, i.issued_at desc
          limit greatest(40, (select count(*) from public.v_invoice_balances u
                              join public.invoices ui on ui.id = u.invoice_id
                              where ui.client_id = v_client.id and ui.status = 'issued' and u.balance_due > 0))) x)$$;
  v_definition text := pg_get_functiondef('public.public_find_document(text)'::regprocedure);
begin
  if position(v_old in v_definition) = 0 then
    raise exception 'public_find_document : liste des factures introuvable';
  end if;
  execute replace(v_definition, v_old, v_new);
end;
$do$;
