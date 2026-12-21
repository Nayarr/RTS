import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { fetchVehicleContracts } from './api';
import { contractsKey } from './hooks';

/** Nouvel OR d'un véhicule sous contrat : à cocher si l'OR est l'entretien prévu par ce contrat. */
export function ContractServiceToggle({
  vehicleId,
  value,
  onChange,
}: {
  vehicleId: string;
  /** Contrat coché, ou null. */
  value: string | null;
  onChange: (contractId: string | null) => void;
}) {
  const contracts = useQuery({
    queryKey: [...contractsKey, 'vehicle', vehicleId],
    queryFn: () => fetchVehicleContracts(vehicleId),
  });
  return (contracts.data ?? []).map((contract) => (
    <div key={contract.id} className="row items-start gap-3 rounded-xl border px-3.5 py-3">
      <Switch
        id={`contract-service-${contract.id}`}
        className="mt-0.5"
        checked={value === contract.id}
        onCheckedChange={(checked) => onChange(checked ? contract.id : null)}
      />
      <span className="col gap-0.5">
        <Label htmlFor={`contract-service-${contract.id}`} className="row gap-1.5 text-sm font-bold">
          <CalendarClock className="i s" /> Entretien prévu par le contrat
        </Label>
        <span className="hint">
          {contract.service_description || 'Entretien'}
          {contract.service_due ? ' (à faire)' : ''} : cet OR comptera comme le dernier entretien du contrat.
        </span>
      </span>
    </div>
  ));
}
