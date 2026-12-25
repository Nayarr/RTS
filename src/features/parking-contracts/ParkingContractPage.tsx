import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { CalendarClock, CircleParking, Euro, Pencil, Square, Undo2 } from 'lucide-react';
import { PageHeader } from '@/app/PageHeader';
import { Button } from '@/components/ui/button';
import { PAYMENT_STATUS_META } from '@/features/invoices/domain';
import { Kpi } from '@/features/rentals/ui';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import { stopParkingContract, type ParkingContractDetail, type ParkingInvoice } from './api';
import { addDays, addMonths, contractStatus, frDate, longDate, placesLabel, round2 } from './domain';
import { useParkingContract, useParkingMutation } from './hooks';
import { EditPlacesDialog, StopDialog } from './ParkingDialogs';
import { ParkingSignature } from './ParkingSignature';

/** Fiche d'un contrat de parking : places, factures du mois, contrat à signer, arrêt. */
export function ParkingContractPage() {
  const { id = '' } = useParams();
  const detail = useParkingContract(id);
  if (detail.isPending) return <p className="text-muted-foreground">Chargement…</p>;
  if (detail.isError) return <p className="text-destructive">Impossible de charger le contrat.</p>;
  if (!detail.data) return <p className="text-muted-foreground">Contrat introuvable.</p>;
  return <ParkingContractView detail={detail.data} />;
}

const INVOICE_TONE = { paid: 's-ok', pending: 's-blue', partial: 's-warn', overdue: 's-bad' } as const;

function InvoiceStatus({ invoice }: { invoice: ParkingInvoice }) {
  if (invoice.status === 'draft') return <span className="badge s-warn">À valider</span>;
  const status = invoice.payment_status;
  return status ? (
    <span className={`badge ${INVOICE_TONE[status]}`}>{PAYMENT_STATUS_META[status].label}</span>
  ) : (
    <span className="badge s-grey">Émise</span>
  );
}

