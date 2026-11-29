-- =============================================================================
-- RTS Atelier : « Informer le client » depuis la facture
--   Message envoyé depuis une facture (invoice_id) : client repris de la facture,
--   OR rattaché quand la facture n'en a qu'un (la ligne « Message au client … »
--   apparaît alors dans l'historique de l'OR, comme un message envoyé depuis l'OR).
--   « Lien de la facture » devient « Facture disponible », le libellé du bouton.
-- =============================================================================

create or replace function public.client_message_label(p_type public.client_message_type)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_type
    when 'vehicle_received' then 'Véhicule pris en charge'
    when 'quote_available' then 'Devis disponible'
    when 'vehicle_ready' then 'Véhicule prêt'
    when 'appointment_reminder' then 'Rappel de rendez-vous'
    when 'quote_link' then 'Lien du devis'
    when 'invoice_link' then 'Facture disponible'
    when 'invoice_reminder' then 'Relance de facture'
    when 'portal_link' then 'Espace client'
    when 'upcoming_work' then 'Profitez de l''immobilisation'
  end;
$$;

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
