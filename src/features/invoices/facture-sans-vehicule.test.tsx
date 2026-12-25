import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import { createClient } from '@/features/customers/api';
import { findClientByName, searchClients } from '@/features/repair-orders/api';
import type * as RoApi from '@/features/repair-orders/api';
import { fakeSession, renderRoutes } from '@/test/render';
import { createFreeInvoice, fetchInvoices } from './api';
import type * as InvoicesApi from './api';
import { InvoicesPage } from './InvoicesPage';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('@/features/repair-orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof RoApi>()),
  searchClients: vi.fn(),
  findClientByName: vi.fn(),
}));
vi.mock('@/features/customers/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClient: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof InvoicesApi>()),
  fetchInvoices: vi.fn(),
  createFreeInvoice: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const martin = { id: 'c1', name: 'Transports Martin' };

function renderList(role: 'direction' | 'reception' | 'accountant') {
  vi.mocked(fetchProfile).mockResolvedValue({
    id: 'u1',
    email: 'compte@test.fr',
    full_name: 'Compte',
    role,
    roles: [role],
    home_role: null,
    is_active: true,
    created_at: '2026-09-27T00:00:00Z',
    updated_at: '2026-09-27T00:00:00Z',
  });
  return renderRoutes(
    [
      { path: '/factures', element: <InvoicesPage /> },
      { path: '/factures/:id', element: <p>Brouillon ouvert</p> },
    ],
    { initialPath: '/factures', auth: { session: fakeSession() } },
  );
}

async function openDialog() {
  renderList('direction');
  await userEvent.click(await screen.findByRole('button', { name: 'Facture sans véhicule' }));
  return within(screen.getByRole('dialog', { name: 'Facture sans véhicule' }));
}

describe('facture sans véhicule', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchInvoices).mockResolvedValue([]);
    vi.mocked(searchClients).mockResolvedValue([martin]);
    vi.mocked(findClientByName).mockResolvedValue(martin);
    vi.mocked(createFreeInvoice).mockResolvedValue('i9');
    vi.mocked(createClient).mockResolvedValue('c9');
  });

  it.each(['reception', 'accountant'] as const)('pas proposée au rôle %s', async (role) => {
    renderList(role);
    expect(await screen.findByRole('button', { name: 'Facture groupée' })).toBeInTheDocument();
    await waitFor(() => expect(fetchProfile).toHaveBeenCalled());
    await screen.findByText('Aucune facture correspondante.');
    expect(screen.queryByRole('button', { name: 'Facture sans véhicule' })).toBeNull();
  });

  it('client choisi dans la liste : le brouillon s’ouvre', async () => {
    const dialog = await openDialog();
    await userEvent.type(dialog.getByLabelText('Client'), 'mart');
    await userEvent.click(await dialog.findByRole('option', { name: 'Transports Martin' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Créer le brouillon' }));
    expect(await screen.findByText('Brouillon ouvert')).toBeInTheDocument();
    expect(createFreeInvoice).toHaveBeenCalledExactlyOnceWith({ id: 'c1' }, expect.any(String));
  });

  it('client vide ou inconnu : rien n’est créé', async () => {
    vi.mocked(findClientByName).mockResolvedValue(null);
    const dialog = await openDialog();
    await userEvent.click(dialog.getByRole('button', { name: 'Créer le brouillon' }));
    expect(await dialog.findByText('Indique le client')).toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText('Client'), 'Inconnu');
    expect(dialog.queryByText('Indique le client')).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'Créer le brouillon' }));
    expect(await dialog.findByText(/Client inconnu/)).toBeInTheDocument();
    expect(createFreeInvoice).not.toHaveBeenCalled();
  });

  it('nouveau client : sa fiche se remplit dans la fenêtre, puis le brouillon s’ouvre', async () => {
    const dialog = await openDialog();
    await userEvent.type(dialog.getByLabelText('Client'), 'Garage Neuf');
    await userEvent.click(dialog.getByRole('button', { name: 'Nouveau client' }));
    expect(dialog.getByLabelText('Raison sociale *')).toHaveValue('Garage Neuf');
    await userEvent.click(dialog.getByRole('button', { name: 'Particulier' }));
    await userEvent.selectOptions(dialog.getByLabelText('Civilité *'), 'Mme');
    await userEvent.clear(dialog.getByLabelText('Nom *'));
    await userEvent.type(dialog.getByLabelText('Nom *'), 'Durand');
    await userEvent.type(dialog.getByLabelText(/^Prénom/), 'Léa');
    await userEvent.type(dialog.getByLabelText(/^Téléphone/), '0612345678');
    await userEvent.type(dialog.getByLabelText(/^E-mail/), 'lea@test.fr');
    await userEvent.type(dialog.getByLabelText(/^Adresse/), '1 rue du Test, 95190 Goussainville');
    await userEvent.click(dialog.getByRole('button', { name: 'Créer le client' }));
    expect(await screen.findByText('Brouillon ouvert')).toBeInTheDocument();
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(createFreeInvoice).toHaveBeenCalledExactlyOnceWith({ id: 'c9' }, expect.any(String));
  });
});
