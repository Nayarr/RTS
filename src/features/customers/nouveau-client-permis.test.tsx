// Nouveau particulier : permis refusé après la création de la fiche, le nouvel essai complète la même fiche
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { saveLicense } from '@/features/rentals/license-api';
import { fakeSession, renderRoutes } from '@/test/render';
import { createClient, updateClient } from './api';
import type * as Api from './api';
import { NewClientPage } from './NewClientPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  createClient: vi.fn().mockResolvedValue('c1'),
  updateClient: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/features/rentals/license-api', () => ({ saveLicense: vi.fn() }));
vi.mock('@/features/rentals/LicenseEditor', () => ({
  LicenseEditor: ({ form }: { form: { register: (name: string) => object } }) => (
    <input aria-label="N° de permis" {...form.register('license_number')} />
  ),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

it('permis refusé puis nouvel essai : une seule fiche client', async () => {
  vi.mocked(saveLicense).mockRejectedValueOnce(new Error('Réseau indisponible'));
  renderRoutes(
    [
      { path: '/clients/nouveau', element: <NewClientPage /> },
      { path: '/clients/:id', element: <p>Fiche client</p> },
    ],
    { initialPath: '/clients/nouveau', auth: { session: fakeSession() } },
  );
  await userEvent.type(await screen.findByLabelText('Nom *'), 'Morel');
  await userEvent.type(screen.getByLabelText('Prénom *'), 'Julie');
  await userEvent.type(screen.getByLabelText('N° de permis'), '12AB34567');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(saveLicense).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

  expect(await screen.findByText('Fiche client')).toBeInTheDocument();
  expect(createClient).toHaveBeenCalledOnce();
  expect(updateClient).toHaveBeenCalledExactlyOnceWith('c1', expect.objectContaining({ last_name: 'Morel' }));
  expect(saveLicense).toHaveBeenCalledTimes(2);
});
