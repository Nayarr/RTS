import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { TriangleAlert, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { initials } from '@/app/nav';
import { PageHeader } from '@/app/PageHeader';
import { FormField } from '@/components/FormField';
import { SearchField } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { useClients } from '@/features/customers/hooks';
import { updateClientContact } from '@/features/documents/client-contact';
import { NewClientInline } from '@/features/rentals/NewClientInline';
import { todayIso } from '@/features/repair-orders/schemas';
import { useSettings } from '@/features/settings/hooks';
import { formatEuro, parseDecimal } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import { createParkingContract } from './api';
import {
  fixedEnd,
  frDate,
  longDate,
  monthlyHt,
  placesLabel,
  placesOf,
  plannedInvoices,
  round2,
} from './domain';
import { useParkingMutation } from './hooks';
import { emptyLine, parseLines } from './lines';
import { LinesEditor } from './LinesEditor';
import { sendParkingContract } from './send';
import { missingMentions, termsFor } from './terms-input';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Nouveau contrat de parking : client, places, durée ; le contrat part à signer dès la création. */
export function NewParkingContractPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const clients = useClients();
  const settings = useSettings();
  const company = settings.data?.company;
  const today = todayIso();

  const [search, setSearch] = useState('');
  const [clientId, setClientId] = useState(params.get('client') ?? '');
  const [newClient, setNewClient] = useState(false);
  const [lines, setLines] = useState(() => [emptyLine()]);
  const [fixed, setFixed] = useState(false);
  const [startDate, setStartDate] = useState(today);
  const [months, setMonths] = useState('3');
  const [siteAddress, setSiteAddress] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState('');
  const [deposit, setDeposit] = useState('');
  const [send, setSend] = useState(true);
  const [email, setEmail] = useState<string | null>(null);

  const needle = search.trim().toLowerCase();
  const clientList = useMemo(
    () =>
      (clients.data ?? [])
        .filter(
          (client) =>
            !needle ||
            [client.name, client.phone, client.email].some((value) =>
              (value ?? '').toLowerCase().includes(needle),
            ),
        )
        .slice(0, needle ? 8 : 5),
    [clients.data, needle],
  );
  const client = (clients.data ?? []).find((item) => item.id === clientId) ?? null;
  const site =
    siteAddress ?? (company ? `${company.address_line}, ${company.postal_code} ${company.city}` : '');
  const recipient = email ?? client?.email ?? '';

  const parsed = parseLines(lines);
  const monthCount = /^\d+$/.test(months.trim()) ? Number(months) : 0;
  const duration = fixed ? monthCount : null;
  const durationError =
    fixed && (monthCount < 1 || monthCount > 120)
      ? 'Entre 1 et 120 mois'
      : fixed && startDate && fixedEnd(startDate, monthCount) < today
        ? 'Cette durée est déjà terminée : vérifie la date de début'
        : undefined;
  const depositValue = parseDecimal(deposit) ?? 0;
  const depositError = Number.isNaN(depositValue) ? 'Montant attendu (ex : 200)' : undefined;
  const emailError =
    send && recipient.trim() && !EMAIL.test(recipient.trim()) ? 'Adresse e-mail invalide' : undefined;
  const ready = Boolean(
    client && company && parsed && startDate && site.trim() && !durationError && !depositError && !emailError,
  );

  const ht = parsed ? monthlyHt(parsed) : 0;
  const vatRate = company?.default_vat_rate ?? 20;
  const vat = round2((ht * vatRate) / 100);
  const planned = startDate && !durationError ? plannedInvoices(startDate, duration, today) : null;
  const missing = company ? missingMentions(company, client) : [];

  const create = useParkingMutation(async () => {
    if (!client || !company || !parsed) throw new Error('Complète le client et les places');
    const id = await createParkingContract({
      client_id: client.id,
      start_date: startDate,
      duration_months: duration,
      site_address: site.trim(),
      vehicles: vehicles.trim(),
      deposit: depositValue,
      lines: parsed,
      terms: termsFor(company, {
        individual: client.kind === 'individual',
        duration_months: duration,
        deposit: depositValue,
      }),
    });
    if (!send) return { id, sent: true, attempted: false };
    try {
      const sent = await sendParkingContract(id, recipient);
      // Adresse saisie ici et absente de la fiche client : gardée pour la suite
      if (recipient.trim() && !client.email)
        await updateClientContact(client.id, { email: recipient.trim(), phone: client.phone }).catch(
          () => undefined,
        );
      return { id, sent, attempted: true };
    } catch {
      return { id, sent: false, attempted: true };
    }
  });

  const submit = () =>
    create.mutate(undefined, {
      onSuccess: ({ id, sent, attempted }) => {
        toast.success(attempted && sent ? `Contrat créé et envoyé à ${recipient.trim()}` : 'Contrat créé');
        // Pas parti par l'appli : le message prêt s'ouvre sur la fiche
        void navigate(`/location/parking/${id}${sent ? '' : '?envoyer=1'}`, { replace: true });
      },
    });

  return (
    <>
      <PageHeader
        crumbs={[
          { label: 'Location' },
          { label: 'Parking', to: '/location/parking' },
          { label: 'Nouveau contrat' },
        ]}
        title="Nouveau contrat de parking"
        back={{ to: '/location/parking', label: 'Retour aux contrats de parking' }}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="col min-w-0 gap-4">
          <section data-slot="card" className="card" aria-labelledby="parking-client">
            <div className="card-h">
              <h2 className="h2" id="parking-client">
                Client
              </h2>
              {!client && !newClient && (
                <Button variant="outline" size="sm" onClick={() => setNewClient(true)}>
                  <UserPlus /> Nouveau client
                </Button>
              )}
            </div>
            <div className="card-b col gap-3">
              {client ? (
                <div className="card row gap-3 p-3">
                  <span className="av" aria-hidden>
                    {initials(client.name)}
                  </span>
                  <span className="c2 grow">
                    <b>{client.name}</b>
                    <span>{[client.phone, client.email].filter(Boolean).join(' · ') || '-'}</span>
                  </span>
                  <span className="tag">{client.kind === 'individual' ? 'Particulier' : 'Pro'}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setClientId('');
                      setEmail(null);
                    }}
                  >
                    Changer
                  </Button>
                </div>
              ) : newClient ? (
                <NewClientInline
                  initialName={search.trim()}
                  onCreated={(id) => {
                    setNewClient(false);
                    setClientId(id);
                  }}
                  onCancel={() => setNewClient(false)}
                />
              ) : (
                <>
                  <SearchField
                    aria-label="Rechercher un client"
                    placeholder="Nom, téléphone, e-mail…"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  <ul className="col" aria-label="Clients">
                    {clientList.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="li w-full cursor-pointer text-left hover:bg-hover"
                          onClick={() => setClientId(item.id)}
                        >
                          <span className="c2">
                            <b>{item.name}</b>
                            <span>{item.phone ?? item.email ?? ''}</span>
                          </span>
                          <span className="tag">{item.kind === 'individual' ? 'Particulier' : 'Pro'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {clients.isSuccess && clientList.length === 0 && (
                    <p className="hint">Aucun client trouvé.</p>
                  )}
                </>
              )}
            </div>
          </section>

          <section data-slot="card" className="card" aria-labelledby="parking-lines">
            <div className="card-h">
              <h2 className="h2" id="parking-lines">
                Places
              </h2>
              <span className="hint">Une ligne par prix</span>
            </div>
            <div className="card-b">
              <LinesEditor lines={lines} onChange={setLines} />
            </div>
          </section>

          <section data-slot="card" className="card" aria-labelledby="parking-duration">
            <div className="card-h">
              <h2 className="h2" id="parking-duration">
                Durée
              </h2>
            </div>
            <div className="card-b col gap-3.5">
              <div className="seg w-fit" role="group" aria-labelledby="parking-duration">
                {(
                  [
                    [false, 'Mois par mois'],
                    [true, 'Durée fixée'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    className={cn(fixed === value && 'on')}
                    aria-pressed={fixed === value}
                    onClick={() => setFixed(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <FormField
                  id="parking-start"
                  label="Date de début *"
                  type="date"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                />
                {fixed && (
                  <FormField
                    id="parking-months"
                    label="Durée en mois *"
                    inputMode="numeric"
                    className="num"
                    value={months}
                    error={durationError}
                    hint={
                      startDate && !durationError
                        ? `Fin le ${frDate(fixedEnd(startDate, monthCount))}, sans reconduction`
                        : undefined
                    }
                    onChange={(event) => setMonths(event.target.value)}
                  />
                )}
              </div>
              {!fixed && (
                <p className="hint">
                  Tacite reconduction : le contrat se renouvelle d’un mois à la fois, jusqu’à ce que tu
                  l’arrêtes.
                </p>
              )}
              {startDate && startDate < today && (
                <p className="hint">
                  Contrat déjà commencé : la facture de la période en cours est préparée, pas celles des mois
                  passés.
                </p>
              )}
            </div>
          </section>

          <section data-slot="card" className="card" aria-labelledby="parking-contract">
            <div className="card-h">
              <h2 className="h2" id="parking-contract">
                Contrat
              </h2>
            </div>
            <div className="card-b col gap-3.5">
              <FormField
                id="parking-site"
                label="Adresse du parking *"
                value={site}
                maxLength={300}
                error={site.trim() ? undefined : 'Indique l’adresse du parking'}
                onChange={(event) => setSiteAddress(event.target.value)}
              />
              <div className="grid gap-3.5 sm:grid-cols-2">
                <FormField
                  id="parking-vehicles"
                  label="Véhicules autorisés (facultatif)"
                  placeholder="AB-123-CD, EF-456-GH…"
                  hint="Vide : tout véhicule du client"
                  maxLength={300}
                  value={vehicles}
                  onChange={(event) => setVehicles(event.target.value)}
                />
                <FormField
                  id="parking-deposit"
                  label="Dépôt de garantie (facultatif)"
                  inputMode="decimal"
                  className="num"
                  placeholder="0"
                  value={deposit}
                  error={depositError}
                  onChange={(event) => setDeposit(event.target.value)}
                />
              </div>
              <label className="row cursor-pointer items-start gap-2.5 text-[14px]">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={send}
                  onChange={(event) => setSend(event.target.checked)}
                />
                Envoyer le contrat au client, à signer en ligne, dès la création
              </label>
              {send && (
                <FormField
                  id="parking-email"
                  label="E-mail du client"
                  type="email"
                  value={recipient}
                  error={emailError}
                  hint={recipient.trim() ? undefined : 'Sans e-mail, tu pourras envoyer le lien par SMS'}
                  onChange={(event) => setEmail(event.target.value)}
                />
              )}
              {missing.length > 0 && (
                <div className="alert s-warn">
                  <TriangleAlert className="i shrink-0" />
                  <span>
                    <b>À compléter pour un contrat sans trou :</b> {missing.join(' ; ')}.
                  </span>
                </div>
              )}
            </div>
          </section>

          <div className="row between">
            <Button variant="outline" onClick={() => void navigate('/location/parking')}>
              Annuler
            </Button>
            <Button disabled={!ready || create.isPending} onClick={submit}>
              {create.isPending ? 'Création…' : send ? 'Créer et envoyer le contrat' : 'Créer le contrat'}
            </Button>
          </div>
        </div>

        <aside className="col gap-4 lg:sticky lg:top-4">
          <section className="card" aria-labelledby="parking-summary">
            <div className="card-h">
              <h2 className="h2" id="parking-summary">
                Récapitulatif
              </h2>
            </div>
            <div className="card-b col gap-2">
              <div className="row between">
                <span className="muted">{placesLabel(parsed ? placesOf(parsed) : 0)}, par mois HT</span>
                <b className="num">{formatEuro(ht)}</b>
              </div>
              <div className="row between">
                <span className="muted">TVA {String(vatRate).replace('.', ',')} %</span>
                <span className="num">{formatEuro(vat)}</span>
              </div>
              <div className="row between border-t pt-2">
                <b>Par mois TTC</b>
                <b className="num text-[17px]">{formatEuro(round2(ht + vat))}</b>
              </div>
              {fixed && !durationError && (
                <div className="row between">
                  <span className="muted">Total des {monthCount} mois HT</span>
                  <span className="num">{formatEuro(round2(ht * monthCount))}</span>
                </div>
              )}
            </div>
          </section>
          {planned && (
            <section className="card" aria-labelledby="parking-planned">
              <div className="card-h">
                <h2 className="h2" id="parking-planned">
                  Factures prévues
                </h2>
              </div>
              <div className="card-b col gap-2.5">
                <ul className="col gap-2.5">
                  {planned.periods.map((period) => (
                    <li key={period.from} className="c2">
                      <b>{longDate(period.from)}</b>
                      <span>
                        du {frDate(period.from)} au {frDate(period.to)}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="hint">
                  {fixed
                    ? planned.more > 0
                      ? `Puis ${planned.more} autre${planned.more > 1 ? 's' : ''}. `
                      : ''
                    : 'Puis chaque mois. '}
                  Préparées en brouillon : tu les vérifies avant l’envoi.
                </p>
              </div>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
