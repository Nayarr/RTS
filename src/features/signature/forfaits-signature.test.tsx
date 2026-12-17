// Forfaits de l'OR montrés au client qui signe : borne (liste et fenêtre) et lien e-mail
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPublicDocument, type PublicSignature } from '@/features/public/api';
import type * as PublicApi from '@/features/public/api';
import { PublicDocumentPage } from '@/features/public/PublicDocumentPage';
import { fetchSettings } from '@/features/settings/api';
import { renderRoutes } from '@/test/render';
import { fetchKioskPendingSignatures, type KioskSignatureRequest } from './api';
import { SignatureKioskPage } from './SignatureKioskPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestSignature: vi.fn(),
  cancelSignatureRequest: vi.fn(),
  fetchSignatureRequest: vi.fn(),
  fetchKioskPendingSignatures: vi.fn(),
  kioskSign: vi.fn(),
  signOnline: vi.fn(),
}));
vi.mock('@/features/public/api', async (importOriginal) => ({
  ...(await importOriginal<typeof PublicApi>()),
  fetchPublicDocument: vi.fn(),
}));
vi.mock('@/features/files/api', () => ({ uploadFile: vi.fn() }));
vi.mock('@/features/settings/api', () => ({ fetchSettings: vi.fn() }));
vi.mock('@/features/documents/client-contact', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchClientContact: vi.fn().mockResolvedValue({ email: 'compta@dupont.fr', phone: '0612345678' }),
  updateClientContact: vi.fn(),
}));
// Borne de signature : plein écran et présence simulés, nom de l'atelier
vi.mock('@/features/kiosk/use-kiosk-mode', () => ({ useKioskMode: vi.fn() }));
vi.mock('@/features/kiosk/api', () => ({
  fetchCompanyName: vi.fn().mockResolvedValue('RAPID TRUCK SERVICE'),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Zone de signature simulée : le dessin au doigt n'existe pas dans jsdom.
vi.mock('@/components/use-signature-pad', () => ({
  useSignaturePad: () => ({
    canvasRef: { current: null },
    isEmpty: false,
    setIsEmpty: vi.fn(),
    clear: vi.fn(),
    toBlob: vi.fn().mockResolvedValue(new Blob(['png'], { type: 'image/png' })),
    toDataUrl: () => 'data:image/png;base64,SIGNATURE',
  }),
}));

const company = {
  legal_name: 'RAPID TRUCK SERVICE',
  address_line: '19 rue Gaston Monmousseau',
  postal_code: '95190',
  city: 'Goussainville',
  email: 'atelier@rapidtruckservice.fr',
  phone: null,
  siret: null,
};

const allPackages = {
  items: [
    { name: 'Remplacement barre de direction', price: 180 },
    { name: 'Remplacement kit accessoires', price: 270 },
  ],
  tasks: [],
  vat_rate: 20,
};
const mixed = {
  items: [{ name: 'Remplacement barre de direction', price: 180 }],
  tasks: ['Bruit au freinage à l’arrière'],
  vat_rate: 20,
};

const pending: KioskSignatureRequest = {
  id: 'sr1',
  channel: 'kiosk',
  status: 'pending',
  token: null,
  expires_at: '2026-10-02T08:01:00Z',
  seconds_left: 45,
  signer_name: null,
  signed_at: null,
  created_at: '2026-10-02T08:00:00Z',
  kind: 'repair_order',
  number: 'OR00512',
  vehicle_plate: 'GH-512-RT',
  client_name: 'Transports Morel',
  requested_work: 'Remplacement barre de direction\nRemplacement kit accessoires',
  packages: allPackages,
};

beforeEach(() => {
  vi.mocked(fetchSettings).mockResolvedValue({ company } as unknown as Awaited<
    ReturnType<typeof fetchSettings>
  >);
});

describe('forfaits : borne de signature', () => {
  const renderKiosk = () => renderRoutes([{ path: '/', element: <SignatureKioskPage /> }]);
  const openSignature = async () => {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Signer : Ordre de réparation OR00512' }),
    );
    return screen.findByRole('dialog', { name: 'Signature de l’ordre de réparation OR00512' });
  };

  it('liste : prix de chaque forfait et total TTC', async () => {
    vi.mocked(fetchKioskPendingSignatures).mockResolvedValue([pending]);
    renderKiosk();
    const card = await screen.findByRole('listitem', { name: 'Ordre de réparation OR00512' });
    expect(card).toHaveTextContent(/Remplacement barre de direction · forfait 180,00\s€ HT/);
    expect(card).toHaveTextContent(/Remplacement kit accessoires · forfait 270,00\s€ HT/);
    expect(card).toHaveTextContent(/Total TTC\s*540,00\s€/);
  });

  it('liste : OR mixte, tâche au temps passé et pas de total', async () => {
    vi.mocked(fetchKioskPendingSignatures).mockResolvedValue([{ ...pending, packages: mixed }]);
    renderKiosk();
    const card = await screen.findByRole('listitem', { name: 'Ordre de réparation OR00512' });
    expect(card).toHaveTextContent('Bruit au freinage à l’arrière · au temps passé');
    expect(card).not.toHaveTextContent('Total TTC');
  });

  it('fenêtre : forfaits, total HT, TVA et TTC', async () => {
    vi.mocked(fetchKioskPendingSignatures).mockResolvedValue([pending]);
    renderKiosk();
    const summary = within(await openSignature()).getByRole('group', { name: 'Forfaits' });
    expect(summary).toHaveTextContent(/Remplacement barre de direction\s*180,00\s€ HT/);
    expect(summary).toHaveTextContent(/Total HT\s*450,00\s€/);
    expect(summary).toHaveTextContent(/TVA 20 %\s*90,00\s€/);
    expect(summary).toHaveTextContent(/Total TTC\s*540,00\s€/);
  });

  it('fenêtre : dépannage, déplacement compris dans le total', async () => {
    vi.mocked(fetchKioskPendingSignatures).mockResolvedValue([
      {
        ...pending,
        roadside: { address: 'Aire de Roissy', label: 'Forfait déplacement zone 3', price: 130 },
      },
    ]);
    renderKiosk();
    const summary = within(await openSignature()).getByRole('group', { name: 'Forfaits' });
    expect(summary).toHaveTextContent(/Total HT, déplacement compris\s*580,00\s€/);
    expect(summary).toHaveTextContent(/Total TTC\s*696,00\s€/);
  });

  it('fenêtre : OR mixte, mention du temps passé et du devis', async () => {
    vi.mocked(fetchKioskPendingSignatures).mockResolvedValue([{ ...pending, packages: mixed }]);
    renderKiosk();
    const summary = within(await openSignature()).getByRole('group', { name: 'Forfaits' });
    expect(summary).toHaveTextContent('Bruit au freinage à l’arrièreau temps passé');
    expect(summary).toHaveTextContent('Tout travail en plus vous sera proposé par devis');
    expect(summary).not.toHaveTextContent('Total TTC');
  });

  it('OR sans forfait : affichage inchangé', async () => {
    vi.mocked(fetchKioskPendingSignatures).mockResolvedValue([
      { ...pending, packages: null, requested_work: 'Freins avant\nVidange' },
    ]);
    renderKiosk();
    const dialog = await openSignature();
    expect(within(dialog).queryByRole('group', { name: 'Forfaits' })).toBeNull();
    expect(within(dialog).getByText('Vidange')).toBeInTheDocument();
  });
});

describe('forfaits : lien e-mail', () => {
  const TOKEN = 'c'.repeat(64);
  const document = (overrides: Partial<PublicSignature> = {}): PublicSignature => ({
    type: 'signature',
    company,
    number: 'OR00512',
    status: 'pending',
    expires_at: '2026-10-09T08:00:00Z',
    signed_at: null,
    signer_name: null,
    client_name: 'Transports Morel',
    vehicle_plate: 'GH-512-RT',
    requested_work: 'Remplacement barre de direction\nRemplacement kit accessoires',
    packages: allPackages,
    planned_date: null,
    mileage: null,
    ...overrides,
  });
  const setup = () =>
    renderRoutes([{ path: '/d/:token', element: <PublicDocumentPage /> }], { initialPath: `/d/${TOKEN}` });

  it('tout au forfait : « Forfaits », prix et total TTC', async () => {
    vi.mocked(fetchPublicDocument).mockResolvedValue(document());
    setup();
    const summary = await screen.findByRole('group', { name: 'Forfaits' });
    expect(screen.getByText('Forfaits')).toBeInTheDocument();
    expect(summary).toHaveTextContent(/Remplacement kit accessoires\s*270,00\s€ HT/);
    expect(summary).toHaveTextContent(/Total TTC\s*540,00\s€/);
  });

  it('OR mixte : « Travaux demandés », tâche au temps passé', async () => {
    vi.mocked(fetchPublicDocument).mockResolvedValue(document({ packages: mixed }));
    setup();
    const summary = await screen.findByRole('group', { name: 'Forfaits' });
    expect(screen.getByText('Travaux demandés')).toBeInTheDocument();
    expect(summary).toHaveTextContent('au temps passé');
    expect(summary).not.toHaveTextContent('Total TTC');
  });
});
