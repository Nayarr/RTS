import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import type { RepairOrderOverview } from '@/features/repair-orders/api';
import { fetchSettings, type Settings } from '@/features/settings/api';
import type * as SettingsApi from '@/features/settings/api';
import { fakeSession, renderRoutes } from '@/test/render';
import {
  addCreditNote,
  fetchSoldTires,
  addInvoiceLine,
  addMissingQuoteLines,
  fetchMissingQuoteLines,
  fetchPendingParts,
  addPayment,
  buildInvoiceDraft,
  cancelPayment,
  fetchInvoice,
  fetchInvoices,
  fetchRepairOrderInvoices,
  issueInvoice,
  recordInvoiceReminder,
  reorderInvoiceLines,
  setInvoiceAutoReminders,
  setInvoiceDueDate,
  shareInvoice,
  updateInvoiceLine,
  type InvoiceDetail,
  type InvoiceLine,
  type InvoiceOverview,
  type MissingQuoteLine,
} from './api';
import type * as InvoicesApi from './api';
import {
  creditSuggestion,
  invoiceShareMessage,
  invoicesCsvRows,
  isOverdue,
  isPartiallyPaid,
  recordedLabel,
  issueBlockers,
  issueWarnings,
  overpaidAmount,
} from './domain';
import { InvoicePage } from './InvoicePage';
import { InvoicesPage } from './InvoicesPage';
import { RepairOrderInvoiceCard } from './RepairOrderInvoiceCard';

import type * as DocumentHooks from '@/features/documents/hooks';
vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('@/features/settings/api', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsApi>()),
  fetchSettings: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof InvoicesApi>()),
  fetchInvoices: vi.fn(),
  fetchInvoice: vi.fn(),
  fetchRepairOrderInvoices: vi.fn(),
  buildInvoiceDraft: vi.fn(),
  addInvoiceLine: vi.fn(),
  fetchMissingQuoteLines: vi.fn(() => Promise.resolve([])),
  fetchPendingParts: vi.fn(() => Promise.resolve([])),
  addMissingQuoteLines: vi.fn(),
  updateInvoiceLine: vi.fn(),
  issueInvoice: vi.fn(),
  addPayment: vi.fn(),
  cancelPayment: vi.fn(),
  addCreditNote: vi.fn(),
  fetchSoldTires: vi.fn(() => Promise.resolve(0)),
  shareInvoice: vi.fn(),
  recordInvoiceReminder: vi.fn(),
  reorderInvoiceLines: vi.fn(),
  setInvoiceDueDate: vi.fn(),
  setInvoiceAutoReminders: vi.fn(),
}));
vi.mock('@/features/documents/client-contact', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchClientContact: vi.fn().mockResolvedValue({ email: 'compta@martin.fr', phone: null }),
  updateClientContact: vi.fn(),
}));
vi.mock('@/features/documents/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof DocumentHooks>()),
  useLaborRates: () => ({
    data: [{ category: 'pl', label: 'PL', labor_line_label: 'MO PL', hourly_rate: 90, updated_at: '' }],
  }),
}));
vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchMiscLines: vi.fn().mockResolvedValue([]),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const invoice = (overrides: Partial<InvoiceOverview> = {}): InvoiceOverview =>
  ({
    id: 'i1',
    number: null,
    status: 'draft',
    client_id: 'c1',
    client_name: 'Transports Martin',
    client_address: null,
    client_siret: null,
    vehicle_label: 'GH-512-RT',
    mileage: 184320,
    service_date: null,
    issued_at: null,
    due_date: null,
    created_at: '2026-09-27T10:00:00Z',
    total_ht: 600,
    total_vat: 120,
    total_ttc: 720,
    paid_ttc: null,
    credited_ttc: null,
    balance_due: null,
    payment_status: null,
    repair_order_ids: ['ro1'],
    repair_order_numbers: ['OR00001'],
    ...overrides,
  }) as InvoiceOverview;

const issued = (overrides: Partial<InvoiceOverview> = {}) =>
  invoice({
    status: 'issued',
    number: 'F11887',
    issued_at: '2026-09-27T10:00:00Z',
    due_date: '2026-10-27',
    paid_ttc: 0,
    credited_ttc: 0,
    balance_due: 720,
    payment_status: 'pending',
    ...overrides,
  });

const line = (overrides: Partial<InvoiceLine> = {}): InvoiceLine =>
  ({
    id: 'l1',
    invoice_id: 'i1',
    position: 100,
    line_type: 'labor',
    description: 'Remplacement disques',
    unit_price: 90,
    quantity: 3,
    discount_percent: 0,
    vat_rate: 20,
    billed_hours: 3,
    ...overrides,
  }) as InvoiceLine;

function mockCommon(role: 'direction' | 'reception' = 'direction') {
  vi.mocked(fetchProfile).mockResolvedValue({
    id: 'u1',
    email: 'direction@test.fr',
    full_name: 'Direction',
    role,
    roles: [role],
    home_role: null,
    is_active: true,
    created_at: '2026-09-27T00:00:00Z',
    updated_at: '2026-09-27T00:00:00Z',
  });
  vi.mocked(fetchSettings).mockResolvedValue({
    company: {
      default_vat_rate: 20,
      legal_name: 'RAPID TRUCK SERVICE',
      address_line: '19 rue Gaston Monmousseau',
      postal_code: '95190',
      city: 'Goussainville',
      email: 'atelier@rapidtruckservice.fr',
    },
  } as Settings);
}

