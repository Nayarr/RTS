import { useEffect } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { CircleCheck } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/app/PageHeader';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { SuggestField } from '@/components/SuggestField';
import { Button } from '@/components/ui/button';
import { canEditClients } from '@/features/auth/roles';
import { useProfile } from '@/features/auth/useProfile';
import { formatPlate } from '@/features/repair-orders/constants';
import type { NewClientValues } from '@/features/customers/domain';
import { useKnownVehicle } from '@/features/repair-orders/hooks';
import { NewClientFields } from '@/features/repair-orders/NewClientFields';
import { useClientEntry } from '@/features/repair-orders/use-client-entry';
import { createQuote } from './api';
import { useQuoteMutation } from './hooks';
import { useSubmitOnce } from '@/lib/use-submit-once';
import { cn } from '@/lib/utils';

const VEHICLE_CHOICES = [
  { value: 'pl', label: 'PL', detail: 'Poids lourd' },
  { value: 'vul', label: 'VUL', detail: 'Utilitaire léger' },
  { value: 'remorque', label: 'Remorque', detail: 'Semi / remorque' },
] as const;

const newQuoteSchema = z.object({
  client_name: z.string().trim().min(1, 'Indique le client').max(120),
  plate: z.string().max(20),
  vehicle_type: z.enum(['pl', 'vul', 'remorque']),
});
type NewQuoteValues = z.infer<typeof newQuoteSchema>;

const NO_NEW_RECORD = 'sa fiche est créée par la réception ou la direction.';

