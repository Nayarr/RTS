// Création d'un OR avec des forfaits : lignes « forfait », prix au client qui signe sur l'écran
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import type { ServicePackage } from '@/features/documents/lines';
import { useServicePackages } from '@/features/documents/hooks';
import { fakeSession, renderRoutes } from '@/test/render';
import { createRepairOrder, fetchActiveTechnicians, fetchRepairOrder, findVehicleByPlate } from './api';
import type * as RoApi from './api';
import { NewRepairOrderPage } from './NewRepairOrderPage';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof RoApi>()),
  fetchRepairOrders: vi.fn(),
  fetchRepairOrder: vi.fn(),
  fetchRepairOrderEvents: vi.fn(),
  fetchActiveTechnicians: vi.fn(),
  findVehicleByPlate: vi.fn(),
  searchVehiclesByPlate: vi.fn().mockResolvedValue([]),
  findClientByName: vi.fn().mockImplementation((name: string) => Promise.resolve({ id: 'c1', name })),
  searchClients: vi.fn().mockResolvedValue([]),
  createRepairOrder: vi.fn(),
  updateRepairOrder: vi.fn(),
  deleteRepairOrder: vi.fn(),
}));
vi.mock('@/features/customers/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClient: vi.fn(),
}));
vi.mock('./supplies-api', () => ({
  fetchSupplies: vi
    .fn()
    .mockResolvedValue({ subcontracts: [], consumables: [], freeConsumables: [], partSuppliers: {} }),
}));
vi.mock('@/features/files/hooks', () => ({
  useFileUrl: () => ({ url: undefined, isPending: false, isError: false }),
  useFileUrls: () => ({ data: {}, isPending: false }),
}));
vi.mock('@/features/invoices/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRepairOrderInvoices: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/features/quotes/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRepairOrderQuotes: vi.fn().mockResolvedValue([]),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/features/documents/hooks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServicePackages: vi.fn(),
}));

const servicePackage = (overrides: Partial<ServicePackage>): ServicePackage => ({
  id: 'p1',
  name: 'Remplacement barre de direction',
  category: 'pl',
  standard_hours: 2,
  price: 180,
  details: null,
  keywords: [],
  trigger_fields: [],
  is_active: true,
  quote_only: false,
  legacy_id: null,
  created_at: '2026-09-27T00:00:00Z',
  updated_at: '2026-09-27T00:00:00Z',
  ...overrides,
});

const catalog = [
  servicePackage({}),
  servicePackage({ id: 'p2', name: 'Remplacement kit accessoires', standard_hours: 3, price: 270 }),
  servicePackage({ id: 'p3', name: 'Forfait pneus (devis)', quote_only: true, price: 35 }),
  servicePackage({ id: 'p4', name: 'Forfait sans prix', price: null }),
  servicePackage({ id: 'p5', name: 'Vidange utilitaire', category: 'vul', price: 120 }),
];

const render = () =>
  renderRoutes(
    [
      { path: '/or/nouveau', element: <NewRepairOrderPage /> },
      { path: '/or/:id', element: <p>Fiche OR</p> },
    ],
    {
      initialPath: '/or/nouveau',
      auth: { session: fakeSession() },
    },
  );

/** « Ajouter un forfait », puis le forfait choisi dans la fenêtre. */
const addPackage = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter un forfait' }));
  const dialog = await screen.findByRole('dialog', { name: 'Insérer un forfait' });
  await userEvent.click(within(dialog).getByRole('button', { name: new RegExp(name) }));
};

beforeEach(() => {
  vi.mocked(fetchProfile).mockResolvedValue({
    id: '00000000-0000-0000-0000-0000000000e1',
    email: 'reception@test.fr',
    full_name: 'Réception',
    role: 'reception',
    roles: ['reception'],
    home_role: null,
    is_active: true,
    created_at: '2026-09-27T00:00:00Z',
    updated_at: '2026-09-27T00:00:00Z',
  });
  vi.mocked(useServicePackages).mockReturnValue({ data: catalog, isSuccess: true } as never);
  vi.mocked(fetchActiveTechnicians).mockResolvedValue([]);
  vi.mocked(findVehicleByPlate).mockResolvedValue(null);
  vi.mocked(createRepairOrder)
    .mockReset()
    .mockResolvedValue({ id: 'ro9', number: 'OR00009' } as never);
  vi.mocked(fetchRepairOrder).mockResolvedValue(null);
});

