import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderRoutes } from '@/test/render';
import type * as ParkingApi from '@/features/parking-contracts/api';
import { endParkingContractOnline } from '@/features/parking-contracts/api';
import { addDays } from '@/features/parking-contracts/domain';
import { todayIso } from '@/features/repair-orders/schemas';
import type { PublicParkingSignature } from './api';
import { ParkingDocument } from './ParkingDocument';

vi.mock('@/features/parking-contracts/api', async (original) => ({
  ...(await original<typeof ParkingApi>()),
  endParkingContractOnline: vi.fn(),
}));

const company = {
  legal_name: 'RTS',
  address_line: '19 rue du Test',
  postal_code: '95190',
  city: 'Goussainville',
  email: null,
  phone: null,
  siret: null,
};
const base: PublicParkingSignature = {
  type: 'parking_signature',
  company,
  status: 'pending',
  expires_at: `${addDays(todayIso(), 7)}T10:00:00Z`,
  number: 'PK00001',
  revision: 1,
  effective_on: todayIso(),
  created_at: `${todayIso()}T10:00:00Z`,
  issued_by: null,
  lessor: { ...company, legal_form: 'SASU', share_capital: null, rcs: null, vat_number: null },
  tenant: {
    name: 'Julie Martin',
    kind: 'individual',
    contact_name: null,
    address: null,
    siret: null,
    country: 'FR',
    foreign_id: null,
    vat_number: null,
    email: 'julie@exemple.fr',
    phone: null,
  },
  site_address: '19 rue du Test',
  vehicles: null,
  lines: [
    { label: '', quantity: 1, unit_price: 100 },
    { label: 'Fond', quantity: 1, unit_price: 250 },
  ],
  vat_rate: 20,
  start_date: todayIso(),
  duration_months: null,
  fixed_end: null,
  deposit: 0,
  terms: [{ title: 'Objet', paragraphs: ['Location de places.'] }],
  signed_at: null,
  signer_name: null,
  live: {
    signed_fingerprint: null,
    end_on: null,
    stopped: false,
    withdrawn_at: null,
    ended: false,
    withdraw_until: null,
    can_terminate: false,
  },
};
const show = (contract: PublicParkingSignature) =>
  renderRoutes([{ path: '/', element: <ParkingDocument contract={contract} token="jeton" /> }]);

beforeEach(() => vi.clearAllMocks());

describe('contrat de parking lu par le client', () => {
  it('particulier : montant TTC, début demandé avant 14 jours, toutes les cases à cocher', async () => {
    show(base);
    expect(screen.getByText(/420,00\s€ TTC par mois/)).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByText(/avant la fin du délai de rétractation/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Votre nom'), 'Julie Martin');
    await userEvent.click(screen.getAllByRole('checkbox')[0]!);
    await userEvent.click(
      screen.getByRole('button', { name: 'Signer le contrat avec obligation de paiement' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Merci de cocher toutes les cases');
  });

  it('professionnel : habilitation à engager la société, ni rétractation ni résiliation en ligne', () => {
    show({ ...base, tenant: { ...base.tenant, kind: 'pro', name: 'Transports Dupont' } });
    expect(screen.getByText('Je déclare être habilité à engager Transports Dupont.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Signer le contrat' })).toBeInTheDocument();
    expect(screen.queryByText('Renoncer au contrat ici')).not.toBeInTheDocument();
  });

  it('particulier signé : se rétracte en ligne et reçoit un accusé de réception', async () => {
    vi.mocked(endParkingContractOnline).mockResolvedValue({
      kind: 'withdraw',
      number: 'PK00001',
      end_on: '2027-01-12',
      received_at: '2027-01-12T10:00:00Z',
    });
    show({
      ...base,
      status: 'signed',
      signed_at: `${todayIso()}T10:00:00Z`,
      signer_name: 'Julie Martin',
      live: { ...base.live, withdraw_until: addDays(todayIso(), 14), can_terminate: true },
    });
    expect(screen.getByRole('button', { name: 'Résilier le contrat' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Renoncer au contrat ici' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer la rétractation' }));
    expect(endParkingContractOnline).toHaveBeenCalledWith(
      'jeton',
      'withdraw',
      'Julie Martin',
      'julie@exemple.fr',
    );
    expect(await screen.findByText('Accusé de réception')).toBeInTheDocument();
    expect(screen.getByText(/se termine le 12\/01\/2027/)).toBeInTheDocument();
  });
});
