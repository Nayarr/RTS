import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Info,
  MapPin,
  Package,
  PenLine,
  StickyNote,
  Truck,
  X,
} from 'lucide-react';
import { PageHeader } from '@/app/PageHeader';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { FormField } from '@/components/FormField';
import { SuggestField } from '@/components/SuggestField';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { NewClientValues } from '@/features/customers/domain';
import { PackageDialog } from '@/features/documents/AddLineButtons';
import { useServicePackages } from '@/features/documents/hooks';
import { packageFitsVehicle } from '@/features/documents/lines';
import { uploadFile } from '@/features/files/api';
import { useSettings } from '@/features/settings/hooks';
import { createRepairOrder } from './api';
import { TaskLinesInput } from './TaskLinesInput';
import { NO_ROADSIDE, roadsideProblem, roadsideSummary, type RoadsideValue } from './roadside';
import { RoadsideSummary } from './RoadsideSummary';
import { PackagesSummary } from './PackagesSummary';
import { taskLines } from './tasks';
import { RoadsideFields } from './RoadsideFields';
import { formatPlate, STATUS_META, VEHICLE_TYPES } from './constants';
import {
  useActiveTechnicians,
  useKnownVehicle,
  useRepairOrderMutation,
  useVehicleSuggestions,
} from './hooks';
import { InspectionRequiredToggle } from './InspectionRequiredToggle';
import { NewClientFields } from './NewClientFields';
import { NewOrderUpcoming } from './NewOrderUpcoming';
import { mileageValue, NO_DECLARED_OIL, type DeclaredOil } from './upcoming-work';
import { useClientEntry } from './use-client-entry';
// SAV : OR de reprise d'un autre OR
import { fetchSavOrigin } from './api';
import { SavResponsibleSelect } from './sav';
import {
  newRepairOrderDefaults,
  newRepairOrderSchema,
  toNewRepairOrderInput,
  type NewRepairOrderValues,
} from './schemas';
import { SignaturePad } from '@/components/SignaturePad';
import { useSignaturePad } from '@/components/use-signature-pad';
import { formatEuro } from '@/lib/numbers';
import { useSubmitOnce } from '@/lib/use-submit-once';
import { cn } from '@/lib/utils';
import { ContractServiceToggle } from '@/features/contracts/ContractServiceToggle';

const UNASSIGNED = 'none';

/** OR à créer, avec la fiche du client quand il n'est pas encore en base. */
interface Submission {
  values: NewRepairOrderValues;
  client: NewClientValues | null;
}

/** Où le client signe : sur cet écran, sur la borne (client sur place) ou par lien e-mail (client absent). */
type SignatureMode = 'screen' | 'borne' | 'email';
const SIGNATURE_MODES: { value: SignatureMode; label: string; hint: string }[] = [
  {
    value: 'screen',
    label: 'Sur cet écran',
    hint: 'Accord du client pour l’intervention, signé sur l’écran.',
  },
  {
    value: 'borne',
    label: 'Sur la borne',
    hint: 'Client sur place : la demande s’affiche sur la borne pendant 1 minute, dès la création de l’OR.',
  },
  {
    value: 'email',
    label: 'Par e-mail',
    hint: 'Client absent : un lien de signature (valable 7 jours) est prêt à envoyer dès la création de l’OR.',
  },
];

