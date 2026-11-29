-- =============================================================================
-- RTS Atelier : « Informer le client » depuis la facture
--   Message envoyé depuis une facture (invoice_id) : client repris de la facture,
--   OR rattaché quand la facture n'en a qu'un (la ligne « Message au client … »
--   apparaît alors dans l'historique de l'OR, comme un message envoyé depuis l'OR).
--   « Lien de la facture » devient « Facture disponible », le libellé du bouton.
-- =============================================================================

-- Libellé modifié dans la dernière version de la fonction (elle porte aussi « Échéances proposées »)
do $migration$
declare
  v_def text := pg_get_functiondef('public.client_message_label(public.client_message_type)'::regprocedure);
  v_old text := $old$when 'invoice_link' then 'Lien de la facture'$old$;
begin
  if position(v_old in v_def) = 0 then
    raise exception 'client_message_label : libellé « Lien de la facture » introuvable';
  end if;
  execute replace(v_def, v_old, $new$when 'invoice_link' then 'Facture disponible'$new$);
end;
$migration$;

create or replace function public.client_messages_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Facture : client de la facture, et son OR s'il est unique
  if new.invoice_id is not null then
    if new.client_id is null then
      select i.client_id into new.client_id from public.invoices i where i.id = new.invoice_id;
    end if;
    if new.repair_order_id is null then
      select min(iro.repair_order_id::text)::uuid into new.repair_order_id
      from public.invoice_repair_orders iro
      where iro.invoice_id = new.invoice_id
      having count(*) = 1;
    end if;
  end if;
  if new.repair_order_id is not null and new.client_id is null then
    select ro.client_id into new.client_id from public.repair_orders ro where ro.id = new.repair_order_id;
  end if;
  return new;
end;
$$;
revoke all on function public.client_messages_link() from public, anon, authenticated;

create index if not exists client_messages_invoice_idx on public.client_messages (invoice_id);
