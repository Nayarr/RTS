// Départ d'une location : les tarifs modifiés sont enregistrés avant de changer d'étape
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSettings, type Settings } from '@/features/settings/api';
import type * as SettingsApi from '@/features/settings/api';
import { renderRoutes } from '@/test/render';
import { fetchMissing, fetchRental, updateRental, type RentalDetail } from './rental-api';
import type * as RentalApi from './rental-api';
import { RentalDeparturePage } from './RentalDeparturePage';

vi.mock('./rental-api', async (importOriginal) => ({
  ...(await importOriginal<typeof RentalApi>()),
  fetchRental: vi.fn(),
  fetchMissing: vi.fn(),
  updateRental: vi.fn(),
}));
vi.mock('@/features/settings/api', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsApi>()),
  fetchSettings: vi.fn(),
}));
vi.mock('@/components/PdfPreviewDialog', () => ({ PdfPreviewDialog: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const detail = {
  rental: {
    id: 'r1',
    number: 'LC-2026-0001',
    kind: 'rental',
    status: 'reserved',
    departure_at: '2026-10-05T07:30:00Z',
    planned_return_at: '2026-10-07T07:30:00Z',
    rate_period: 'day',
    unit_price: 95,
    periods: 2,
    discount_percent: 0,
    km_included: 400,
    deposit: 0,
    billable: true,
    tacit_renewal: true,
  },
  vehicle: {
    id: 'v1',
    plate: 'GE-781-UV',
    brand: 'Renault',
    model: 'Master',
    category: 'van',
    daily_rate: 95,
  },
  client: { id: 'c1', name: 'Transports Dupont', kind: 'pro' },
  license: null,
  licenses: [],
  inspections: [],
  photos: [],
  damages: [],
} as unknown as RentalDetail;

const open = async () => {
  const view = renderRoutes([{ path: '/location/contrats/:id/depart', element: <RentalDeparturePage /> }], {
    initialPath: '/location/contrats/r1/depart?etape=2',
  });
  await screen.findByLabelText('Prix HT (€)');
  return view;
};

beforeEach(() => {
  vi.mocked(fetchRental).mockResolvedValue(detail);
  vi.mocked(fetchMissing).mockResolvedValue([]);
  vi.mocked(updateRental).mockReset().mockResolvedValue(undefined);
  vi.mocked(fetchSettings).mockResolvedValue({ company: { default_vat_rate: 10 } } as unknown as Settings);
});

describe('location : tarifs du départ', () => {
  it('« Continuer » enregistre les tarifs modifiés', async () => {
    const { router } = await open();
    await userEvent.clear(screen.getByLabelText('Prix HT (€)'));
    await userEvent.type(screen.getByLabelText('Prix HT (€)'), '120');
    await userEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    await waitFor(() => expect(router.state.location.search).toBe('?etape=3'));
    expect(updateRental).toHaveBeenCalledExactlyOnceWith('r1', expect.objectContaining({ unit_price: 120 }));
  });

  it('rien de modifié : aucun enregistrement', async () => {
    const { router } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    await waitFor(() => expect(router.state.location.search).toBe('?etape=3'));
    expect(updateRental).not.toHaveBeenCalled();
  });

  it('échec de l’enregistrement ou montant illisible : l’étape reste ouverte avec la saisie', async () => {
    const { router } = await open();
    vi.mocked(updateRental).mockRejectedValueOnce(new Error('Réseau indisponible'));
    await userEvent.type(screen.getByLabelText('Caution (€)'), '500');
    await userEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    await waitFor(() => expect(updateRental).toHaveBeenCalledOnce());
    await userEvent.type(screen.getByLabelText('Caution (€)'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(router.state.location.search).toBe('?etape=2');
    expect(updateRental).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Caution (€)')).toHaveValue('0500x');
  });

  it('TVA des réglages de l’entreprise', async () => {
    await open();
    expect(await screen.findByText('TVA 10 %')).toBeInTheDocument();
  });
});
