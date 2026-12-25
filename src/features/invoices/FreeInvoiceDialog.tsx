import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Plus } from 'lucide-react';
import { SuggestField } from '@/components/SuggestField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { NewClientInline } from '@/features/rentals/NewClientInline';
import { findClientByName } from '@/features/repair-orders/api';
import { useClientSuggestions } from '@/features/repair-orders/hooks';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmitOnce } from '@/lib/use-submit-once';
import { createFreeInvoice } from './api';
import { useInvoiceMutation } from './hooks';

/** Direction : facture sans OR ni immatriculation (pièce, huile, carburant…). Le brouillon s'ouvre aussitôt. */
export function FreeInvoiceDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [addingClient, setAddingClient] = useState(false);
  const suggestions = useClientSuggestions(useDebounced(name)).data ?? [];
  const { busy, run, requestId } = useSubmitOnce();

  const create = useInvoiceMutation(async (clientId: string) => {
    const id = await createFreeInvoice({ id: clientId }, requestId(clientId));
    await navigate(`/factures/${id}`);
  }, 'Brouillon créé');

  const submit = () =>
    run(async () => {
      const typed = name.trim();
      if (!typed) {
        setError('Indique le client');
        return;
      }
      let client;
      try {
        client = await findClientByName(typed);
      } catch {
        setError('Client non vérifié : réessaie');
        return;
      }
      if (!client) {
        setError('Client inconnu : choisis-le dans la liste, ou « Nouveau client ».');
        return;
      }
      await create.mutateAsync(client.id);
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Facture sans véhicule</DialogTitle>
          <DialogDescription>
            Un brouillon s’ouvre, sans OR ni immatriculation. Tu y ajoutes ensuite les lignes.
          </DialogDescription>
        </DialogHeader>
        {addingClient ? (
          <NewClientInline
            initialName={name.trim()}
            onCreated={(id) => void run(() => create.mutateAsync(id))}
            onCancel={() => setAddingClient(false)}
          />
        ) : (
          <form
            id="free-invoice"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="col items-start gap-2 [&>.field]:w-full">
              <SuggestField
                id="free-invoice-client"
                label="Client"
                placeholder="Nom du client / société"
                value={name}
                error={error}
                onValueChange={(value) => {
                  setName(value);
                  setError(undefined);
                }}
                suggestions={suggestions.map((client) => ({ key: client.id, label: client.name }))}
                onPick={(item) => {
                  setName(item.label);
                  setError(undefined);
                }}
              />
              <Button type="button" variant="ghost" size="sm" onClick={() => setAddingClient(true)}>
                <Plus /> Nouveau client
              </Button>
            </div>
          </form>
        )}
        {!addingClient && (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Annuler
            </Button>
            <Button type="submit" form="free-invoice" disabled={busy}>
              {busy ? 'Création…' : 'Créer le brouillon'}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