/** Nouvel ordre de réparation (bureau). */
export function NewRepairOrderPage() {
  const navigate = useNavigate();
  const signature = useSignaturePad();
  const [signatureMode, setSignatureMode] = useState<SignatureMode>('screen');
  const [inspectionRequired, setInspectionRequired] = useState(false);
  const [roadside, setRoadside] = useState<RoadsideValue>(NO_ROADSIDE);
  const settings = useSettings();
  const technicians = useActiveTechnicians();
  const [pending, setPending] = useState<Submission | null>(null);
  const [declaredOil, setDeclaredOil] = useState<DeclaredOil>(NO_DECLARED_OIL);
  const [packageDialogOpen, setPackageDialogOpen] = useState(false);
  const servicePackages = useServicePackages();

  const {
    register,
    control,
    handleSubmit,
    setValue,
    getFieldState,
    formState: { errors },
  } = useForm<NewRepairOrderValues>({
    resolver: zodResolver(newRepairOrderSchema),
    defaultValues: newRepairOrderDefaults(),
  });

  // SAV (bouton « SAV » d'un OR ou d'une facture) : même véhicule et client que l'OR d'origine
  const [params] = useSearchParams();
  const savOriginId = params.get('sav');
  const savOrigin = useQuery({
    queryKey: ['repair-orders', 'sav-origin', savOriginId],
    queryFn: () => fetchSavOrigin(savOriginId ?? ''),
    enabled: Boolean(savOriginId),
  });
  const origin = savOrigin.data ?? null;
  const [savResponsible, setSavResponsible] = useState<string | null>(null);
  const responsible = savResponsible ?? origin?.technician_id ?? null;
  useEffect(() => {
    if (!origin) return;
    if (!getFieldState('plate').isDirty) setValue('plate', origin.plate ?? '');
    if (origin.vehicle_type) setValue('vehicle_type', origin.vehicle_type);
    if (!getFieldState('client_name').isDirty) setValue('client_name', origin.client_name ?? '');
  }, [origin, getFieldState, setValue]);

  const plate = useWatch({ control, name: 'plate' });
  const clientName = useWatch({ control, name: 'client_name' });
  const plannedStart = useWatch({ control, name: 'planned_start' });
  const plannedDate = useWatch({ control, name: 'planned_date' });
  const vehicleType = useWatch({ control, name: 'vehicle_type' });
  const mileage = useWatch({ control, name: 'mileage' });
  const requestedWork = useWatch({ control, name: 'requested_work' });
  const packageIds = useWatch({ control, name: 'package_ids' });
  // Forfaits choisis, dans l'ordre (intitulé et prix du catalogue)
  const chosenPackages = packageIds.flatMap(
    (id) => servicePackages.data?.filter((item) => item.id === id) ?? [],
  );
  const setPackageIds = (ids: string[]) =>
    setValue('package_ids', ids, { shouldDirty: true, shouldValidate: true });
  // Type de véhicule changé : les forfaits d'un autre type sont retirés
  const unfitPackages = chosenPackages.filter((item) => !packageFitsVehicle(item.category, vehicleType));
  useEffect(() => {
    if (unfitPackages.length === 0) return;
    setValue(
      'package_ids',
      packageIds.filter((id) => !unfitPackages.some((item) => item.id === id)),
      { shouldDirty: true },
    );
    toast.info(
      `Forfait retiré (autre type de véhicule) : ${unfitPackages.map((item) => item.name).join(', ')}`,
    );
  }, [unfitPackages, packageIds, setValue]);
  // Départ prévu (date et heure du planning) : trafic de ce moment pour le trajet du dépannage
  const departAt =
    plannedDate && plannedStart ? new Date(`${plannedDate}T${plannedStart}`).toISOString() : null;
  const knownVehicle = useKnownVehicle(plate).data ?? null;
  const vehicleSuggestions = useVehicleSuggestions(plate).data ?? [];
  const clientEntry = useClientEntry(clientName, { label: 'créer l’OR' });
  const { isNewClient } = clientEntry;
  const clientSuggestions = clientEntry.suggestions;

  // Véhicule connu : type et client repris, sauf s'ils ont déjà été saisis.
  useEffect(() => {
    if (!knownVehicle) return;
    if (!getFieldState('vehicle_type').isDirty) setValue('vehicle_type', knownVehicle.vehicle_type);
    if (!getFieldState('client_name').isDirty && knownVehicle.client_name) {
      setValue('client_name', knownVehicle.client_name);
    }
  }, [knownVehicle, getFieldState, setValue]);

  // Entretien du contrat : choix gardé pour ce véhicule seulement
  const [contractService, setContractService] = useState<{ vehicleId: string; contractId: string } | null>(
    null,
  );
  const contractId =
    contractService && contractService.vehicleId === knownVehicle?.id ? contractService.contractId : null;

  const { busy, run, requestId } = useSubmitOnce();
  const create = useRepairOrderMutation(
    async ({ values, client }: Submission) => {
      // Nouveau client : sa fiche est créée d'abord, l'OR lui est rattaché par son nom.
      const clientName = client ? await clientEntry.createNewClient(client) : values.client_name;
      const blob = signatureMode === 'screen' ? await signature.toBlob() : null;
      const signatureFileId = blob
        ? await uploadFile(blob, { category: 'signature', name: 'signature-client.png' })
        : null;
      // Note, dépannage, vidange déclarée et SAV partent avec l'OR : tout est enregistré, ou rien
      return createRepairOrder({
        ...toNewRepairOrderInput({ ...values, client_name: clientName }, signatureFileId),
        inspection_required: inspectionRequired,
        request_id: requestId({
          values,
          signatureMode,
          inspectionRequired,
          roadside,
          declaredOil,
          contractId,
          sav: [savOriginId, responsible],
        }),
        technician_note: values.technician_note.trim(),
        ...(roadside.enabled
          ? {
              roadside: {
                address: roadside.address,
                km: roadside.km,
                minutes: roadside.minutes,
                price_ht: roadside.manualPrice,
              },
            }
          : {}),
        ...(declaredOil.date
          ? { oil_change: { date: declaredOil.date, mileage: mileageValue(declaredOil.mileage) } }
          : {}),
        ...(origin?.id ? { sav: { origin_id: origin.id, responsible_id: responsible } } : {}),
        ...(contractId ? { maintenance_contract_id: contractId } : {}),
      });
    },
    null, // notification avec le numéro d'OR ci-dessous
  );

  const submit = (submission: Submission) =>
    create.mutateAsync(submission, {
      onSuccess: (order) => {
        toast.success(`${order.number} créé pour ${submission.values.plate.toUpperCase()}`);
        // Borne / e-mail : la fiche OR lance la demande de signature dès son ouverture.
        void navigate(
          signatureMode === 'screen' ? `/or/${order.id}` : `/or/${order.id}?signature=${signatureMode}`,
        );
      },
    });

  // Comme l'ancienne appli : confirmation si un OR non facturé existe déjà pour ce véhicule.
  const confirmOrSubmit = async (submission: Submission) => {
    if (knownVehicle?.open_orders.length) setPending(submission);
    else await submit(submission);
  };
  const onSubmit = handleSubmit(
    (values) => {
      const problem = roadsideProblem(roadside, settings.data?.app);
      if (problem) {
        toast.error(problem);
        return;
      }
      return run(async () => {
        const result = await clientEntry.check(values.client_name);
        if (result.ok) await confirmOrSubmit({ values, client: result.client });
      });
    },
    () => {
      if (isNewClient) void clientEntry.form.trigger();
    },
  );

  const openOrders = knownVehicle?.open_orders ?? [];
  // Signature sur cet écran : le client voit le lieu et le prix du déplacement au-dessus du cadre.
  const signatureRoadside = roadsideSummary(roadside, settings.data?.app);
  // … puis les forfaits et leur prix, avec le total si tout est au forfait.
  const signaturePackages =
    chosenPackages.length > 0
      ? {
          items: chosenPackages.map((item) => ({ name: item.name, price: item.price ?? 0 })),
          tasks: taskLines(requestedWork),
          vat_rate: settings.data?.company.default_vat_rate ?? 20,
        }
      : null;

  return (
    <>
      <PageHeader
        back={{ to: '/or', label: 'Retour aux ordres de réparation' }}
        crumbs={[{ label: 'Atelier' }, { label: 'Ordres de réparation', to: '/or' }, { label: 'Nouveau' }]}
        title={origin ? 'Nouvel OR de SAV' : 'Nouvel ordre de réparation'}
        actions={
          <>
            <Button variant="ghost" asChild>
              <Link to="/or">Annuler</Link>
            </Button>
            <Button type="submit" form="new-repair-order" disabled={busy}>
              <Check /> {busy ? 'Création…' : 'Créer l’OR'}
            </Button>
          </>
        }
      />

      <form
        id="new-repair-order"
        onSubmit={onSubmit}
        noValidate
        className="split w-full max-w-[1176px] grid-cols-1! lg:grid-cols-[minmax(0,1fr)_400px]!"
      >
        <div className="col gap-5">
          {origin && (
            <section
              data-slot="card"
              className="card sec col gap-3 border-l-4 border-l-[#7c3aed]"
              aria-label="SAV"
            >
              <p className="row flex-wrap gap-2">
                <span className="badge s-sav h-6 text-xs">SAV</span>
                <span>
                  Reprise de l’OR <b>{origin.number}</b> : décris les tâches comme pour un OR normal. Rien ne
                  sera facturé au client (main d’œuvre, pièces, fournitures).
                </span>
              </p>
              <SavResponsibleSelect id="sav-responsible" value={responsible} onChange={setSavResponsible} />
              <p className="hint">
                Le temps passé sur ce SAV et le prix d’achat des pièces comptent dans la performance du
                responsable, pas de celui qui fait la reprise.
              </p>
            </section>
          )}
          <section data-slot="card" className="card" aria-labelledby="new-ro-vehicle">
            <div className="card-h">
              <h2 className="h2" id="new-ro-vehicle">
                <Truck className="i" /> Véhicule et client
              </h2>
            </div>
            <div className="card-b col gap-4">
              <div className="g2 grid-cols-1! sm:grid-cols-2!">
                <Controller
                  control={control}
                  name="plate"
                  render={({ field }) => (
                    <SuggestField
                      id="plate"
                      label="Immatriculation"
                      placeholder="AB-123-CD"
                      className="plate lg h-12 text-xl uppercase"
                      error={errors.plate?.message}
                      value={field.value}
                      onBlur={field.onBlur}
                      onValueChange={(value) => field.onChange(formatPlate(value))}
                      suggestions={vehicleSuggestions.map((vehicle) => ({
                        key: vehicle.id,
                        label: vehicle.plate,
                        hint: vehicle.client_name,
                      }))}
                      onPick={(item) => {
                        const vehicle = vehicleSuggestions.find((candidate) => candidate.id === item.key);
                        if (!vehicle) return;
                        field.onChange(vehicle.plate);
                        setValue('vehicle_type', vehicle.vehicle_type, { shouldDirty: true });
                        if (vehicle.client_name) {
                          setValue('client_name', vehicle.client_name, { shouldDirty: true });
                        }
                      }}
                    />
                  )}
                />
                <Controller
                  control={control}
                  name="vehicle_type"
                  render={({ field }) => (
                    <div className="field">
                      <span className="lbl" id="vehicle_type-label">
                        Type de véhicule
                      </span>
                      <div className="seg h-12 self-start" role="group" aria-labelledby="vehicle_type-label">
                        {Object.entries(VEHICLE_TYPES).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            className={cn('h-10! px-[22px]!', field.value === value && 'on')}
                            aria-pressed={field.value === value}
                            onClick={() => field.onChange(value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                />
              </div>

              {knownVehicle &&
                (openOrders.length ? (
                  <Alert variant="destructive">
                    <AlertTriangle />
                    <AlertDescription>
                      {`OR non facturé déjà ouvert pour ce véhicule : ${openOrders
                        .map((o) => `${o.number} (${STATUS_META[o.status].label})`)
                        .join(', ')}.`}
                    </AlertDescription>
                  </Alert>
                ) : (
                  <p className="hint row gap-1.5 text-success!">
                    <CheckCircle2 className="i xs" />
                    {`Véhicule connu${knownVehicle.client_name ? ` · ${knownVehicle.client_name}` : ''}.`}
                  </p>
                ))}

              <div className="g2 grid-cols-1! sm:grid-cols-2!">
                <Controller
                  control={control}
                  name="client_name"
                  render={({ field }) => (
                    <SuggestField
                      id="client_name"
                      label="Client"
                      placeholder="Nom du client / société"
                      error={errors.client_name?.message}
                      value={field.value}
                      onBlur={field.onBlur}
                      onValueChange={field.onChange}
                      suggestions={clientSuggestions.map((client) => ({
                        key: client.id,
                        label: client.name,
                      }))}
                      onPick={(item) => field.onChange(item.label)}
                    />
                  )}
                />
                <FormField
                  id="mileage"
                  label="Kilométrage (optionnel)"
                  inputMode="numeric"
                  className="num"
                  error={errors.mileage?.message}
                  {...register('mileage')}
                />
              </div>

              {isNewClient && (
                <NewClientFields form={clientEntry.form} onKindChange={clientEntry.changeKind} />
              )}
            </div>
          </section>

          {plate.replace(/[^A-Za-z0-9]/g, '').length >= 4 && (
            <NewOrderUpcoming
              vehicleId={knownVehicle?.id ?? null}
              vehicleType={vehicleType}
              mileage={mileage ?? ''}
              requestedWork={requestedWork ?? ''}
              declaredOil={declaredOil}
              onDeclaredOilChange={setDeclaredOil}
              onAddTask={(task) => {
                const current = (requestedWork ?? '').trimEnd();
                setValue(
                  'requested_work',
                  current
                    ? `${current}
${task}`
                    : task,
                  {
                    shouldDirty: true,
                    shouldValidate: true,
                  },
                );
              }}
            />
          )}

          <section data-slot="card" className="card" aria-labelledby="new-ro-note">
            <div className="card-h">
              <h2 className="h2" id="new-ro-note">
                <StickyNote className="i" /> Note pour le technicien
              </h2>
            </div>
            <div className="card-b">
              <div className="field">
                <Label htmlFor="technician_note" className="sr-only">
                  Note pour le technicien (optionnel)
                </Label>
                <Textarea
                  id="technician_note"
                  rows={2}
                  placeholder="Ex. : clés au bureau, client qui attend sur place…"
                  aria-invalid={errors.technician_note ? true : undefined}
                  aria-describedby={errors.technician_note ? 'technician_note-error' : 'technician_note-hint'}
                  {...register('technician_note')}
                />
                {errors.technician_note ? (
                  <p id="technician_note-error" className="err">
                    {errors.technician_note.message}
                  </p>
                ) : (
                  <p id="technician_note-hint" className="hint">
                    Pas une tâche : une consigne affichée en haut de sa fiche OR.
                  </p>
                )}
              </div>
            </div>
          </section>

          <section data-slot="card" className="card">
            <div className="card-h">
              <h2 className="h2" id="new-ro-task">
                <ClipboardCheck className="i" /> Travaux à faire
              </h2>
            </div>
            <div className="card-b col gap-4">
              <div className="field">
                <Label htmlFor="requested_work" className="sr-only">
                  Tâche à faire
                </Label>
                {chosenPackages.length > 0 && (
                  <ol className="col gap-2" aria-label="Forfaits">
                    {chosenPackages.map((item, index) => (
                      <li key={item.id} className="row gap-2">
                        <span className="muted num w-5 shrink-0 text-right text-[13px]" aria-hidden>
                          {index + 1}.
                        </span>
                        <div className="row h-9 min-w-0 flex-1 gap-2.5 rounded-[7px] border border-input bg-card px-3 text-base md:text-sm">
                          <span className="badge s-ok shrink-0">Forfait</span>
                          <span className="truncate">{item.name}</span>
                          <b className="num ml-auto font-medium whitespace-nowrap">
                            {formatEuro(item.price)} HT
                          </b>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="shrink-0"
                          aria-label={`Retirer le forfait ${item.name}`}
                          onClick={() => setPackageIds(packageIds.filter((id) => id !== item.id))}
                        >
                          <X />
                        </Button>
                      </li>
                    ))}
                  </ol>
                )}
                <Controller
                  control={control}
                  name="requested_work"
                  render={({ field }) => (
                    <TaskLinesInput
                      id="requested_work"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      invalid={Boolean(errors.requested_work)}
                      describedBy={errors.requested_work ? 'requested_work-error' : 'requested_work-hint'}
                      numberFrom={chosenPackages.length}
                      allowEmpty={chosenPackages.length > 0}
                      extraAction={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setPackageDialogOpen(true)}
                        >
                          <Package /> Ajouter un forfait
                        </Button>
                      }
                    />
                  )}
                />
                {!errors.requested_work && (
                  <p id="requested_work-hint" className="hint">
                    Une ligne par tâche ou par forfait (Entrée passe à la suivante) : chacune arrive dans les
                    travaux effectués du technicien. Forfait : prix du catalogue montré au client à la
                    signature, temps du barème donné au technicien.
                  </p>
                )}
                {errors.requested_work && (
                  <p id="requested_work-error" className="err">
                    {errors.requested_work.message}
                  </p>
                )}
              </div>
              <Controller
                control={control}
                name="technician_id"
                render={({ field }) => (
                  <div className="field">
                    <Label htmlFor="technician_id">Assigner à</Label>
                    <Select
                      value={field.value || UNASSIGNED}
                      onValueChange={(value) => field.onChange(value === UNASSIGNED ? '' : value)}
                    >
                      <SelectTrigger id="technician_id" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={UNASSIGNED}>· Non assigné (à faire plus tard) ·</SelectItem>
                        {(technicians.data ?? []).map((technician) => (
                          <SelectItem key={technician.id} value={technician.id}>
                            {technician.display_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              />
            </div>
          </section>

          <section data-slot="card" className="card" aria-labelledby="new-ro-roadside">
            <div className="card-h">
              <h2 className="h2" id="new-ro-roadside">
                <MapPin className="i" /> Lieu d’intervention
              </h2>
            </div>
            <div className="card-b">
              <RoadsideFields value={roadside} onChange={setRoadside} departAt={departAt} />
            </div>
          </section>

          <section data-slot="card" className="card" aria-labelledby="new-ro-planning">
            <div className="card-h">
              <h2 className="h2" id="new-ro-planning">
                <CalendarDays className="i" /> Planning{' '}
                <span className="muted font-sans text-sm font-medium">(optionnel)</span>
              </h2>
            </div>
            <div className="card-b grid grid-cols-2 gap-4 sm:grid-cols-4">
              <FormField id="planned_date" label="Date de début" type="date" {...register('planned_date')} />
              <FormField
                id="planned_start"
                label="Heure de début"
                type="time"
                error={errors.planned_start?.message}
                {...register('planned_start')}
              />
              <FormField
                id="planned_end_date"
                label="Date de fin"
                type="date"
                disabled={!plannedStart}
                error={errors.planned_end_date?.message}
                {...register('planned_end_date')}
              />
              <FormField
                id="planned_end"
                label="Heure de fin"
                type="time"
                disabled={!plannedStart}
                error={errors.planned_end?.message}
                {...register('planned_end')}
              />
              <p className="hint col-span-full">Date de fin : seulement si l’OR finit un autre jour.</p>
            </div>
          </section>

          {knownVehicle && (
            <ContractServiceToggle
              key={knownVehicle.id}
              vehicleId={knownVehicle.id}
              value={contractId}
              onChange={(id) =>
                setContractService(id ? { vehicleId: knownVehicle.id, contractId: id } : null)
              }
            />
          )}
          <InspectionRequiredToggle
            id="new-ro-inspection-required"
            checked={inspectionRequired}
            onCheckedChange={setInspectionRequired}
          />
        </div>

        <div className="col gap-5">
          <section data-slot="card" className="card" aria-labelledby="new-ro-signature">
            <div className="card-h">
              <h2 className="h2" id="new-ro-signature">
                <PenLine className="i" /> Signature client
              </h2>
              {signatureMode === 'screen' && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={signature.clear}
                  disabled={signature.isEmpty}
                >
                  Effacer
                </Button>
              )}
            </div>
            <div className="card-b col gap-2.5">
              <div className="seg self-start" role="group" aria-label="Où le client signe-t-il ?">
                {SIGNATURE_MODES.map((mode) => (
                  <button
                    key={mode.value}
                    type="button"
                    className={cn(signatureMode === mode.value && 'on')}
                    aria-pressed={signatureMode === mode.value}
                    onClick={() => setSignatureMode(mode.value)}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <p className="hint">{SIGNATURE_MODES.find((mode) => mode.value === signatureMode)?.hint}</p>
              {signatureMode === 'screen' && signatureRoadside && (
                <RoadsideSummary roadside={signatureRoadside} className="rounded-[10px] border px-3.5 py-3" />
              )}
              {signatureMode === 'screen' && signaturePackages && (
                <PackagesSummary
                  summary={signaturePackages}
                  roadsidePrice={signatureRoadside?.price ?? null}
                  className="rounded-[10px] border px-3.5 py-3"
                />
              )}
              {signatureMode === 'screen' && (
                <SignaturePad pad={signature} label="Zone de signature du client" showClear={false} />
              )}
            </div>
          </section>
          <div className="alert s-blue">
            <Info className="i" />
            <div>
              L’atelier voit l’OR immédiatement : il apparaît sur le téléphone du technicien assigné et sur
              l’écran télé.
            </div>
          </div>
        </div>
      </form>

      {packageDialogOpen && (
        <PackageDialog
          vehicleType={vehicleType}
          // Prix connu (montré au client) ; pas les forfaits pneus « devis seulement » ; chacun une fois
          filter={(item) => item.price !== null && !item.quote_only && !packageIds.includes(item.id)}
          onClose={() => setPackageDialogOpen(false)}
          onAdd={(item) => {
            setPackageIds([...packageIds, item.id]);
            setPackageDialogOpen(false);
          }}
        />
      )}

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title="Créer un autre OR pour ce véhicule ?"
        description={`Un OR non facturé existe déjà (${openOrders.map((o) => o.number).join(', ')}).`}
        confirmLabel="Créer quand même"
        pending={busy}
        onConfirm={() => {
          if (pending) void run(() => submit(pending));
          setPending(null);
        }}
      />
    </>
  );
}
