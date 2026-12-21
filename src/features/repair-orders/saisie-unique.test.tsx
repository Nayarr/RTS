// Une saisie = un enregistrement : double clic, réseau coupé, nouvel essai après une erreur
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchVehicleContracts } from '@/features/contracts/api';
import type * as ContractsApi from '@/features/contracts/api';
import { fakeSession, renderRoutes } from '@/test/render';
import { createRepairOrder, findClientByName, findVehicleByPlate } from './api';
import type * as Api from './api';
import { NewRepairOrderPage } from './NewRepairOrderPage';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchProfile: vi
    .fn()
    .mockResolvedValue({ id: 'e1', role: 'reception', roles: ['reception'], is_active: true }),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  fetchActiveTechnicians: vi.fn().mockResolvedValue([]),
  findVehicleByPlate: vi.fn(),
  searchVehiclesByPlate: vi.fn().mockResolvedValue([]),
  findClientByName: vi.fn(),
  searchClients: vi.fn().mockResolvedValue([]),
  createRepairOrder: vi.fn(),
}));
vi.mock('./upcoming-work-api', () => ({
  fetchUpcomingInput: vi.fn().mockRejectedValue(new Error('sans objet')),
}));
vi.mock('@/features/contracts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof ContractsApi>()),
  fetchVehicleContracts: vi.fn(),
}));
vi.mock('@/features/documents/hooks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServicePackages: () => ({ data: [], isSuccess: true }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const submit = () => document.querySelector<HTMLButtonElement>('button[form=new-repair-order]')!;
const requestIds = () => vi.mocked(createRepairOrder).mock.calls.map(([input]) => input.request_id);

async function fill() {
  renderRoutes(
    [
      { path: '/or/nouveau', element: <NewRepairOrderPage /> },
      { path: '/or/:id', element: <p>Fiche OR</p> },
    ],
    { initialPath: '/or/nouveau', auth: { session: fakeSession() } },
  );
  await userEvent.type(await screen.findByLabelText('Immatriculation'), 'GH482TK');
  await userEvent.type(screen.getByLabelText('Client'), 'Transports Morel');
  await userEvent.type(screen.getByLabelText('Tâche à faire'), 'Bruit au freinage');
}

let checkDelay = 0;
beforeEach(() => {
  checkDelay = 0;
  vi.mocked(findVehicleByPlate).mockResolvedValue(null);
  vi.mocked(fetchVehicleContracts).mockResolvedValue([]);
  vi.mocked(findClientByName).mockImplementation(async (name) => {
    await new Promise((resolve) => setTimeout(resolve, checkDelay));
    return { id: 'c1', name };
  });
  vi.mocked(createRepairOrder)
    .mockReset()
    .mockResolvedValue({ id: 'ro1', number: 'OR00001', vehicle_id: 'v1' } as never);
});
afterEach(() => onlineManager.setOnline(true));

describe('OR : une saisie = un enregistrement', () => {
  it('double clic pendant la vérification du client : un seul OR', async () => {
    checkDelay = 800;
    await fill();
    let created: (order: never) => void = () => undefined;
    vi.mocked(createRepairOrder).mockReturnValue(new Promise((resolve) => (created = resolve)));
    await userEvent.dblClick(submit());
    await waitFor(() => expect(createRepairOrder).toHaveBeenCalled(), { timeout: 5000 });
    expect(submit()).toBeDisabled();
    act(() => created({ id: 'ro1', number: 'OR00001', vehicle_id: 'v1' } as never));
    expect(await screen.findByText('Fiche OR')).toBeInTheDocument();
    expect(createRepairOrder).toHaveBeenCalledOnce();
  });

  it('hors connexion : un seul OR au retour du réseau', async () => {
    await fill();
    act(() => onlineManager.setOnline(false));
    for (let press = 0; press < 3; press += 1) await userEvent.click(submit());
    await waitFor(() => expect(submit()).toBeDisabled());
    expect(createRepairOrder).not.toHaveBeenCalled();
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByText('Fiche OR')).toBeInTheDocument();
    expect(createRepairOrder).toHaveBeenCalledOnce();
  });

  it('nouvel essai après une erreur : même identifiant de saisie, nouveau si la saisie change', async () => {
    vi.mocked(createRepairOrder).mockRejectedValue(new Error('Failed to fetch'));
    await fill();
    for (const expected of [1, 2]) {
      await userEvent.click(submit());
      await waitFor(() => expect(createRepairOrder).toHaveBeenCalledTimes(expected));
      await waitFor(() => expect(submit()).toBeEnabled());
    }
    await userEvent.type(screen.getByLabelText('Tâche à faire'), ' avant');
    await userEvent.click(submit());
    await waitFor(() => expect(createRepairOrder).toHaveBeenCalledTimes(3));
    const [first, second, third] = requestIds();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('véhicule sous contrat : l’OR compte comme entretien du contrat si la case est cochée', async () => {
    vi.mocked(findVehicleByPlate).mockResolvedValue({
      id: 'v1',
      plate: 'GH-482-TK',
      vehicle_type: 'pl',
      client_name: 'Transports Morel',
      open_orders: [],
    });
    vi.mocked(fetchVehicleContracts).mockResolvedValue([
      { id: 'k1', service_description: 'Vidange', service_due: true },
    ]);
    await fill();
    const toggle = await screen.findByRole('switch', { name: 'Entretien prévu par le contrat' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/Vidange \(à faire\)/)).toBeInTheDocument();
    await userEvent.click(toggle);
    await userEvent.click(submit());
    await waitFor(() => expect(createRepairOrder).toHaveBeenCalledOnce());
    expect(vi.mocked(createRepairOrder).mock.calls[0]?.[0]).toMatchObject({ maintenance_contract_id: 'k1' });
  });
});