/** Devis sans OR (demande de prix) : client obligatoire, véhicule facultatif. */
export function NewQuotePage() {
  const navigate = useNavigate();
  // Comptable : devis pour un client (et un véhicule) déjà en base, il ne crée pas de fiche
  const { data: profile } = useProfile();
  const canCreateClient = canEditClients(profile?.role);
  const {
    control,
    handleSubmit,
    setValue,
    getFieldState,
    formState: { errors },
  } = useForm<NewQuoteValues>({
    resolver: zodResolver(newQuoteSchema),
    defaultValues: { client_name: '', plate: '', vehicle_type: 'pl' },
  });

  const plate = useWatch({ control, name: 'plate' });
  const clientName = useWatch({ control, name: 'client_name' });
  const vehicleLookup = useKnownVehicle(plate);
  const knownVehicle = vehicleLookup.data ?? null;
  const unknownVehicle = !canCreateClient && vehicleLookup.isSuccess && vehicleLookup.data === null;
  const clientEntry = useClientEntry(clientName, { label: 'créer le devis' });

  useEffect(() => {
    if (!knownVehicle) return;
    if (!getFieldState('vehicle_type').isDirty) setValue('vehicle_type', knownVehicle.vehicle_type);
    if (!getFieldState('client_name').isDirty && knownVehicle.client_name) {
      setValue('client_name', knownVehicle.client_name);
    }
  }, [knownVehicle, getFieldState, setValue]);

  const { busy, run, requestId } = useSubmitOnce();
  const create = useQuoteMutation(
    async ({ values, client }: { values: NewQuoteValues; client: NewClientValues | null }) => {
      const clientName = client ? await clientEntry.createNewClient(client) : values.client_name.trim();
      const id = await createQuote(
        {
          client_name: clientName,
          plate: values.plate.trim(),
          vehicle_type: values.vehicle_type,
        },
        requestId(values),
      );
      await navigate(`/devis/${id}`);
    },
    'Devis créé',
  );

  const knownClient = clientEntry.suggestions.some(
    (client) => client.name.toLowerCase() === clientName.trim().toLowerCase(),
  );

  return (
    <>
      <PageHeader
        back={{ to: '/devis', label: 'Retour aux devis' }}
        crumbs={[{ label: 'Facturation' }, { label: 'Devis', to: '/devis' }, { label: 'Nouveau' }]}
        title="Nouveau devis"
      />

      <div className="flex justify-center pt-0 lg:pt-6">
        <form
          id="new-quote"
          noValidate
          className="card w-full max-w-[640px] overflow-hidden"
          onSubmit={handleSubmit(
            (values) => {
              if (!canCreateClient && (clientEntry.isNewClient || unknownVehicle)) {
                toast.error(`${clientEntry.isNewClient ? 'Client' : 'Véhicule'} inconnu : ${NO_NEW_RECORD}`);
                return;
              }
              return run(async () => {
                const result = await clientEntry.check(values.client_name);
                if (result.ok) await create.mutateAsync({ values, client: result.client });
              });
            },
            () => {
              if (clientEntry.isNewClient) void clientEntry.form.trigger();
            },
          )}
        >
          <div className="card-h flex-col items-start gap-1 px-6 py-5">
            <h2 className="h2 text-[22px]">Demande de prix</h2>
            <span className="hint">
              Pour un devis sans OR. Les devis liés à un OR se préparent depuis la fiche de l’OR.
            </span>
          </div>
          <div className="card-b col gap-[18px] px-6 py-[22px]">
            <div>
              <Controller
                control={control}
                name="client_name"
                render={({ field }) => (
                  <SuggestField
                    id="quote-client"
                    label="Client"
                    placeholder="Nom du client / société"
                    className="h-12 text-[15px]"
                    error={errors.client_name?.message}
                    value={field.value}
                    onBlur={field.onBlur}
                    onValueChange={field.onChange}
                    suggestions={clientEntry.suggestions.map((client) => ({
                      key: client.id,
                      label: client.name,
                    }))}
                    onPick={(item) => field.onChange(item.label)}
                  />
                )}
              />
              {knownClient && (
                <span className="hint row mt-1.5 gap-1.5 text-success!">
                  <CircleCheck className="i xs" /> Client existant : coordonnées reprises sur le devis
                </span>
              )}
            </div>
            {clientEntry.isNewClient &&
              (canCreateClient ? (
                <NewClientFields form={clientEntry.form} onKindChange={clientEntry.changeKind} />
              ) : (
                <span className="hint text-destructive!">Client inconnu : {NO_NEW_RECORD}</span>
              ))}
            <Controller
              control={control}
              name="plate"
              render={({ field }) => (
                <FormField
                  id="quote-plate"
                  label="Immatriculation (facultatif)"
                  placeholder="AB-123-CD"
                  autoComplete="off"
                  className="plate h-12 text-lg uppercase"
                  value={field.value}
                  onBlur={field.onBlur}
                  onChange={(event) => field.onChange(formatPlate(event.target.value))}
                />
              )}
            />
            {unknownVehicle && (
              <span className="hint -mt-3 text-destructive!">Véhicule inconnu : {NO_NEW_RECORD}</span>
            )}
            <Controller
              control={control}
              name="vehicle_type"
              render={({ field }) => (
                <fieldset className="field">
                  <legend className="lbl mb-1.5">Type de véhicule</legend>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    {VEHICLE_CHOICES.map((choice) => {
                      const selected = field.value === choice.value;
                      return (
                        <label
                          key={choice.value}
                          className={cn(
                            'card row cursor-pointer gap-2.5 p-3.5',
                            selected &&
                              'border-primary shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_15%,transparent)]',
                          )}
                        >
                          <input
                            type="radio"
                            name="vehicle_type"
                            className="sr-only"
                            value={choice.value}
                            checked={selected}
                            onChange={() => field.onChange(choice.value)}
                          />
                          <span className={cn('radio', selected && 'on')} aria-hidden />
                          <span className="col gap-0 text-left">
                            <b>{choice.label}</b>
                            <span className="hint">{choice.detail}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <span className="hint">Le type choisit les forfaits proposés dans l’éditeur.</span>
                </fieldset>
              )}
            />
          </div>
          <div className="modal-f px-6 py-4">
            <Button variant="ghost" asChild>
              <Link to="/devis">Annuler</Link>
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Création…' : 'Créer le devis'}
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
