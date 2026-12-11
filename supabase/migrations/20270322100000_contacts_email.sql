-- Fiche client : autres e-mails de contact (comptabilité, chef d'atelier…), comme les autres numéros.
--   * other_emails : [{ "label": "Comptabilité", "email": "compta@client.fr", "billing_copy": true }, …] ;
--   * billing_copy : contact coché d'office à l'envoi d'une facture ou d'une relance, et mis en copie des
--     relances automatiques des impayés.

alter table public.clients
  add column other_emails jsonb not null default '[]'::jsonb;

-- 5 e-mails au plus, libellé et adresse renseignés, case de copie booléenne, rien d'autre dans chaque entrée.
create function public.valid_client_emails(p_emails jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_emails) = 'array'
     and jsonb_array_length(p_emails) <= 5
     and not exists (
       select 1
       from jsonb_array_elements(p_emails) e
       where jsonb_typeof(e) <> 'object'
          or (select count(*) from jsonb_object_keys(e)) <> 3
          or jsonb_typeof(e -> 'label') is distinct from 'string'
          or jsonb_typeof(e -> 'email') is distinct from 'string'
          or jsonb_typeof(e -> 'billing_copy') is distinct from 'boolean'
          or btrim(e ->> 'label') = '' or length(e ->> 'label') > 60
          or length(e ->> 'email') > 254
          or (e ->> 'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     );
$$;
-- Contrôle utilisé par la contrainte : comptes connectés seulement (jamais les visiteurs anonymes).
revoke execute on function public.valid_client_emails(jsonb) from public, anon;
grant execute on function public.valid_client_emails(jsonb) to authenticated, service_role;

alter table public.clients
  add constraint clients_other_emails_check check (public.valid_client_emails(other_emails));

comment on column public.clients.other_emails is
  'Autres e-mails de contact : [{label, email, billing_copy}] ; billing_copy : en copie des factures et relances.';

-- Adresses en copie des factures et relances d'un client (sans doublon ni l'e-mail principal).
create function public.client_billing_copies(p_client_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(distinct lower(btrim(e ->> 'email'))), '[]'::jsonb)
  from public.clients c
  cross join lateral jsonb_array_elements(c.other_emails) e
  where c.id = p_client_id
    and (e ->> 'billing_copy')::boolean
    and lower(btrim(e ->> 'email')) is distinct from lower(btrim(c.email));
$$;
revoke execute on function public.client_billing_copies(uuid) from public, anon, authenticated;

-- Fiche client (vue des clients) : les autres e-mails visibles et modifiables
do $migration$
declare
  v_def text := pg_get_viewdef('public.v_clients_overview'::regclass);
  v_new text := regexp_replace(v_def, E'\n   FROM (\\(*clients c)',
                               E',\n    c.other_emails\n   FROM \\1');
begin
  if v_new = v_def then
    raise exception 'v_clients_overview : clause FROM introuvable';
  end if;
  execute 'create or replace view public.v_clients_overview with (security_invoker = on) as ' || v_new;
end;
$migration$;

-- Relances automatiques des impayés : les contacts « en copie des factures et relances » reçoivent la relance.
do $migration$
declare
  v_def text := pg_get_functiondef('public.prepare_overdue_reminders(date)'::regprocedure);
  v_new text := replace(v_def, $$'to', min(o.email),$$,
                        $$'to', min(o.email),
             'cc', public.client_billing_copies(o.client_id),$$);
begin
  if v_new = v_def then
    raise exception 'prepare_overdue_reminders : destinataire introuvable';
  end if;
  execute v_new;
end;
$migration$;