function setupInvoice(detail: Partial<InvoiceDetail> = {}, role: 'direction' | 'reception' = 'direction') {
  mockCommon(role);
  vi.mocked(fetchInvoice).mockResolvedValue({
    invoice: invoice(),
    lines: [
      line(),
      line({
        id: 'l2',
        position: 3000,
        line_type: 'part',
        description: 'Disques',
        unit_price: 165,
        quantity: 2,
      }),
    ],
    payments: [],
    receiptParts: {},
    paymentEvents: [],
    creditNotes: [],
    dueDateChanges: [],
    accountType: 'comptant',
    client: { name: 'Transports Martin', billing_address: null, siret: null, email: null },
    vehicleType: 'pl',
    laborRate: 90,
    clientDiscount: 5,
    autoReminders: { invoiceOff: false, clientOff: false },
    ...detail,
  });
  return renderRoutes(
    [
      { path: '/factures/:id', element: <InvoicePage /> },
      { path: '/factures', element: <h1>Liste</h1> },
    ],
    { initialPath: '/factures/i1', auth: { session: fakeSession() } },
  );
}

describe('règles de facturation', () => {
  it('points à vérifier avant l’émission (comme l’ancienne appli)', () => {
    const client = { name: 'X', billing_address: null, siret: '', email: null };
    expect(issueWarnings([line(), line({ id: 'l2', unit_price: null })], client)).toEqual([
      '1 ligne sans prix',
      'SIRET du client manquant',
    ]);
    // Adresse de facturation : mention obligatoire, elle bloque l'émission
    expect(issueBlockers(client)).toHaveLength(1);
    expect(issueBlockers({ ...client, billing_address: '1 rue A' })).toEqual([]);
    expect(
      issueWarnings(
        [
          line(),
          line({ id: 't', line_type: 'text', unit_price: null }),
          line({ id: 'p', line_type: 'package', unit_price: null }),
        ],
        { name: 'X', billing_address: '1 rue A', siret: '12345678900015', email: null },
      ),
    ).toEqual([]);
  });

  it('relance proposée pour une facture échue non soldée', () => {
    expect(isOverdue({ due_date: '2026-09-20', balance_due: 100 }, '2026-09-27')).toBe(true);
    expect(isOverdue({ due_date: '2026-09-27', balance_due: 100 }, '2026-09-27')).toBe(false);
    expect(isOverdue({ due_date: '2026-09-20', balance_due: 0 }, '2026-09-27')).toBe(false);
  });

  it('messages d’envoi et de relance (textes de l’ancienne appli)', () => {
    const company = {
      legal_name: 'RAPID TRUCK SERVICE',
      address_line: '19 rue Gaston Monmousseau',
      postal_code: '95190',
      city: 'Goussainville',
      email: 'atelier@rapidtruckservice.fr',
    };
    const sent = issued({ issued_at: '2026-08-23T10:00:00Z', due_date: '2026-09-22', balance_due: 124 });
    const share = invoiceShareMessage(sent, 'https://app/d/x', company, false);
    expect(share.subject).toBe('Facture F11887 · RAPID TRUCK SERVICE');
    expect(share.body).toContain(
      "d'un montant de 720,00 € TTC (véhicule GH-512-RT), à régler avant le 22/09/2026 :",
    );
    // Tout offert : facture à 0 €, rien à régler
    const free = invoiceShareMessage({ ...sent, total_ttc: 0 }, 'https://app/d/x', company, false);
    expect(free.body).toContain("vous sont offerts à titre commercial : il n'y a rien à régler.");
    expect(free.body).not.toContain('à régler avant');
    const reminder = invoiceShareMessage(sent, 'https://app/d/x', company, true);
    expect(reminder.subject).toBe('Relance · Facture F11887 · RAPID TRUCK SERVICE');
    expect(reminder.body).toContain(
      'la facture F11887 du 23/08/2026 (véhicule GH-512-RT), arrivée à échéance le 22/09/2026, reste impayée pour un montant de 124,00 € TTC.',
    );
    expect(reminder.sms).toBe(
      'Relance : Facture F11887 RAPID TRUCK SERVICE (124,00 € TTC) : https://app/d/x',
    );
    // Facture sans véhicule : rien à la place
    const noVehicle = { ...sent, vehicle_label: null };
    expect(invoiceShareMessage(noVehicle, 'https://app/d/x', company, false).body).toContain(
      "d'un montant de 720,00 € TTC, à régler avant le 22/09/2026 :",
    );
    expect(invoiceShareMessage(noVehicle, 'https://app/d/x', company, true).body).toContain(
      'la facture F11887 du 23/08/2026, arrivée à échéance',
    );
    expect(
      invoiceShareMessage({ ...noVehicle, total_ttc: 0 }, 'https://app/d/x', company, false).body,
    ).toContain('votre facture F11887. Les travaux');
  });

  it('export CSV pour la comptabilité', () => {
    const { headers, rows } = invoicesCsvRows([
      issued({ paid_ttc: 400, credited_ttc: 60, balance_due: 260, payment_status: 'partial' }),
    ]);
    expect(headers).toContain('Reste dû');
    expect(rows[0]).toEqual([
      'F11887',
      '27/09/2026',
      '27/10/2026',
      'Transports Martin',
      'GH-512-RT',
      'OR00001',
      600,
      120,
      720,
      400,
      60,
      260,
      'Partiellement payée',
      'Normal',
    ]);
  });

  it('avoir proposé : reste dû en HT, au taux de TVA principal', () => {
    const invoice = issued({ balance_due: 360 });
    expect(creditSuggestion(invoice, [line({ vat_rate: 20 })], 10)).toEqual({
      amount: 300,
      vatRate: 20,
      severalRates: false,
    });
    expect(creditSuggestion(invoice, [], 20)).toMatchObject({ amount: 300, vatRate: 20 });
    // Deux taux : jamais plus que ce que la facture porte au taux principal
    const several = creditSuggestion(
      issued({ balance_due: 130.55 }),
      [
        line({ vat_rate: 5.5, unit_price: 10, quantity: 1 }),
        line({ id: 'b', vat_rate: 20, unit_price: 100, quantity: 1 }),
      ],
      20,
    );
    expect(several).toEqual({ amount: 100, vatRate: 20, severalRates: true });
    // TVA sur la marge : prix TTC
    expect(creditSuggestion(issued({ balance_due: 12000, vat_scheme: 'margin' }), [], 20)).toMatchObject({
      amount: 12000,
      vatRate: 0,
    });
  });

  it('trop-perçu : payé et avoirs au-delà du total', () => {
    expect(overpaidAmount(issued({ total_ttc: 756, paid_ttc: 756, credited_ttc: 756 }))).toBe(756);
    expect(overpaidAmount(issued({ total_ttc: 756, paid_ttc: 700, credited_ttc: 0 }))).toBe(0);
  });
});

