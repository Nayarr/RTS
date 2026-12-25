-- =============================================================================
-- Facture : pas d'émission tant qu'une de ses pièces n'est pas « Reçue » sur l'OR
--   * À l'émission l'OR est clos : une pièce « À commander » ou « Commandée » le restait pour toujours.
--   * Le brouillon se prépare toujours ; il liste les pièces à passer en « Reçue ».
--   * OR déjà facturé (nouvelle facture après un avoir) : ses pièces ne se modifient plus, pas de blocage.
-- =============================================================================

create function public.invoice_pending_parts(p_invoice_id uuid)
returns table (ro_line_id uuid, repair_order_id uuid, repair_order_number text, description text,
               order_status public.part_order_status)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_billing();

  return query
  -- Pièce sans statut : « À commander », comme sur la fiche de l'OR
  select l.id, r.id, r.number, l.description, coalesce(l.order_status, 'to_order'::public.part_order_status)
  from public.ro_lines l
  join public.repair_orders r on r.id = l.repair_order_id
  where l.line_type = 'part' and l.order_status is distinct from 'received' and r.status <> 'invoiced'
    and exists (select 1 from public.invoice_lines il
                join public.invoices i on i.id = il.invoice_id
                where il.invoice_id = p_invoice_id and il.source_ro_line_id = l.id and i.status = 'draft')
  order by r.number, l.position;
end;
$$;
revoke execute on function public.invoice_pending_parts(uuid) from public, anon;
grant execute on function public.invoice_pending_parts(uuid) to authenticated;

do $$
declare
  -- Fins de ligne Windows (migration envoyée depuis Windows) retirées : le texte cherché est en LF
  v_def text := replace(pg_get_functiondef('public.issue_invoice(uuid)'::regprocedure), chr(13), '');
  v_new text := replace(replace(v_def,
    E'  v_other text;\nbegin\n',
    E'  v_other text;\n  v_parts text;\nbegin\n'),
    E'  select * into v_client from public.clients where id = v_invoice.client_id;\n',
    $new$  select string_agg('« ' || split_part(p.description, E'\n', 1) || ' » (' || p.repair_order_number || ', '
                    || case p.order_status when 'ordered' then 'commandée' else 'à commander' end || ')', ', ')
    into v_parts
  from public.invoice_pending_parts(p_invoice_id) p;
  if v_parts is not null then
    raise exception 'Pièces pas encore reçues : %. Passe-les en « Reçue » sur l''OR avant d''émettre la facture', v_parts
      using errcode = 'P0001';
  end if;

  select * into v_client from public.clients where id = v_invoice.client_id;
$new$);
begin
  if v_new not like '%v_parts text;%' or v_new not like '%invoice_pending_parts%' then
    raise exception 'issue_invoice : texte à remplacer introuvable';
  end if;
  execute v_new;
end;
$$;