function ParkingContractView({ detail }: { detail: ParkingContractDetail }) {
  const { contract, invoices } = detail;
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<'edit' | 'stop' | null>(null);
  const status = contractStatus(contract);
  const open = contract.status !== 'ended';
  const undo = useParkingMutation(
    () => stopParkingContract(contract.id, null),
    'Arrêt annulé : le contrat continue',
  );

  return (
    <>
      <PageHeader
        crumbs={[
          { label: 'Location' },
          { label: 'Parking', to: '/location/parking' },
          { label: contract.number },
        ]}
        title={
          <span className="row flex-wrap gap-3">
            {contract.number} <span className={cn('badge lg', status.tone)}>{status.label}</span>
          </span>
        }
        back={{ to: '/location/parking', label: 'Retour aux contrats de parking' }}
        actions={
          open && (
            <>
              {contract.end_on && !contract.withdrawn_at ? (
                <Button variant="outline" disabled={undo.isPending} onClick={() => undo.mutate(undefined)}>
                  <Undo2 /> Annuler l’arrêt
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setDialog('stop')}>
                  <Square /> Arrêter le contrat
                </Button>
              )}
              <Button variant="outline" onClick={() => setDialog('edit')}>
                <Pencil /> Modifier les places
              </Button>
            </>
          )
        }
      />
      <div className="col gap-4">
        <ul className="kpis k3 max-sm:grid-cols-1!" aria-label="Chiffres du contrat">
          <Kpi icon={<CircleParking className="i s" />} value={contract.places} label="Places louées" />
          <Kpi icon={<Euro className="i s" />} value={formatEuro(contract.monthly_ht)} label="Par mois HT" />
          <Kpi
            icon={<CalendarClock className="i s" />}
            value={contract.next_invoice_on ? frDate(contract.next_invoice_on) : '-'}
            label={contract.next_invoice_on ? 'Prochaine facture' : 'Plus de facture prévue'}
          />
        </ul>
        {contract.end_on && (
          <p className="alert s-grey">
            <CalendarClock className="i shrink-0" />
            <span>
              {contract.end_on < contract.start_date
                ? 'Contrat annulé avant son début.'
                : `Dernier jour du contrat : ${longDate(contract.end_on)}.`}
              {contract.end_reason && ` ${contract.end_reason}.`}
            </span>
          </p>
        )}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="col min-w-0 gap-4">
            <section data-slot="card" className="card" aria-labelledby="places-title">
              <div className="card-h">
                <h2 className="h2" id="places-title">
                  Places louées
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="tbl" aria-labelledby="places-title">
                  <thead>
                    <tr>
                      <th>Places</th>
                      <th className="r">HT / place / mois</th>
                      <th className="r">Total HT / mois</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contract.lines.map((line, index) => (
                      <tr key={index}>
                        <td>
                          <span className="c2">
                            <b>{placesLabel(line.quantity)}</b>
                            {line.label && <span>{line.label}</span>}
                          </span>
                        </td>
                        <td className="r num">{formatEuro(line.unit_price)}</td>
                        <td className="r num b">{formatEuro(round2(line.quantity * line.unit_price))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section data-slot="card" className="card" aria-labelledby="invoices-title">
              <div className="card-h">
                <h2 className="h2" id="invoices-title">
                  Factures
                </h2>
              </div>
              {invoices.length === 0 ? (
                <p className="card-b hint">
                  {contract.next_invoice_on
                    ? `Première facture le ${frDate(contract.next_invoice_on)}, préparée en brouillon.`
                    : 'Aucune facture.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="tbl" aria-labelledby="invoices-title">
                    <thead>
                      <tr>
                        <th>Période à partir du</th>
                        <th>Facture</th>
                        <th className="r">Montant HT</th>
                        <th>Statut</th>
                        <th>
                          <span className="sr-only">Action</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((invoice) => (
                        <tr key={invoice.id}>
                          <td className="num">{frDate(invoice.parking_period_start)}</td>
                          <td className="num b">{invoice.number ?? 'Brouillon'}</td>
                          <td className="r num">{formatEuro(invoice.total_ht)}</td>
                          <td>
                            <InvoiceStatus invoice={invoice} />
                          </td>
                          <td className="r">
                            <Button
                              size="sm"
                              variant={invoice.status === 'draft' ? 'default' : 'outline'}
                              asChild
                            >
                              <Link to={`/factures/${invoice.id}`}>
                                {invoice.status === 'draft' ? 'Vérifier et valider' : 'Ouvrir'}
                              </Link>
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <aside className="col gap-4">
            <ParkingSignature
              contract={contract}
              autoSend={params.get('envoyer') === '1'}
              onAutoSend={() => setParams({}, { replace: true })}
            />
            <section className="card" aria-labelledby="tenant-title">
              <div className="card-h">
                <h2 className="h2" id="tenant-title">
                  Locataire
                </h2>
                <Button size="sm" variant="outline" asChild>
                  <Link to={`/clients/${contract.client_id}`}>Fiche client</Link>
                </Button>
              </div>
              <div className="card-b c2">
                <b>{contract.client_name}</b>
                <span>{contract.client_kind === 'individual' ? 'Particulier' : 'Professionnel'}</span>
                <span>{[contract.client_phone, contract.client_email].filter(Boolean).join(' · ')}</span>
              </div>
            </section>
            <section className="card" aria-labelledby="terms-title">
              <div className="card-h">
                <h2 className="h2" id="terms-title">
                  Conditions
                </h2>
              </div>
              <dl className="card-b dl text-[13.5px]">
                <dt>Début</dt>
                <dd>{frDate(contract.start_date)}</dd>
                <dt>Durée</dt>
                <dd>
                  {contract.duration_months === null ? 'Mois par mois' : `${contract.duration_months} mois`}
                </dd>
                <dt>Reconduction</dt>
                <dd>
                  {contract.duration_months === null
                    ? `Tacite, 1 mois${contract.renewals ? ` · déjà ${contract.renewals} fois` : ''}`
                    : `Aucune, fin le ${frDate(addDays(addMonths(contract.start_date, contract.duration_months), -1))}`}
                </dd>
                <dt>Parking</dt>
                <dd>{contract.site_address}</dd>
                <dt>Véhicules</dt>
                <dd>{contract.vehicles ?? 'Tous'}</dd>
                <dt>Dépôt de garantie</dt>
                <dd>{contract.deposit > 0 ? formatEuro(contract.deposit) : 'Aucun'}</dd>
              </dl>
            </section>
          </aside>
        </div>
      </div>
      {dialog === 'stop' && <StopDialog contract={contract} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <EditPlacesDialog contract={contract} onClose={() => setDialog(null)} />}
    </>
  );
}
