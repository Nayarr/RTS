import { useState } from 'react';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { addPartReference } from './api';
import { partsKey, useCatalogMutation } from './hooks';

interface PartReferenceDialogProps {
  partId: string;
  designation: string;
  onClose: () => void;
}

/** Nouvelle référence d'une pièce : constructeur (sans marque) ou d'une marque. */
export function PartReferenceDialog({ partId, designation, onClose }: PartReferenceDialogProps) {
  const [ref, setRef] = useState('');
  const [brand, setBrand] = useState('');
  const [error, setError] = useState<string>();
  const add = useCatalogMutation(
    partsKey,
    () => addPartReference(partId, ref, brand),
    brand.trim() ? `Référence ${brand.trim()} ajoutée` : 'Référence constructeur ajoutée',
  );

  const submit = () => {
    if (!/[0-9]/.test(ref) || ref.replace(/[^A-Za-z0-9]/g, '').length < 3) {
      setError('Au moins 3 caractères dont un chiffre');
      return;
    }
    add.mutate(undefined, { onSuccess: onClose });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ajouter une référence</DialogTitle>
          <DialogDescription>
            {designation} : les achats et devis de cette référence iront sur la pièce.
          </DialogDescription>
        </DialogHeader>
        <form
          id="part-reference-form"
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField
            id="part-reference-ref"
            label="Référence"
            value={ref}
            error={error}
            onChange={(event) => {
              setRef(event.target.value);
              setError(undefined);
            }}
          />
          <FormField
            id="part-reference-brand"
            label="Marque"
            hint="Vide : référence constructeur"
            value={brand}
            onChange={(event) => setBrand(event.target.value)}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="part-reference-form" disabled={add.isPending}>
            {add.isPending ? 'Ajout…' : 'Ajouter'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
