-- Devis : renvoi et réponses
--   * Un devis expiré envoyé de nouveau reçoit une nouvelle durée de validité (jour de Paris).
--   * Un devis complémentaire dont l'OR est facturé ne part plus au client.
--   * Chaque réponse à un devis rouvert prévient la direction et la réception.

CREATE OR REPLACE FUNCTION public.share_quote(p_quote_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.quotes;
  v_today date := public.paris_date(now());
  v_renewed boolean := false;
begin
  perform public.assert_billing();

  -- Devis complémentaire : plus rien à proposer une fois son OR facturé
  if exists (select 1 from public.quotes q
             join public.repair_orders r on r.id = q.complement_repair_order_id
             where q.id = p_quote_id and r.status = 'invoiced') then
    raise exception 'L''OR de ce devis complémentaire est déjà facturé : il ne peut plus être envoyé'
      using errcode = 'P0001';
  end if;

  if not exists (select 1 from public.quote_lines where quote_id = p_quote_id and line_type <> 'text' and net_ht > 0) then
    raise exception 'Le devis est vide' using errcode = 'P0001';
  end if;

  perform public.assign_quote_number(p_quote_id, false);

  -- Devis expiré envoyé de nouveau : nouvelle durée de validité, le client peut répondre
  update public.quotes
     set valid_until = v_today + (select quote_validity_days from public.company_settings)
   where id = p_quote_id and valid_until < v_today and status not in ('accepted', 'refused');
  v_renewed := found;

  update public.quotes
     set public_token = coalesce(public_token, public.generate_public_token()),
         status = case when status in ('accepted', 'refused') then status else 'sent' end,
         sent_at = now()
   where id = p_quote_id
  returning * into v_quote;

  if v_quote.repair_order_id is not null then
    insert into public.ro_events (repair_order_id, label, actor_id)
    values (v_quote.repair_order_id, 'Devis ' || v_quote.number || ' envoyé au client (lien en ligne)'
            || case when v_renewed then ', valable jusqu''au ' || to_char(v_quote.valid_until, 'DD/MM/YYYY') else '' end,
            auth.uid());
  end if;
  return v_quote.public_token;
end;
$function$;

CREATE OR REPLACE FUNCTION public.quotes_response_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_title text;
  v_body text;
begin
  -- Devis rouvert : sa prochaine réponse aura sa propre notification
  if old.status in ('accepted', 'refused') and new.status not in ('accepted', 'refused') then
    update public.notifications
       set dedupe_key = dedupe_key || ':' || extract(epoch from clock_timestamp())
     where dedupe_key in ('quote-response-' || new.id || '-direction', 'quote-response-' || new.id || '-reception');
    return null;
  end if;
  if new.status not in ('accepted', 'refused') or old.status in ('accepted', 'refused')
     or not public.is_office() then
    return null;
  end if;
  v_title := 'Devis ' || coalesce(new.number, '') || ' '
             || case when new.status = 'accepted' then 'accepté' else 'refusé' end
             || coalesce(' (saisi par ' || nullif(btrim((select full_name from public.profiles where id = auth.uid())), '') || ')', '');
  v_body := concat_ws(' · ',
    nullif((select name from public.clients where id = new.client_id), ''),
    (select plate from public.vehicles where id = new.vehicle_id));
  insert into public.notifications (recipient_role, type, title, body, repair_order_id, link, dedupe_key)
  select role, 'quote_response', v_title, v_body, new.repair_order_id, '/devis/' || new.id,
         'quote-response-' || new.id || '-' || role
  from (values ('direction'::public.app_role), ('reception'::public.app_role)) roles(role)
  on conflict (dedupe_key) do nothing;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_quote_number(p_quote_id uuid, p_mark_sent boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.quotes;
  v_validity integer;
  v_parent_number text;
begin
  perform public.assert_billing();
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'Devis introuvable' using errcode = 'P0002';
  end if;

  select quote_validity_days into v_validity from public.company_settings;

  if v_quote.number is null then
    if v_quote.parent_quote_id is not null then
      v_parent_number := public.assign_quote_number(v_quote.parent_quote_id, false);
      perform 1 from public.quotes where id = v_quote.parent_quote_id for update;
      update public.quotes
         set number = v_parent_number || '-' || (
               select count(*) + 1 from public.quotes s
               where s.parent_quote_id = v_quote.parent_quote_id and s.number is not null),
             issued_at = now(),
             valid_until = public.paris_date(now()) + v_validity
       where id = p_quote_id
      returning * into v_quote;
    else
      update public.quotes
         set number = public.next_document_number('quote'),
             issued_at = now(),
             valid_until = public.paris_date(now()) + v_validity
       where id = p_quote_id
      returning * into v_quote;
    end if;
  end if;

  if p_mark_sent and v_quote.status in ('draft', 'in_progress') then
    update public.quotes set status = 'sent', sent_at = coalesce(sent_at, now()) where id = p_quote_id;
  end if;
  return v_quote.number;
end;
$function$;
