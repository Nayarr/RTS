import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { SectionCard } from '@/components/SectionCard';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { canEditClients } from '@/features/auth/roles';
import { useProfile } from '@/features/auth/useProfile';
import { updateClientBilling, type ClientBilling } from './api';
import { useInvoiceMutation } from './hooks';
import { countryName, foreignIdField, isForeign } from '@/lib/countries';
import { formatSiret, siretField, siretValue } from '@/lib/siret';

const billingSchema = z.object({
  billing_address: z.string().trim().max(300),
  siret: siretField,
  foreign_id: foreignIdField,
  email: z.union([z.literal(''), z.email('Adresse e-mail invalide')]),
});
type BillingValues = z.infer<typeof billingSchema>;

const toForm = (client: ClientBilling): BillingValues => ({
  billing_address: client.billing_address ?? '',
  siret: formatSiret(client.siret),
  foreign_id: client.foreign_id ?? '',
  email: client.email ?? '',
});

/** Coordonnées de facturation du client (mentions obligatoires), reprises à l'émission. */
export function ClientBillingCard({ clientId, client }: { clientId: string; client: ClientBilling }) {
  // Client étranger : n° d'entreprise de son pays à la place du SIRET
  const foreign = isForeign(client.country);
  // Comptable : coordonnées lues ici, complétées sur la fiche par la réception ou la direction
  const { data: profile } = useProfile();
  const readOnly = !canEditClients(profile?.role);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<BillingValues>({ resolver: zodResolver(billingSchema), values: toForm(client) });

  const save = useInvoiceMutation(
    (values: BillingValues) =>
      updateClientBilling(clientId, {
        billing_address: values.billing_address || null,
        ...(foreign ? { foreign_id: values.foreign_id || null } : { siret: siretValue(values.siret) }),
        email: values.email.toLowerCase() || null,
      }),
    'Coordonnées du client enregistrées',
  );

  return (
    <SectionCard
      id="client-billing"
      title={`Client : ${client.name}`}
      description={`Adresse et ${foreign ? 'n° d’entreprise' : 'SIRET'} figurent sur la facture ; ils sont enregistrés sur la fiche du client.`}
      onSubmit={handleSubmit((values) => save.mutate(values))}
      dirty={isDirty}
      pending={save.isPending}
      onCancel={() => reset()}
      readOnly={readOnly}
    >
      <div className="grid gap-3.5 sm:grid-cols-[2fr_1fr_1fr]">
        <div className="field">
          <Label htmlFor="billing-address">Adresse de facturation</Label>
          <Textarea
            id="billing-address"
            rows={2}
            placeholder="N°, rue, code postal, ville"
            {...register('billing_address')}
          />
        </div>
        {foreign ? (
          <FormField
            id="billing-foreign-id"
            label={`N° d’entreprise (${countryName(client.country)})`}
            placeholder="BE 0123.456.789"
            error={errors.foreign_id?.message}
            {...register('foreign_id')}
          />
        ) : (
          <FormField
            id="billing-siret"
            label="SIRET"
            inputMode="numeric"
            placeholder="984 989 137 00018"
            className="num"
            error={errors.siret?.message}
            {...register('siret')}
          />
        )}
        <FormField
          id="billing-email"
          label="E-mail"
          type="email"
          error={errors.email?.message}
          {...register('email')}
        />
      </div>
    </SectionCard>
  );
}
