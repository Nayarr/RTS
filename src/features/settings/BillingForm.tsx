import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { pickDirty } from '@/lib/forms';
import { FormField } from '@/components/FormField';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { updateCompanySettings, type CompanySettings } from './api';
import { useSaveSettings } from './hooks';
import { billingFromForm, billingSchema, billingToForm, type BillingValues } from './schemas';
import { SectionCard } from '@/components/SectionCard';

/** TVA par défaut, délais et mentions légales des factures. */
export function BillingForm({ company }: { company: CompanySettings }) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<BillingValues>({ resolver: zodResolver(billingSchema), values: billingToForm(company) });

  const save = useSaveSettings(
    (values: BillingValues) => updateCompanySettings(pickDirty(billingFromForm(values), dirtyFields)),
    'Réglages de facturation enregistrés',
  );

  return (
    <SectionCard
      id="billing-form"
      title="Devis et factures"
      description="Valeurs proposées par défaut à la création des devis et factures ; déjà émis, un document ne change plus."
      onSubmit={handleSubmit((values) => save.mutate(values))}
      dirty={isDirty}
      pending={save.isPending}
      onCancel={() => reset()}
    >
      <div className="grid gap-3.5 sm:grid-cols-3">
        <FormField
          id="default_vat_rate"
          label="TVA par défaut (%)"
          type="number"
          step="0.01"
          inputMode="decimal"
          className="num"
          error={errors.default_vat_rate?.message}
          {...register('default_vat_rate', { valueAsNumber: true })}
        />
        <FormField
          id="payment_terms_days"
          label="Délai de paiement (jours)"
          type="number"
          inputMode="numeric"
          className="num"
          error={errors.payment_terms_days?.message}
          {...register('payment_terms_days', { valueAsNumber: true })}
        />
        <FormField
          id="quote_validity_days"
          label="Validité des devis (jours)"
          type="number"
          inputMode="numeric"
          className="num"
          error={errors.quote_validity_days?.message}
          {...register('quote_validity_days', { valueAsNumber: true })}
        />
      </div>
      <FormField
        id="go_live_on"
        type="date"
        label="Date de mise en service"
        hint="Les factures émises avant cette date (essais), leurs avoirs et leurs paiements restent dans l’historique mais sortent des statistiques, du pilotage et de l’export comptable. Vide : tout compte."
        error={errors.go_live_on?.message}
        className="sm:max-w-[14rem]"
        {...register('go_live_on')}
      />
      <FormField
        id="supplies_fee_ht"
        label="Ligne « Fournitures et recyclage » (€ HT)"
        inputMode="decimal"
        className="num sm:max-w-[16rem]"
        placeholder="Aucune"
        hint="Ajoutée à chaque nouveau devis et nouvelle facture, supprimable et modifiable sur le document. Après un devis accepté, la facture reprend la ligne du devis. Vide : pas de ligne."
        error={errors.supplies_fee_ht?.message}
        {...register('supplies_fee_ht')}
      />
      <fieldset className="col gap-2">
        <legend className="b mb-1">Frais de stationnement (€ HT par jour)</legend>
        <div className="grid gap-3.5 sm:grid-cols-3">
          {(
            [
              ['parking_rate_pl', 'Poids lourd'],
              ['parking_rate_remorque', 'Remorque'],
              ['parking_rate_vul', 'Véhicule utilitaire'],
            ] as const
          ).map(([field, label]) => (
            <FormField
              key={field}
              id={field}
              label={label}
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              className="num"
              error={errors[field]?.message}
              {...register(field, { valueAsNumber: true })}
            />
          ))}
        </div>
        <p className="hint">
          Facturés depuis l’OR (bouton « Frais de stationnement »). Pense à reporter un nouveau tarif dans
          l’article « Frais de parking » des conditions générales ci-dessous.
        </p>
      </fieldset>
      <div className="field">
        <Label htmlFor="invoice_legal_mentions">Mentions légales des factures (une par ligne)</Label>
        <Textarea
          id="invoice_legal_mentions"
          rows={6}
          aria-invalid={errors.invoice_legal_mentions ? true : undefined}
          {...register('invoice_legal_mentions')}
        />
      </div>
      <div className="field">
        <Label htmlFor="quote_legal_mentions">Mentions des devis (une par ligne)</Label>
        <Textarea
          id="quote_legal_mentions"
          rows={2}
          aria-invalid={errors.quote_legal_mentions ? true : undefined}
          {...register('quote_legal_mentions')}
        />
      </div>
      <div className="field">
        <Label htmlFor="invoice_terms">Conditions générales de vente (dernière page de chaque facture)</Label>
        <Textarea
          id="invoice_terms"
          rows={12}
          aria-invalid={errors.invoice_terms ? true : undefined}
          {...register('invoice_terms')}
        />
      </div>
      <div className="field">
        <Label htmlFor="vat_exempt_mention_eu">
          Facture sans TVA, client de l’Union européenne (n° vérifié) : mention
        </Label>
        <Textarea
          id="vat_exempt_mention_eu"
          rows={2}
          aria-invalid={errors.vat_exempt_mention_eu ? true : undefined}
          {...register('vat_exempt_mention_eu')}
        />
      </div>
      <div className="field">
        <Label htmlFor="vat_exempt_mention_other">Facture sans TVA, autres cas : mention</Label>
        <Textarea
          id="vat_exempt_mention_other"
          rows={2}
          aria-invalid={errors.vat_exempt_mention_other ? true : undefined}
          {...register('vat_exempt_mention_other')}
        />
      </div>
      <fieldset className="col gap-2">
        <legend className="b mb-1">Relance automatique des impayés (le lundi)</legend>
        <p className="hint">
          Paragraphe de chaque relance, après la liste des factures en retard. Après la 3e relance restée
          impayée, plus d’e-mail automatique : la direction est prévenue et prépare la mise en demeure depuis
          la facture.
        </p>
        {(
          [
            ['overdue_reminder_text_1', '1re relance : rappel courtois'],
            ['overdue_reminder_text_2', '2e relance : relance ferme'],
            ['overdue_reminder_text_3', '3e relance : dernière relance avant mise en demeure'],
          ] as const
        ).map(([field, label]) => (
          <div key={field} className="field">
            <Label htmlFor={field}>{label}</Label>
            <Textarea
              id={field}
              rows={3}
              aria-invalid={errors[field] ? true : undefined}
              {...register(field)}
            />
            {errors[field] && <p className="err">{errors[field]?.message}</p>}
          </div>
        ))}
      </fieldset>
    </SectionCard>
  );
}
