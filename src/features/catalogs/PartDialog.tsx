import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { saveCatalogPart, savePart, type Part } from './api';
import { partsKey, useCatalogMutation } from './hooks';
import { PartFields } from './PartFields';
import { partFromForm, partSchema, partToForm, type PartValues } from './schemas';

interface PartDialogProps {
  /** Pièce modifiée, ou `null` pour en ajouter une. */
  part: Part | null;
  /** Nouvelle référence d'une pièce existante : champs de départ (même référence constructeur). */
  template?: Part | null;
  onClose: () => void;
}

export function PartDialog({ part, template = null, onClose }: PartDialogProps) {
  const form = useForm<PartValues>({
    resolver: zodResolver(partSchema),
    defaultValues: partToForm(part ?? template),
  });

  const save = useCatalogMutation(
    partsKey,
    // Nouvelle pièce : une référence déjà connue complète la pièce existante, jamais de doublon
    (values: PartValues) =>
      part
        ? savePart(part.id, partFromForm(values))
        : saveCatalogPart(partFromForm(values), { saveSalePrice: true }),
    part ? 'Pièce mise à jour' : 'Pièce ajoutée à la base',
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{part ? 'Modifier la pièce' : 'Nouvelle pièce'}</DialogTitle>
          <DialogDescription>
            Proposée ensuite quand une pièce est ajoutée à un devis, une facture ou un OR.
          </DialogDescription>
        </DialogHeader>
        <form
          id="part-form"
          noValidate
          onSubmit={form.handleSubmit((values) => save.mutate(values, { onSuccess: onClose }))}
        >
          <PartFields form={form} idPrefix="part" />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="part-form" disabled={save.isPending}>
            {save.isPending ? 'Enregistrement…' : part ? 'Enregistrer' : 'Ajouter à la base'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
