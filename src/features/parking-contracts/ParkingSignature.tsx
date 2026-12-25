import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { PdfPreviewDialog, type PdfFile } from '@/components/PdfPreviewDialog';
import { SendLinkDialog } from '@/components/SendLinkDialog';
import { Button } from '@/components/ui/button';
import {
  fetchClientContact,
  publicDocumentUrl,
  updateClientContact,
} from '@/features/documents/client-contact';
import { formatDate, formatDateTime } from '@/features/repair-orders/constants';
import { errorMessage } from '@/lib/error-message';
import type { ContactValues, SendLinkMessage } from '@/lib/send-links';
import {
  fetchParkingDocument,
  fetchParkingSignatureRequest,
  requestParkingSignature,
  shareParkingContract,
  type ParkingContract,
} from './api';
import { parkingKey } from './hooks';
import { parkingCopyMessage, parkingSignatureMessage } from './messages';
import { parkingPdf, SIGN_LABEL } from './send';

interface Prepared {
  signing: boolean;
  link: string;
  message: SendLinkMessage;
  senderEmail: string | null;
  contact: ContactValues;
}

/** Contrat écrit : aperçu PDF, envoi à signer, suivi de la signature, exemplaire signé. */
export function ParkingSignature({
  contract,
  autoSend,
  onAutoSend,
}: {
  contract: ParkingContract;
  /** Contrat tout juste créé : le message d'envoi s'ouvre tout seul, une seule fois. */
  autoSend: boolean;
  onAutoSend: () => void;
}) {
  const queryClient = useQueryClient();
  const signed = contract.signed_at !== null;
  const open = contract.status !== 'ended';
  const key = [...parkingKey, contract.id, 'signature-request'];
  const request = useQuery({
    queryKey: key,
    queryFn: () => fetchParkingSignatureRequest(contract.id),
    enabled: !signed,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 10_000 : false),
  });
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [pdf, setPdf] = useState<PdfFile | null>(null);

  const requestStatus = request.data?.status;
  useEffect(() => {
    // La demande suivie vient d'être signée : la fiche se met à jour
    if (requestStatus === 'signed' && !signed) void queryClient.invalidateQueries({ queryKey: parkingKey });
  }, [requestStatus, signed, queryClient]);

  const preview = useMutation({
    mutationFn: () => parkingPdf(contract.id, contract.signature_file_id),
    onSuccess: setPdf,
    onError: () => toast.error('Contrat PDF impossible à générer'),
  });
  const prepare = useMutation({
    mutationFn: async (signing: boolean) => {
      const [token, document, contact] = await Promise.all([
        signing
          ? requestParkingSignature(contract.id).then((created) => created.token ?? '')
          : shareParkingContract(contract.id),
        fetchParkingDocument(contract.id),
        fetchClientContact(contract.client_id),
      ]);
      const link = publicDocumentUrl(token);
      return {
        signing,
        link,
        message: (signing ? parkingSignatureMessage : parkingCopyMessage)(document, link),
        senderEmail: document.lessor.email,
        contact: { email: contact.email ?? '', phone: contact.phone ?? '', others: contact.others },
      };
    },
    onSuccess: (value) => {
      setPrepared(value);
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error(errorMessage(error, 'Envoi impossible')),
  });

  // Contrat tout juste créé mais pas parti par l'appli : le message prêt s'ouvre une fois
  const started = useRef(false);
  const { mutate } = prepare;
  useEffect(() => {
    if (!autoSend || signed || started.current) return;
    started.current = true;
    mutate(true);
    // Un rechargement de la page ne rouvre pas le message
    onAutoSend();
  }, [autoSend, signed, mutate, onAutoSend]);

  const pending = !signed && request.data?.status === 'pending' ? request.data : null;
  const name = contract.revision > 1 ? `Avenant n° ${contract.revision - 1}` : 'Contrat';

  return (
    <section data-slot="card" className="card" aria-labelledby="parking-signature">
      <div className="card-h">
        <h2 className="h2" id="parking-signature">
          {name}
        </h2>
        <span className={`badge ${signed ? 's-ok' : 's-warn'}`}>{signed ? 'Signé' : 'À signer'}</span>
      </div>
      <div className="card-b col gap-3">
        <p className="hint">
          {signed
            ? `Signé en ligne par ${contract.signer_name} le ${formatDateTime(contract.signed_at)}.`
            : pending
              ? `En attente de signature. Lien valable jusqu’au ${formatDate(pending.expires_at)}.`
              : requestStatus === 'expired'
                ? 'Le lien de signature a expiré : renvoie-le au client.'
                : 'Le client n’a pas encore reçu son lien de signature.'}
        </p>
        {!signed && open && (
          <Button disabled={prepare.isPending} onClick={() => prepare.mutate(true)}>
            <Mail /> {pending ? 'Renvoyer à signer' : 'Envoyer à signer'}
          </Button>
        )}
        {signed && (
          <Button variant="outline" disabled={prepare.isPending} onClick={() => prepare.mutate(false)}>
            <Send /> Envoyer l’exemplaire signé
          </Button>
        )}
        <Button variant="outline" disabled={preview.isPending} onClick={() => preview.mutate()}>
          <Eye /> Voir le contrat (PDF)
        </Button>
      </div>
      {prepared && (
        <SendLinkDialog
          title={`${contract.number} : ${prepared.signing ? 'contrat à signer' : 'exemplaire du client'}`}
          intro={
            prepared.signing
              ? 'Le client relit le contrat et le signe en ligne, sans compte. Le lien est valable 7 jours.'
              : 'Le client pourra consulter et télécharger son contrat signé à tout moment.'
          }
          link={prepared.link}
          linkLabel={prepared.signing ? SIGN_LABEL : 'Consulter mon contrat'}
          message={prepared.message}
          senderEmail={prepared.senderEmail}
          mailCategory="signature"
          contact={prepared.contact}
          onContactSave={(contact) => {
            updateClientContact(contract.client_id, {
              email: contact.email.trim() || null,
              phone: contact.phone.trim() || null,
            }).then(
              () => toast.success('Coordonnées du client enregistrées'),
              () => toast.error('Coordonnées non enregistrées'),
            );
          }}
          attachments={{
            label: `Contrat ${contract.number} (PDF)`,
            load: async () => [await parkingPdf(contract.id, contract.signature_file_id)],
          }}
          onClose={() => setPrepared(null)}
        />
      )}
      {pdf && <PdfPreviewDialog file={pdf} onClose={() => setPdf(null)} />}
    </section>
  );
}