describe('lignes du devis accepté absentes du brouillon', () => {
  const missing = (overrides: Partial<MissingQuoteLine> = {}): MissingQuoteLine => ({
    quote_line_id: 'ql1',
    quote_id: 'q1',
    quote_number: 'DV03285',
    repair_order_id: 'ro1',
    repair_order_number: 'OR00001',
    line_type: 'package',
    description: 'Essai routier\nEssai sur route du véhicule',
    unit_price: 45,
    quantity: 1,
    discount_percent: 0,
    net_ht: 45,
    reason: 'removed',
    ...overrides,
  });

  async function setupTwoMissing() {
    vi.mocked(fetchMissingQuoteLines).mockResolvedValue([
      missing(),
      missing({ quote_line_id: 'ql2', description: 'Capteur', net_ht: 500, reason: 'missing' }),
    ]);
    vi.mocked(addMissingQuoteLines).mockReset();
    setupInvoice();
    return screen.findByRole('region', { name: 'Lignes du devis manquantes' }, { timeout: 4000 });
  }

  it('signalées avec leur montant, ajoutées une par une', async () => {
    const alert = await setupTwoMissing();
    vi.mocked(addMissingQuoteLines).mockResolvedValue(1);
    expect(alert).toHaveTextContent('2 lignes du devis accepté ne sont pas sur cette facture');
    expect(alert).toHaveTextContent('Devis DV03285 · retiré de l’OR par le technicien (non fait)');
    expect(alert).toHaveTextContent(/45,00\s€ HT/);

    await userEvent.click(
      within(alert).getByRole('button', { name: 'Ajouter à la facture : Essai routier' }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Ligne du devis ajoutée'));
    expect(addMissingQuoteLines).toHaveBeenCalledWith('i1', ['ql1']);
  });

  it('ajoutées toutes ensemble', async () => {
    const alert = await setupTwoMissing();
    vi.mocked(addMissingQuoteLines).mockResolvedValue(2);
    await userEvent.click(within(alert).getByRole('button', { name: 'Tout ajouter à la facture' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 lignes du devis ajoutées'));
    expect(addMissingQuoteLines).toHaveBeenCalledWith('i1', ['ql1', 'ql2']);
  });

  it('OR du devis pas encore créé : lien vers le devis, sans ajout possible', async () => {
    vi.mocked(fetchMissingQuoteLines).mockResolvedValue([missing({ reason: 'no_order' })]);
    setupInvoice();
    const alert = await screen.findByRole(
      'region',
      { name: 'Lignes du devis manquantes' },
      { timeout: 4000 },
    );
    expect(within(alert).getByRole('link', { name: 'devis DV03285' })).toHaveAttribute('href', '/devis/q1');
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument();
  });

  it('rappelées avant l’émission, jamais cherchées sur une facture émise', async () => {
    expect(
      issueWarnings([line()], { name: 'X', billing_address: '1 rue A', siret: '1', email: null }, 2),
    ).toEqual(['2 lignes du devis accepté absentes de la facture']);
    vi.mocked(fetchMissingQuoteLines).mockClear();
    setupInvoice({ invoice: issued() });
    await screen.findByText(/Facture émise : elle ne se modifie plus/);
    expect(fetchMissingQuoteLines).not.toHaveBeenCalled();
    vi.mocked(fetchMissingQuoteLines).mockResolvedValue([]);
  });
});

describe('liste des factures', () => {
  it('« Partiel » : factures émises payées en partie, en retard ou non', async () => {
    expect(isPartiallyPaid(issued({ paid_ttc: 50, balance_due: 670 }))).toBe(true);
    expect(isPartiallyPaid(issued({ paid_ttc: 50, balance_due: 670, payment_status: 'overdue' }))).toBe(true);
    expect(isPartiallyPaid(issued())).toBe(false);
    expect(isPartiallyPaid(issued({ paid_ttc: 720, balance_due: 0 }))).toBe(false);
    expect(recordedLabel('2026-10-23T12:32:00Z', null)).toBe('Enregistré le 23/10/2026 à 14:32');

    mockCommon();
    vi.mocked(fetchInvoices).mockResolvedValue([
      issued(),
      issued({ id: 'i2', number: 'F11888', paid_ttc: 50, balance_due: 670, client_name: 'Dupont' }),
    ]);
    renderRoutes([{ path: '/factures', element: <InvoicesPage /> }], {
      initialPath: '/factures',
      auth: { session: fakeSession() },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Partiel/ }));
    expect(screen.getByText(/Dupont/)).toBeInTheDocument();
    expect(screen.queryByText(/Transports Martin/)).toBeNull();
  });

  it('toutes par défaut, filtres, recherche et reste à encaisser', async () => {
    mockCommon();
    vi.mocked(fetchInvoices).mockResolvedValue([
      issued(),
      issued({ id: 'i2', number: 'F11888', payment_status: 'paid', balance_due: 0, client_name: 'Dupont' }),
      issued({
        id: 'i3',
        number: 'F11889',
        payment_status: 'overdue',
        balance_due: 100,
        client_name: 'Logistique Nord',
        vehicle_label: 'EF-456-GH',
      }),
      invoice({ id: 'i4', client_name: 'Brouillon SA' }),
    ]);
    renderRoutes([{ path: '/factures', element: <InvoicesPage /> }], {
      initialPath: '/factures',
      auth: { session: fakeSession() },
    });
    expect(await screen.findByText(/Transports Martin/)).toBeInTheDocument();
    expect(screen.getByText(/Brouillon SA/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^À encaisser/ }));
    expect(screen.queryByText(/Dupont/)).toBeNull();
    expect(screen.queryByText(/Brouillon SA/)).toBeNull();
    expect(screen.getByText(/Reste à encaisser/)).toHaveTextContent(/820,00\s€/);

    await userEvent.click(screen.getByRole('button', { name: /^En retard/ }));
    expect(screen.getByText(/Logistique Nord/)).toBeInTheDocument();
    expect(screen.queryByText(/Transports Martin/)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /^Toutes/ }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Rechercher une facture' }), 'ef456');
    expect(screen.getByText(/Logistique Nord/)).toBeInTheDocument();
    expect(screen.queryByText(/Dupont/)).toBeNull();
  });
});

describe('brouillon de facture', () => {
  it('modification d’une ligne et main d’œuvre ajoutée à l’OR', async () => {
    vi.mocked(updateInvoiceLine).mockResolvedValue();
    vi.mocked(addInvoiceLine).mockResolvedValue();
    setupInvoice();
    const [price] = await screen.findAllByRole('textbox', { name: 'Prix unit. HT' });
    await userEvent.clear(price!);
    await userEvent.type(price!, '95');
    await userEvent.tab();
    expect(updateInvoiceLine).toHaveBeenCalledWith('l1', { unit_price: 95 });

    await userEvent.click(screen.getByRole('button', { name: /Ajouter de la main d’œuvre/ }));
    const dialog = screen.getByRole('dialog', { name: 'Main d’œuvre' });
    await userEvent.type(within(dialog).getByLabelText('Prestation'), 'Géométrie');
    await userEvent.type(within(dialog).getByLabelText('Temps (heures)'), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(addInvoiceLine).toHaveBeenCalledWith('i1', {
        repair_order_id: 'ro1',
        position: 3001,
        vat_rate: 20,
        discount_percent: 5,
        billed_hours: 1,
        line_type: 'labor',
        description: 'Géométrie',
        quantity: 1,
        unit_price: 90,
        labor_category: 'pl',
      }),
    );
  });

  it('ligne déplacée au clavier (poignée, Espace, flèche, Espace) : nouvel ordre enregistré', async () => {
    vi.mocked(reorderInvoiceLines).mockResolvedValue();
    // jsdom ne place rien à l'écran : lignes empilées de 60 px pour le déplacement au clavier
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const item = this.closest('li');
      const index = item?.parentElement ? [...item.parentElement.children].indexOf(item) : 0;
      return DOMRect.fromRect({ x: 0, y: index * 60, width: 800, height: 60 });
    });
    setupInvoice();
    const handle = await screen.findByRole('button', { name: 'Déplacer Remplacement disques' });
    handle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard(' ');
    await waitFor(() => expect(reorderInvoiceLines).toHaveBeenCalledWith('i1', ['l2', 'l1']));
    const designations = screen.getAllByRole('textbox', { name: 'Désignation' });
    expect(designations.map((field) => (field as HTMLTextAreaElement).value)).toEqual([
      'Disques',
      'Remplacement disques',
    ]);
    rect.mockRestore();
  });

  it('sans OR ni immatriculation : pas de bloc véhicule, copie réservée à la direction', async () => {
    const free = {
      invoice: invoice({
        vehicle_label: null,
        mileage: null,
        repair_order_ids: [],
        repair_order_numbers: [],
      }),
    };
    const { unmount } = setupInvoice(free);
    expect(await screen.findByRole('button', { name: /Dupliquer/ })).toBeInTheDocument();
    expect(screen.queryByText('Véhicule :')).toBeNull();
    unmount();
    setupInvoice(free, 'reception');
    expect(await screen.findByRole('region', { name: 'Facture' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dupliquer/ })).toBeNull();
  });

  it('sans adresse du client : émission bloquée', async () => {
    vi.mocked(issueInvoice).mockClear();
    setupInvoice();
    await userEvent.click(await screen.findByRole('button', { name: /Émettre la facture/ }));
    const dialog = screen.getByRole('dialog', { name: 'Émettre définitivement cette facture ?' });
    expect(dialog).toHaveTextContent('Renseigne l’adresse de facturation du client');
    expect(within(dialog).getByRole('button', { name: 'Émettre la facture' })).toBeDisabled();
  });

  it('pièces pas reçues : listées avec leur OR, émission bloquée', async () => {
    vi.mocked(issueInvoice).mockClear();
    vi.mocked(fetchPendingParts).mockResolvedValue([
      {
        ro_line_id: 'l1',
        repair_order_id: 'ro1',
        repair_order_number: 'OR00001',
        description: 'Disque\nAvant',
        order_status: 'to_order',
      },
      {
        ro_line_id: 'l2',
        repair_order_id: 'ro1',
        repair_order_number: 'OR00001',
        description: 'Plaquettes',
        order_status: 'ordered',
      },
    ]);
    setupInvoice({
      client: { name: 'Transports Martin', billing_address: '1 rue A', siret: null, email: null },
    });
    const alert = await screen.findByRole('region', { name: 'Pièces pas encore reçues' });
    expect(alert).toHaveTextContent('2 pièces ne sont pas « Reçues »');
    expect(alert).toHaveTextContent('Disque · À commander · OR00001');
    expect(alert).toHaveTextContent('Plaquettes · Commandée · OR00001');
    expect(within(alert).getAllByRole('link', { name: 'OR00001' })[0]).toHaveAttribute('href', '/or/ro1');

    await userEvent.click(screen.getByRole('button', { name: /Émettre la facture/ }));
    const dialog = screen.getByRole('dialog', { name: 'Émettre définitivement cette facture ?' });
    expect(dialog).toHaveTextContent('passe-les en « Reçue » sur l’OR');
    expect(within(dialog).getByRole('button', { name: 'Émettre la facture' })).toBeDisabled();
    expect(issueInvoice).not.toHaveBeenCalled();
    vi.mocked(fetchPendingParts).mockResolvedValue([]);
  });

  it('émission après confirmation, avec les points à vérifier', async () => {
    vi.mocked(issueInvoice).mockResolvedValue('F11887');
    setupInvoice({
      client: { name: 'Transports Martin', billing_address: '1 rue A', siret: null, email: null },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Émettre la facture/ }));
    const dialog = screen.getByRole('dialog', { name: 'Émettre définitivement cette facture ?' });
    expect(dialog).toHaveTextContent('SIRET du client manquant');
    expect(dialog).toHaveTextContent(/720,00\s€ TTC/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Émettre la facture' }));
    await waitFor(() => expect(issueInvoice).toHaveBeenCalledWith('i1'));
  });
});

describe('facture émise', () => {
  it('figée ; paiement plafonné au reste dû', async () => {
    vi.mocked(addPayment).mockResolvedValue();
    setupInvoice({ invoice: issued({ balance_due: 320, paid_ttc: 400, payment_status: 'partial' }) });
    expect(await screen.findByText(/Facture émise : elle ne se modifie plus/)).toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: 'Prix unit. HT' })[0]).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Ajouter une ligne/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Déplacer / })).toBeNull();
    expect(screen.getByLabelText('Solde')).toHaveTextContent(/Reste dû\s*320,00\s€/);

    await userEvent.click(screen.getByRole('button', { name: /Enregistrer un paiement/ }));
    const dialog = screen.getByRole('dialog', { name: 'Paiement' });
    const amount = within(dialog).getByLabelText('Montant TTC (€)');
    expect(amount).toHaveValue('320');
    await userEvent.clear(amount);
    await userEvent.type(amount, '500');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(await within(dialog).findByText(/Au plus le reste dû/)).toBeInTheDocument();
    expect(addPayment).not.toHaveBeenCalled();

    await userEvent.clear(amount);
    await userEvent.type(amount, '150,50');
    await userEvent.selectOptions(within(dialog).getByLabelText('Mode'), 'check');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le paiement' }));
    await waitFor(() =>
      expect(addPayment).toHaveBeenCalledWith('i1', {
        amount_ttc: 150.5,
        method: 'check',
        paid_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
        note: null,
      }),
    );
  });

  it('paiements en plusieurs fois : mode, date et horodatage ; mode du client en prélèvement', async () => {
    vi.mocked(addPayment).mockResolvedValue();
    setupInvoice({
      invoice: issued({ balance_due: 650, paid_ttc: 70, payment_status: 'partial' }),
      accountType: 'prelevement',
      payments: [
        {
          id: 'p1',
          invoice_id: 'i1',
          amount_ttc: 50,
          method: 'card',
          paid_on: '2026-10-01',
          note: null,
          recorded_by: 'u1',
          created_at: '2026-10-01T12:32:00Z',
          receipt_id: null,
          reverses_payment_id: null,
          cancel_reason: null,
          recorder: { full_name: 'Réception' },
        },
        {
          id: 'p2',
          invoice_id: 'i1',
          amount_ttc: 20,
          method: 'cash',
          paid_on: '2026-10-02',
          note: null,
          recorded_by: null,
          created_at: '2026-10-02T08:05:00Z',
          receipt_id: null,
          reverses_payment_id: null,
          cancel_reason: null,
          recorder: null,
        },
      ],
    });
    const list = await screen.findByRole('list', { name: 'Paiements' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(
      /Carte bancaire.*Payé le 01\/10\/2026.*Enregistré le 01\/10\/2026 à 14:32 par Réception.*50,00/,
    );
    expect(rows[1]).toHaveTextContent(/Espèces.*Enregistré le 02\/10\/2026 à 10:05.*20,00/);
    expect(screen.getByLabelText('Solde')).toHaveTextContent('Client prélèvement');

    await userEvent.click(screen.getByRole('button', { name: /Enregistrer un paiement/ }));
    const dialog = screen.getByRole('dialog', { name: 'Paiement' });
    expect(within(dialog).getByLabelText('Mode')).toHaveValue('direct_debit');
    const amount = within(dialog).getByLabelText('Montant TTC (€)');
    await userEvent.clear(amount);
    await userEvent.type(amount, '600');
    expect(within(dialog).getByRole('status')).toHaveTextContent('il restera 50,00 € à payer');
  });

  describe('annulation d’un paiement', () => {
    const payment = {
      id: 'p1',
      invoice_id: 'i1',
      amount_ttc: 50,
      method: 'card',
      paid_on: '2026-10-01',
      note: null,
      recorded_by: 'u1',
      created_at: '2026-10-01T12:32:00Z',
      receipt_id: null,
      reverses_payment_id: null,
      cancel_reason: null,
      recorder: { full_name: 'Réception' },
    } as const;
    const reversal = {
      ...payment,
      id: 'p2',
      amount_ttc: -50,
      paid_on: '2026-10-02',
      note: 'Annulation du paiement du 01/10/2026',
      recorded_by: 'u2',
      created_at: '2026-10-02T08:05:00Z',
      reverses_payment_id: 'p1',
      cancel_reason: 'Erreur de mode',
      recorder: { full_name: 'Direction' },
    } as const;
    const partlyPaid = { invoice: issued({ balance_due: 670, paid_ttc: 50, payment_status: 'partial' }) };
    const cancelButton = { name: /^Annuler le paiement de 50,00\s€ \(Carte bancaire\) du 01\/10\/2026$/ };
    const dialogName = 'Annuler ce paiement ?';

    it('part d’un virement : la facture le dit, et tout le règlement est annulé', async () => {
      vi.mocked(cancelPayment).mockClear().mockResolvedValue();
      setupInvoice({
        ...partlyPaid,
        payments: [{ ...payment, receipt_id: 'r1' }],
        receiptParts: {
          r1: [
            { invoiceId: 'i1', number: 'F00001', amount: 50 },
            { invoiceId: 'i2', number: 'F00002', amount: 30 },
          ],
        },
      });
      const list = await screen.findByRole('list', { name: 'Paiements' });
      expect(list).toHaveTextContent(/Part d’un règlement de 80,00\s€, avec F00002/);
      await userEvent.click(within(list).getByRole('button', { name: /Annuler le paiement/ }));
      const dialog = screen.getByRole('dialog', { name: /Annuler le règlement de 80,00\s€ \?/ });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler le règlement' }));
      await waitFor(() => expect(cancelPayment).toHaveBeenCalledWith('p1', null));
    });

    it('confirmation avec montant, mode, date et annulation à venir ; « Garder » ne fait rien', async () => {
      vi.mocked(cancelPayment).mockClear();
      setupInvoice({ ...partlyPaid, payments: [payment] });
      await userEvent.click(await screen.findByRole('button', cancelButton));
      const dialog = screen.getByRole('dialog', { name: dialogName });
      expect(dialog).toHaveTextContent(/50,00\s€ · Carte bancaire · payé le 01\/10\/2026/);
      expect(dialog).toHaveTextContent(/Une annulation de -50,00\s€ est enregistrée à la date du jour/);
      expect(dialog).toHaveTextContent('la loi interdit d’effacer un encaissement');

      await userEvent.click(within(dialog).getByRole('button', { name: 'Garder le paiement' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(cancelPayment).not.toHaveBeenCalled();
    });

    it('confirmer annule ce paiement et recharge la facture : le paiement reste, marqué annulé', async () => {
      vi.mocked(cancelPayment).mockClear().mockResolvedValue();
      setupInvoice({ ...partlyPaid, payments: [payment] });
      await userEvent.click(await screen.findByRole('button', cancelButton));

      const current = (await fetchInvoice('i1')) as InvoiceDetail;
      vi.mocked(fetchInvoice).mockResolvedValue({
        ...current,
        invoice: issued({ balance_due: 720, paid_ttc: 0, payment_status: 'pending' }),
        payments: [payment, reversal],
      });
      const dialog = screen.getByRole('dialog', { name: dialogName });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));

      await waitFor(() => expect(cancelPayment).toHaveBeenCalledWith('p1', null));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const list = await screen.findByRole('list', { name: 'Paiements' });
      await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
      expect(screen.getByLabelText('Solde')).toHaveTextContent(/Reste dû\s*720,00\s€/);
    });

    it('paiement annulé et son annulation : affichés, sans nouveau bouton d’annulation', async () => {
      setupInvoice({
        invoice: issued({ balance_due: 720, paid_ttc: 0, payment_status: 'pending' }),
        payments: [payment, reversal],
      });
      const list = await screen.findByRole('list', { name: 'Paiements' });
      const rows = within(list).getAllByRole('listitem');
      expect(rows[0]).toHaveTextContent(/Carte bancaire.*Payé le 01\/10\/2026.*Annulé.*50,00/);
      expect(rows[1]).toHaveTextContent(
        /Carte bancaire · annulation.*Le 02\/10\/2026 · Annulation du paiement du 01\/10\/2026.*Motif : Erreur de mode.*par Direction.*-50,00/,
      );
      expect(screen.queryByRole('button', { name: /^Annuler le paiement de/ })).toBeNull();
    });

    it('la fenêtre se ferme dès l’annulation, sans attendre le rechargement', async () => {
      vi.mocked(cancelPayment).mockClear().mockResolvedValue();
      setupInvoice({ ...partlyPaid, payments: [payment] });
      await userEvent.click(await screen.findByRole('button', cancelButton));

      vi.mocked(fetchInvoice).mockReturnValue(new Promise(() => {}));
      const dialog = screen.getByRole('dialog', { name: dialogName });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('refus : le message s’affiche et le paiement reste', async () => {
      vi.mocked(cancelPayment).mockClear().mockRejectedValue(new Error('Refus de la base'));
      setupInvoice({ ...partlyPaid, payments: [payment] });
      await userEvent.click(await screen.findByRole('button', cancelButton));
      const dialog = screen.getByRole('dialog', { name: dialogName });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Refus de la base'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.getByRole('list', { name: 'Paiements' })).toHaveTextContent('Carte bancaire');
    });

    it('le motif facultatif part avec l’annulation', async () => {
      vi.mocked(cancelPayment).mockClear().mockResolvedValue();
      setupInvoice({ ...partlyPaid, payments: [payment] });
      await userEvent.click(await screen.findByRole('button', cancelButton));
      const dialog = screen.getByRole('dialog', { name: dialogName });
      await userEvent.type(within(dialog).getByLabelText('Motif (facultatif)'), '  Erreur de mode ');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));
      await waitFor(() => expect(cancelPayment).toHaveBeenCalledWith('p1', 'Erreur de mode'));
    });

    it('le motif saisi puis abandonné ne revient pas', async () => {
      setupInvoice({ ...partlyPaid, payments: [payment] });
      await userEvent.click(await screen.findByRole('button', cancelButton));
      let dialog = screen.getByRole('dialog', { name: dialogName });
      await userEvent.type(within(dialog).getByLabelText('Motif (facultatif)'), 'Brouillon');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Garder le paiement' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await userEvent.click(screen.getByRole('button', cancelButton));
      dialog = screen.getByRole('dialog', { name: dialogName });
      expect(within(dialog).getByLabelText('Motif (facultatif)')).toHaveValue('');
    });

    it('historique : saisie, annulation et ancienne suppression, avec la personne et le motif', async () => {
      const event = {
        id: 'e1',
        invoice_id: 'i1',
        payment_id: 'p1',
        kind: 'recorded',
        amount_ttc: 50,
        method: 'card',
        paid_on: '2026-10-01',
        note: null,
        reason: null,
        actor_id: 'u2',
        happened_at: '2026-10-01T12:32:00Z',
        actor: { full_name: 'Réception' },
      } as const;
      setupInvoice({
        invoice: issued({ balance_due: 720, paid_ttc: 0, payment_status: 'pending' }),
        paymentEvents: [
          event,
          {
            ...event,
            id: 'e2',
            kind: 'cancelled',
            reason: 'Erreur de mode',
            happened_at: '2026-10-02T08:05:00Z',
            actor: { full_name: 'Direction' },
          },
          {
            ...event,
            id: 'e3',
            payment_id: 'p0',
            kind: 'deleted',
            reason: null,
            happened_at: '2026-09-30T08:05:00Z',
            actor: { full_name: 'Direction' },
          },
        ],
      });
      const list = await screen.findByRole('list', { name: 'Historique des règlements' });
      const rows = within(list).getAllByRole('listitem');
      expect(rows[0]).toHaveTextContent(
        /Règlement enregistré :\s*50,00\s€.*Carte bancaire · payé le 01\/10\/2026.*Enregistré le 01\/10\/2026 à 14:32 par Réception/,
      );
      expect(rows[0]).not.toHaveTextContent('Motif');
      expect(rows[1]).toHaveTextContent(
        /Règlement annulé :\s*50,00\s€.*Annulé le 02\/10\/2026 à 10:05 par Direction.*Motif : Erreur de mode/,
      );
      expect(rows[2]).toHaveTextContent(
        /Règlement supprimé :\s*50,00\s€.*Supprimé le 30\/09\/2026 à 10:05 par Direction/,
      );
    });

    it('réception : pas de bouton, mais elle sait à qui s’adresser', async () => {
      setupInvoice({ ...partlyPaid, payments: [payment] }, 'reception');
      await screen.findByRole('list', { name: 'Paiements' });
      expect(await screen.findByText(/La direction peut l’annuler/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Annuler le paiement/ })).toBeNull();
    });
  });

  it('relance automatique : coupée sur la facture, bloquée quand le client est exclu', async () => {
    vi.mocked(setInvoiceAutoReminders).mockResolvedValue();
    setupInvoice({ invoice: issued() });
    const toggle = await screen.findByRole('switch', { name: 'Relance automatique le lundi' });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(setInvoiceAutoReminders).toHaveBeenCalledWith('i1', false));
  });

  it('relance automatique : client exclu sur sa fiche', async () => {
    setupInvoice({ invoice: issued(), autoReminders: { invoiceOff: false, clientOff: true } });
    const toggle = await screen.findByRole('switch', { name: 'Relance automatique le lundi' });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByText('Client exclu des relances automatiques (fiche client).')).toBeInTheDocument();
  });

  it('échéance déplacée : jamais avant l’émission, changement gardé', async () => {
    vi.mocked(setInvoiceDueDate).mockResolvedValue();
    setupInvoice({
      invoice: issued(),
      dueDateChanges: [
        {
          id: 'd1',
          old_date: '2026-10-12',
          new_date: '2026-10-27',
          changed_at: '2026-10-05T09:00:00Z',
          changer: { full_name: 'Direction' },
        },
      ],
    });
    expect(await screen.findByRole('list', { name: 'Échéances déplacées' })).toHaveTextContent(
      'Échéance du 12/10/2026 reportée au 27/10/2026 · Enregistré le 05/10/2026 à 11:00 par Direction',
    );
    await userEvent.click(screen.getByRole('button', { name: /Modifier l’échéance/ }));
    const dialog = screen.getByRole('dialog', { name: 'Échéance' });
    const date = within(dialog).getByLabelText('Nouvelle échéance');
    expect(date).toHaveValue('2026-10-27');
    await userEvent.clear(date);
    await userEvent.type(date, '2026-09-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Pas avant la date d’émission de la facture')).toBeInTheDocument();
    await userEvent.clear(date);
    await userEvent.type(date, '2026-11-30');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(setInvoiceDueDate).toHaveBeenCalledWith('i1', '2026-11-30'));
  });

  it('avoir : motif obligatoire, montant et TVA proposés', async () => {
    vi.mocked(addCreditNote).mockResolvedValue({ id: 'cn1', number: 'AV1' } as Awaited<
      ReturnType<typeof addCreditNote>
    >);
    setupInvoice({ invoice: issued({ balance_due: 360 }) });
    await userEvent.click(await screen.findByRole('button', { name: /Générer un avoir/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Générer un avoir' });
    expect(within(dialog).getByLabelText('Montant HT à créditer (€)')).toHaveValue('300');
    expect(within(dialog).getByLabelText('TVA (%)')).toHaveValue('20');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Générer l’avoir' }));
    expect(await within(dialog).findByText('Indique le motif')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Motif'), 'Geste commercial');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Générer l’avoir' }));
    await waitFor(() =>
      expect(addCreditNote).toHaveBeenCalledWith('i1', {
        amount_ht: 300,
        vat_rate: 20,
        reason: 'Geste commercial',
      }),
    );
  });

  it('avoir d’une facture de pneus : remise en stock cochée d’office', async () => {
    vi.mocked(fetchSoldTires).mockResolvedValue(2);
    vi.mocked(addCreditNote).mockResolvedValue({ id: 'cn1', number: 'AV1' } as Awaited<
      ReturnType<typeof addCreditNote>
    >);
    setupInvoice({ invoice: issued({ balance_due: 360 }) });
    await userEvent.click(await screen.findByRole('button', { name: /Générer un avoir/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Générer un avoir' });
    expect(within(dialog).getByLabelText('Remettre les pneus en stock (2)')).toBeChecked();
    await userEvent.type(within(dialog).getByLabelText('Motif'), 'Erreur');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Générer l’avoir' }));
    await waitFor(() =>
      expect(addCreditNote).toHaveBeenCalledWith('i1', expect.objectContaining({ restock_tires: true })),
    );
  });

  it('facture payée puis annulée par un avoir : trop-perçu affiché', async () => {
    setupInvoice({ invoice: issued({ total_ttc: 756, paid_ttc: 756, credited_ttc: 756, balance_due: 0 }) });
    expect(await screen.findByText(/Trop-perçu de 756,00/)).toBeInTheDocument();
  });
});

describe('envoi et relance', () => {
  it('envoi : lien de consultation, sans relance tant que la facture n’est pas échue', async () => {
    vi.mocked(shareInvoice).mockResolvedValue('c'.repeat(64));
    setupInvoice({ invoice: issued({ due_date: '2999-01-01' }) });
    expect(await screen.findByRole('button', { name: /Envoyer au client/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Relancer/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Envoyer au client/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Envoyer la facture F11887' });
    expect(within(dialog).getByLabelText('Lien', { exact: true })).toHaveValue(
      `${window.location.origin}/d/${'c'.repeat(64)}`,
    );
    expect(within(dialog).getByLabelText('E-mail du client')).toHaveValue('compta@martin.fr');
    expect(recordInvoiceReminder).not.toHaveBeenCalled();
  });

  it('relance d’une facture échue : enregistrée, message de relance prêt', async () => {
    vi.mocked(shareInvoice).mockResolvedValue('c'.repeat(64));
    vi.mocked(recordInvoiceReminder).mockResolvedValue();
    setupInvoice({
      invoice: issued({
        due_date: '2026-01-01',
        balance_due: 324,
        reminders_count: 1,
        last_reminder_at: '2026-09-20T10:00:00Z',
      }),
    });
    expect(await screen.findByText(/1 relance, la dernière le 20\/09\/2026/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Relancer/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Relancer la facture F11887' });
    expect(recordInvoiceReminder).toHaveBeenCalledWith('i1');
    expect(within(dialog).getByRole('link', { name: /Envoyer par e-mail/ })).toHaveAttribute(
      'href',
      expect.stringContaining('subject=Relance%20%C2%B7%20Facture%20F11887'),
    );
  });
});

describe('facturation depuis la fiche OR', () => {
  it('« Facturer » prépare le brouillon et l’ouvre', async () => {
    vi.mocked(fetchRepairOrderInvoices).mockResolvedValue([]);
    vi.mocked(buildInvoiceDraft).mockResolvedValue('i1');
    mockCommon();
    renderRoutes(
      [
        {
          path: '/or/:id',
          element: (
            <RepairOrderInvoiceCard order={{ id: 'ro1', status: 'to_invoice' } as RepairOrderOverview} />
          ),
        },
        { path: '/factures/:id', element: <h1>Brouillon ouvert</h1> },
      ],
      { initialPath: '/or/ro1', auth: { session: fakeSession() } },
    );
    expect(await screen.findByText('OR validé : la facture est à faire.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Facturer$/ }));
    expect(buildInvoiceDraft).toHaveBeenCalledWith(['ro1']);
    expect(await screen.findByRole('heading', { name: 'Brouillon ouvert' })).toBeInTheDocument();
  });

  const renderCard = (status: RepairOrderOverview['status']) => {
    mockCommon();
    renderRoutes(
      [
        {
          path: '/or/:id',
          element: <RepairOrderInvoiceCard order={{ id: 'ro1', status } as RepairOrderOverview} />,
        },
        { path: '/factures/:id', element: <h1>Brouillon ouvert</h1> },
      ],
      { initialPath: '/or/ro1', auth: { session: fakeSession() } },
    );
  };

  it('OR pas encore terminé : confirmation avant de facturer', async () => {
    vi.mocked(fetchRepairOrderInvoices).mockResolvedValue([]);
    vi.mocked(buildInvoiceDraft).mockClear().mockResolvedValue('i1');
    renderCard('in_progress');
    await userEvent.click(await screen.findByRole('button', { name: /^Facturer$/ }));
    const dialog = screen.getByRole('dialog', { name: 'OR pas encore terminé' });
    expect(buildInvoiceDraft).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Facturer quand même' }));
    expect(await screen.findByRole('heading', { name: 'Brouillon ouvert' })).toBeInTheDocument();
  });

  it('OR déjà facturé : plus de bouton pour facturer', async () => {
    vi.mocked(fetchRepairOrderInvoices).mockResolvedValue([issued()]);
    renderCard('invoiced');
    expect(await screen.findByText('F11887')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Facturer/ })).toBeNull();
  });

  it('facture entièrement annulée par avoir : « Refacturer (après avoir) »', async () => {
    vi.mocked(fetchRepairOrderInvoices).mockResolvedValue([issued({ total_ttc: 720, credited_ttc: 720 })]);
    renderCard('invoiced');
    expect(await screen.findByRole('button', { name: /Refacturer \(après avoir\)/ })).toBeInTheDocument();
  });
});