describe('nouvel OR : forfaits', () => {
  it('fenêtre : forfaits du véhicule avec un prix, sans ceux « devis seulement »', async () => {
    render();
    await screen.findByLabelText('Immatriculation');
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter un forfait' }));
    const dialog = await screen.findByRole('dialog', { name: 'Insérer un forfait' });
    expect(within(dialog).getByText('Remplacement barre de direction')).toBeInTheDocument();
    expect(within(dialog).queryByText('Forfait pneus (devis)')).toBeNull();
    expect(within(dialog).queryByText('Forfait sans prix')).toBeNull();
    expect(within(dialog).queryByText('Vidange utilitaire')).toBeNull();
  });

  it('tout au forfait : pas de tâche exigée, total à signer, forfaits envoyés', async () => {
    render();
    await userEvent.type(await screen.findByLabelText('Immatriculation'), 'GH482TK');
    await userEvent.type(screen.getByLabelText('Client'), 'Transports Morel');
    await addPackage('Remplacement barre de direction');
    await addPackage('Remplacement kit accessoires');

    const packages = screen.getByRole('list', { name: 'Forfaits' });
    expect(packages).toHaveTextContent(/1\.ForfaitRemplacement barre de direction180,00\s€ HT/);
    // La ligne de tâche vide a disparu : tout est au forfait
    expect(screen.queryByRole('list', { name: 'Tâches à faire' })).toBeNull();
    const summary = screen.getByRole('group', { name: 'Forfaits' });
    expect(summary).toHaveTextContent(/Total HT\s*450,00\s€/);
    expect(summary).toHaveTextContent(/Total TTC\s*540,00\s€/);

    // Un forfait déjà choisi n'est plus proposé
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter un forfait' }));
    const dialog = await screen.findByRole('dialog', { name: 'Insérer un forfait' });
    expect(within(dialog).queryByText('Remplacement kit accessoires')).toBeNull();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Créer l’OR' }));
    await waitFor(() => expect(createRepairOrder).toHaveBeenCalledOnce());
    expect(vi.mocked(createRepairOrder).mock.calls[0]?.[0]).toMatchObject({
      requested_work: '',
      package_ids: ['p1', 'p2'],
    });
  });

  it('OR mixte : tâche au temps passé, pas de total', async () => {
    render();
    await userEvent.type(await screen.findByLabelText('Immatriculation'), 'GH482TK');
    await userEvent.type(screen.getByLabelText('Tâche à faire'), 'Bruit au freinage');
    await addPackage('Remplacement barre de direction');

    // Numérotation à la suite des forfaits
    expect(screen.getByRole('list', { name: 'Tâches à faire' })).toHaveTextContent('2.');
    const summary = screen.getByRole('group', { name: 'Forfaits' });
    expect(summary).toHaveTextContent('Bruit au freinageau temps passé');
    expect(summary).not.toHaveTextContent('Total TTC');

    await userEvent.click(screen.getByRole('button', { name: 'Créer l’OR' }));
    await waitFor(() => expect(createRepairOrder).toHaveBeenCalledOnce());
    expect(vi.mocked(createRepairOrder).mock.calls[0]?.[0]).toMatchObject({
      requested_work: 'Bruit au freinage',
      package_ids: ['p1'],
    });
  });

  it('tout au forfait : « Ajouter une tâche » ouvre une ligne après les forfaits', async () => {
    render();
    await screen.findByLabelText('Immatriculation');
    await addPackage('Remplacement barre de direction');
    expect(screen.queryByRole('list', { name: 'Tâches à faire' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une tâche' }));
    const tasks = screen.getByRole('list', { name: 'Tâches à faire' });
    expect(tasks).toHaveTextContent('2.');
    await userEvent.keyboard('Contrôle avant départ');
    expect(within(tasks).getByRole('textbox')).toHaveValue('Contrôle avant départ');
    expect(screen.getByRole('group', { name: 'Forfaits' })).toHaveTextContent(
      'Contrôle avant départau temps passé',
    );
  });

  it('forfait retiré : la tâche redevient obligatoire', async () => {
    render();
    await userEvent.type(await screen.findByLabelText('Immatriculation'), 'GH482TK');
    await addPackage('Remplacement barre de direction');
    await userEvent.click(
      screen.getByRole('button', { name: 'Retirer le forfait Remplacement barre de direction' }),
    );
    expect(screen.queryByRole('group', { name: 'Forfaits' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Créer l’OR' }));
    expect(await screen.findByText('Indique la tâche à faire')).toBeInTheDocument();
    expect(createRepairOrder).not.toHaveBeenCalled();
  });

  it('passage en VUL : les forfaits poids lourds sont retirés', async () => {
    render();
    await screen.findByLabelText('Immatriculation');
    await addPackage('Remplacement barre de direction');
    await userEvent.click(screen.getByRole('button', { name: 'VUL' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Forfaits' })).toBeNull());
  });
});
