import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { endParkingContractOnline, type EndReceipt } from '@/features/parking-contracts/api';
import { ContractTerms } from '@/features/parking-contracts/ContractTerms';
import { frDate, longDate, monthlyHt, placesLabel, round2 } from '@/features/parking-contracts/domain';
import { buildParkingPdf } from '@/features/parking-contracts/pdf';
import {
  amendmentText,
  documentTitle,
  durationText,
  tenantStatements,
} from '@/features/parking-contracts/statements';
import { formatDate, formatDateTime } from '@/features/repair-orders/constants';
import { todayIso } from '@/features/repair-orders/schemas';
import { errorMessage } from '@/lib/error-message';
import { formatEuro } from '@/lib/numbers';
import { formatSiret } from '@/lib/siret';
import { companyAddress, type PublicParking, type PublicParkingSignature } from './api';
import { DocumentHead, Notice, OnlineSignatureForm, PublicHeader } from './document-ui';

/** Contrat de location de parking lu par le client : signature en ligne, puis exemplaire à télécharger. */
export function ParkingDocument({
  contract,
  token,
}: {
  contract: PublicParking | PublicParkingSignature;
  token: string;
}) {
  const { company, lessor, tenant, live } = contract;
  const individual = tenant.kind === 'individual';
  const ht = monthlyHt(contract.lines);
  const vat = round2((ht * contract.vat_rate) / 100);
  const signed = Boolean(contract.signed_at);
  const toSign = contract.type === 'parking_signature' && contract.status === 'pending' && !signed;
  const closed = live.ended || live.withdrawn_at !== null;
  const badge = closed
    ? { label: 'Terminé', tone: 's-grey' }
    : signed
      ? { label: 'Signé', tone: 's-ok' }
      : { label: 'À signer', tone: 's-blue' };
  const amendment = amendmentText(contract);

  const download = useMutation({
    mutationFn: () => buildParkingPdf(contract),
    onSuccess: (file) => {
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onError: () => toast.error('PDF impossible à générer : réessayez.'),
  });

  const rows: [string, string][] = [
    ['Adresse du parking', contract.site_address],
    ['Début du contrat', longDate(contract.start_date)],
    ['Durée', durationText(contract)],
    ['Véhicules autorisés', contract.vehicles || 'Tout véhicule en état de circuler, immatriculé et assuré'],
    ['Paiement', 'Par mois et d’avance, sur facture'],
    ['Dépôt de garantie', contract.deposit > 0 ? formatEuro(contract.deposit) : 'Aucun'],
  ];

  return (
    <>
      <PublicHeader company={company} subtitle={companyAddress(company)}>
        <span className={`badge lg ${badge.tone}`}>{badge.label}</span>
      </PublicHeader>
      <main className="col mx-auto w-full max-w-[880px] gap-5 px-3 py-5 sm:py-8 print:p-0">
        <article data-slot="card" className="card overflow-hidden print:border-0 print:shadow-none">
          <DocumentHead
            title={contract.revision > 1 ? 'AVENANT' : 'CONTRAT DE LOCATION'}
            meta={
              <>
                {documentTitle(contract)} · N° {contract.number} · établi le {formatDate(contract.created_at)}
              </>
            }
            aside={null}
          />
          {amendment && <p className="border-b px-5 py-3.5 text-[14px] sm:px-7">{amendment}</p>}
          <div className="grid gap-4 border-b px-5 py-4 text-[14px] sm:grid-cols-2 sm:px-7">
            <section className="col gap-0.5" aria-label="Bailleur">
              <span className="overline">Bailleur</span>
              <b>{lessor.legal_name}</b>
              <span>
                {[lessor.legal_form, lessor.share_capital && `capital ${lessor.share_capital}`]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span>
                {lessor.address_line}, {lessor.postal_code} {lessor.city}
              </span>
              <span className="muted">
                {[lessor.siret && `SIRET ${formatSiret(lessor.siret)}`, lessor.rcs, lessor.vat_number]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </section>
            <section className="col gap-0.5" aria-label="Locataire">
              <span className="overline">Locataire</span>
              <b>{tenant.name}</b>
              <span className="whitespace-pre-line">{tenant.address}</span>
              {tenant.siret && <span className="muted">SIRET {formatSiret(tenant.siret)}</span>}
              <span className="muted">{[tenant.email, tenant.phone].filter(Boolean).join(' · ')}</span>
            </section>
          </div>
          <dl
            className="dl border-b px-5 py-4 text-[14px] sm:grid-cols-[220px_1fr]! sm:px-7"
            aria-label="Conditions particulières"
          >
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt>{label}</dt>
                <dd className="whitespace-pre-line">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto">
            <table className="tbl" aria-label="Places louées">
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
                      {placesLabel(line.quantity)}
                      {line.label && ` · ${line.label}`}
                    </td>
                    <td className="r num">{formatEuro(line.unit_price)}</td>
                    <td className="r num">{formatEuro(round2(line.quantity * line.unit_price))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t px-5 py-4 text-right text-[14px] sm:px-7">
            {formatEuro(ht)} HT + TVA {String(contract.vat_rate).replace('.', ',')} % {formatEuro(vat)} ={' '}
            <b className="text-[17px]">{formatEuro(round2(ht + vat))} TTC par mois</b>
          </p>
          {contract.signed_at && (
            <p className="border-t px-5 py-3.5 text-[13.5px] [overflow-wrap:anywhere] sm:px-7">
              Signé électroniquement par {contract.signer_name} le {formatDateTime(contract.signed_at)}.
              <br />
              <span className="muted">Empreinte du document : {live.signed_fingerprint}</span>
            </p>
          )}
        </article>

        <article className="card col gap-3 px-5 py-4 sm:px-7" aria-labelledby="parking-terms">
          <h2 className="h2" id="parking-terms">
            Conditions générales
          </h2>
          <ContractTerms terms={contract.terms} />
        </article>

        {live.end_on && live.stopped && (
          <Notice tone="s-grey">
            {live.withdrawn_at ? 'Rétractation enregistrée' : 'Fin du contrat enregistrée'} : le contrat se
            termine le {frDate(live.end_on)}.
          </Notice>
        )}
        {toSign && (
          <>
            <Notice tone="s-blue">
              Relisez le contrat puis signez-le en ligne. Lien valable jusqu’au{' '}
              {formatDate(contract.expires_at)}.
            </Notice>
            <OnlineSignatureForm
              token={token}
              fingerprint={contract.fingerprint}
              title="Signature du contrat"
              submitLabel={individual ? 'Signer le contrat avec obligation de paiement' : 'Signer le contrat'}
              consent={tenantStatements(contract, todayIso())}
            />
          </>
        )}
        {contract.type === 'parking_signature' && signed && !closed && (
          <Notice tone="s-ok">
            Contrat signé. Merci, le bailleur a bien reçu votre signature. Téléchargez et conservez votre
            exemplaire.
          </Notice>
        )}
        {contract.type === 'parking_signature' && !signed && !toSign && (
          <Notice tone="s-grey">
            {contract.status === 'signed'
              ? 'Le contrat a été modifié depuis votre signature : vous recevrez un avenant à signer.'
              : 'Ce lien de signature n’est plus valable : contactez-nous pour en recevoir un nouveau.'}
          </Notice>
        )}
        <div className="row flex-wrap justify-end gap-2 print:hidden">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> Imprimer
          </Button>
          <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
            <Download /> Télécharger le PDF
          </Button>
        </div>
        <EndContract contract={contract} token={token} />
        <p className="hint text-center print:hidden">
          {[company.legal_name, companyAddress(company), company.phone, company.email]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </main>
    </>
  );
}

const END_TEXT = {
  withdraw: {
    open: 'Renoncer au contrat ici',
    title: 'Renoncer au contrat',
    confirm: 'Confirmer la rétractation',
    done: 'Votre rétractation est enregistrée',
  },
  terminate: {
    open: 'Résilier le contrat',
    title: 'Résilier le contrat',
    confirm: 'Notifier la résiliation',
    done: 'Votre résiliation est enregistrée',
  },
} as const;

/** Particulier : rétractation pendant 14 jours, puis résiliation du contrat mensuel, avec accusé de réception. */
function EndContract({
  contract,
  token,
}: {
  contract: PublicParking | PublicParkingSignature;
  token: string;
}) {
  const { live, tenant } = contract;
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<EndReceipt['kind'] | null>(null);
  const [name, setName] = useState(contract.signer_name ?? tenant.name);
  const [email, setEmail] = useState(tenant.email ?? '');
  const end = useMutation({
    mutationFn: (value: EndReceipt['kind']) =>
      endParkingContractOnline(token, value, name.trim(), email.trim()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['public-document', token] }),
  });

  if (end.data) {
    const text = END_TEXT[end.data.kind];
    return (
      <section className="card card-b col gap-2" role="status">
        <h2 className="h2">Accusé de réception</h2>
        <p className="text-[14px]">
          {text.done} : contrat {end.data.number}, demande de {name} reçue le{' '}
          {formatDateTime(end.data.received_at)}. Le contrat se termine le {frDate(end.data.end_on)}.
        </p>
        <Button variant="outline" className="self-start print:hidden" onClick={() => window.print()}>
          <Printer /> Imprimer ou enregistrer cet accusé
        </Button>
      </section>
    );
  }
  const options = [
    ...(live.withdraw_until ? (['withdraw'] as const) : []),
    ...(live.can_terminate ? (['terminate'] as const) : []),
  ];
  if (options.length === 0) return null;

  return (
    <section className="card print:hidden" aria-labelledby="end-title">
      <div className="card-h">
        <h2 className="h2" id="end-title">
          {kind ? END_TEXT[kind].title : 'Mettre fin au contrat'}
        </h2>
      </div>
      <div className="card-b col gap-3.5">
        {kind === null ? (
          <>
            {live.withdraw_until && (
              <p className="text-[14px]">
                Vous pouvez changer d’avis, sans motif ni frais, jusqu’au {longDate(live.withdraw_until)}.
              </p>
            )}
            <div className="row flex-wrap gap-2">
              {options.map((option) => (
                <Button key={option} variant="outline" onClick={() => setKind(option)}>
                  {END_TEXT[option].open}
                </Button>
              ))}
            </div>
          </>
        ) : (
          <form
            className="col gap-3.5"
            onSubmit={(event) => {
              event.preventDefault();
              end.mutate(kind);
            }}
          >
            <p className="text-[14px]">
              {kind === 'withdraw'
                ? `Contrat ${contract.number} : vous renoncez au contrat. Seuls les jours déjà écoulés restent dus.`
                : `Contrat ${contract.number} : le contrat se termine aujourd’hui, ou à la fin du premier mois s’il est en cours. Les jours payés d’avance et non utilisés vous sont remboursés.`}
            </p>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <FormField
                id="end-name"
                label="Votre nom"
                autoComplete="name"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FormField
                id="end-email"
                label="Votre e-mail (accusé de réception)"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            {end.error && (
              <p role="alert" className="err">
                {errorMessage(end.error, 'Demande non enregistrée : réessayez ou contactez-nous.')}
              </p>
            )}
            <div className="row justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setKind(null)}>
                Retour
              </Button>
              <Button type="submit" disabled={end.isPending}>
                {END_TEXT[kind].confirm}
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
