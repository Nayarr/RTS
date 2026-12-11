import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import {
  fetchRepairOrder,
  type RepairOrderOverview,
  type RoLine,
  type RoPhoto,
} from '@/features/repair-orders/api';
import type { InspectionData } from '@/features/repair-orders/inspection';
import type * as RoApi from '@/features/repair-orders/api';
import { fakeSession, renderRoutes } from '@/test/render';
import {
  addLine,
  addPhoto,
  completeRepairOrder,
  deleteLine,
  fetchMyRepairOrders,
  fetchRenewals,
  fetchSeen,
  fetchVehicleDeadlines,
  markSeen,
  recordRenewal,
  saveInspection,
  startTimer,
  updateLine,
  updateMileage,
} from './api';
import type * as WorkshopApi from './api';
import { TechHomePage } from './TechHomePage';
import { TechRepairOrderPage } from './TechRepairOrderPage';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('@/features/repair-orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof RoApi>()),
  fetchRepairOrder: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkshopApi>()),
  fetchMyRepairOrders: vi.fn(),
  fetchSeen: vi.fn(),
  fetchVehicleDeadlines: vi.fn(),
  markSeen: vi.fn(),
  saveInspection: vi.fn(),
  startTimer: vi.fn(),
  updateMileage: vi.fn(),
  addLine: vi.fn(),
  addPhoto: vi.fn(),
  updateLine: vi.fn(),
  deleteLine: vi.fn(),
  completeRepairOrder: vi.fn(),
  // Aucun renouvellement enregistré, sauf test qui en fixe un
  fetchRenewals: vi.fn().mockResolvedValue([]),
  recordRenewal: vi.fn(),
  fetchLabelScanEnabled: vi.fn().mockResolvedValue(false),
  // Consommables notés : aucun
  fetchOrderConsumables: vi.fn().mockResolvedValue([]),
}));
// Congés du technicien (section de l'accueil) : aucun.
vi.mock('@/features/leave/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchLeaveRequests: vi.fn().mockResolvedValue([]),
}));
// Consignes des pièces : pas d'appel réseau (rechargées après chaque action du mécano)
vi.mock('@/features/consignes/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRepairOrderCores: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/features/files/hooks', () => ({ useFileUrls: () => ({ data: {}, isPending: false }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const order = (overrides: Partial<RepairOrderOverview> = {}): RepairOrderOverview =>
  ({
    id: 'ro1',
    number: 'OR00001',
    status: 'assigned',
    vehicle_id: 'v1',
    vehicle_type: 'pl',
    plate: 'GH-512-RT',
    client_name: 'Transports Martin',
    requested_work: 'Bruit au freinage',
    created_at: '2026-09-27T08:00:00Z',
    updated_at: '2026-09-27T08:00:00Z',
    assignment_changed_at: '2026-09-27T08:00:00Z',
    worked_seconds: 0,
    running_since: null,
    declared_hours: 0,
    mileage: null,
    missing_photo_labels: ['Face avant', 'Côté gauche', 'Côté droit', 'Arrière', 'Tableau de bord'],
    planned_date: null,
    planned_start: null,
    ...overrides,
  }) as RepairOrderOverview;

const line = (overrides: Partial<RoLine>): RoLine =>
  ({
    id: 'l1',
    kind: 'done',
    line_type: 'labor',
    position: 0,
    description: 'Remplacement plaquettes',
    estimated_hours: null,
    estimate_is_minimum: false,
    standard_hours: null,
    quantity: 1,
    billed_hours: null,
    source_quote_line_id: null,
    ...overrides,
  }) as RoLine;

const setup = (
  path: string,
  detail?: {
    order: RepairOrderOverview;
    lines?: RoLine[];
    inspection?: InspectionData;
    photos?: string[];
    /** Prochain contrôle hayon sur la fiche du véhicule. */
    tailgateDue?: string;
  },
) => {
  vi.mocked(fetchProfile).mockResolvedValue({
    id: '00000000-0000-0000-0000-0000000000a1',
    email: 'alice@test.fr',
    full_name: 'Alice Martin',
    role: 'technician',
    roles: ['technician'],
    home_role: null,
    is_active: true,
    created_at: '2026-09-27T00:00:00Z',
    updated_at: '2026-09-27T00:00:00Z',
  });
  vi.mocked(fetchSeen).mockResolvedValue({});
  vi.mocked(markSeen).mockResolvedValue();
  vi.mocked(fetchVehicleDeadlines).mockResolvedValue({
    ct_due_date: null,
    tailgate_due_date: detail?.tailgateDue ?? null,
  });
  if (detail) {
    vi.mocked(fetchRepairOrder).mockResolvedValue({
      order: detail.order,
      lines: detail.lines ?? [],
      // Photo du contrôle technique (toujours exigée) prise par défaut
      photos: (detail.photos ?? ['Contrôle technique']).map(
        (label, index) => ({ id: `p${index}`, label }) as RoPhoto,
      ),
      inspection: detail.inspection ?? null,
      timeEntries: [],
    });
  }
  return renderRoutes(
    [
      { path: '/', element: <TechHomePage /> },
      { path: '/atelier/or/:id', element: <TechRepairOrderPage /> },
    ],
    { initialPath: path, auth: { session: fakeSession('alice@test.fr') } },
  );
};

// Reconnaissance vocale simulée : jamais gardée d'un test à l'autre, même après un échec.
afterEach(() => vi.unstubAllGlobals());

describe('accueil technicien', () => {
  it('liste ses OR avec le badge « Nouveau »', async () => {
    vi.mocked(fetchMyRepairOrders).mockResolvedValue([order()]);
    setup('/');
    const card = await screen.findByRole('link', { name: /GH-512-RT/ });
    expect(within(card).getByText('Nouveau')).toBeInTheDocument();
    expect(card).toHaveAttribute('href', '/atelier/or/ro1');
  });

  it('journée : OR reportés, puis du jour par heure, puis flexibles ; ceux prévus plus tard masqués', async () => {
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    };
    vi.mocked(fetchMyRepairOrders).mockResolvedValue([
      order({ id: 'later', plate: 'TO-MO-RW', planned_date: day(1), planned_start: '08:00:00' }),
      order({ id: 'at14', plate: 'AA-140-PM', planned_date: day(0), planned_start: '14:00:00' }),
      order({ id: 'flex', plate: 'FL-EX-00', planned_date: day(0) }),
      order({
        id: 'at8',
        plate: 'AA-080-AM',
        planned_date: day(0),
        planned_start: '08:00:00',
        planned_end: '10:00:00',
      }),
      order({ id: 'late', plate: 'LA-TE-01', planned_date: day(-1), planned_start: '15:00:00' }),
    ]);
    setup('/');

    const plates = async (name: RegExp) =>
      within(await screen.findByRole('region', { name }))
        .getAllByRole('link')
        .map((link) => within(link).getByText(/^[A-Z0-9-]+$/).textContent);
    expect(await plates(/À terminer/)).toEqual(['LA-TE-01']);
    expect(await plates(/Aujourd’hui/)).toEqual(['AA-080-AM', 'AA-140-PM']);
    expect(await plates(/Flexible/)).toEqual(['FL-EX-00']);
    expect(screen.queryByText('TO-MO-RW')).toBeNull();
    expect(screen.getByText(/prévu 08:00 → 10:00/)).toBeInTheDocument();
  });
});

describe('fiche OR technicien', () => {
  it('badgeage bloqué tant que les photos manquent (kilométrage facultatif) ; marque l’OR comme vu', async () => {
    setup('/atelier/or/ro1', { order: order() });
    const start = await screen.findByRole('button', { name: /Démarrer le badgeage/ });
    expect(start).toBeDisabled();
    expect(screen.getByText(/renseigne les photos/)).toBeInTheDocument();
    expect(screen.queryByText(/le kilométrage/)).toBeNull();
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('ro1', '00000000-0000-0000-0000-0000000000a1'));
  });

  it('pneus : avant et arrière, essieu ajouté, valeur choisie en couleur', async () => {
    vi.mocked(saveInspection).mockResolvedValue();
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress' }) });
    expect(await screen.findByRole('radiogroup', { name: 'Pneus avant' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Pneus arrière' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Pneus milieu' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter un essieu' }));
    const axle = screen.getByRole('radiogroup', { name: 'Pneus essieu 3' });
    const hs = within(axle).getByRole('radio', { name: 'HS' });
    await userEvent.click(hs);
    expect(hs).toHaveClass('tone');
    expect(hs).toHaveStyle({ '--c': '#B23A32' });
    await userEvent.type(screen.getByRole('textbox', { name: 'Taille pneus essieu 3' }), '31580225');
    expect(screen.getByRole('textbox', { name: 'Taille pneus essieu 3' })).toHaveValue('315/80/22.5');
    await userEvent.click(screen.getByRole('button', { name: 'Retirer : Pneus essieu 3' }));
    expect(screen.queryByRole('radiogroup', { name: 'Pneus essieu 3' })).toBeNull();
  });

  it('utilitaire : ni barres ni ajout d’essieu, kit accessoires gardé', async () => {
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress', vehicle_type: 'vul' }) });
    expect(await screen.findByRole('radiogroup', { name: 'Plaquettes avant' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Barre de direction' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Barre d’accouplement' })).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Kit accessoires' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter un essieu' })).toBeNull();
  });

  it('remorque : essieu à 4 roues (jumelées) enregistré, 2 roues par défaut', async () => {
    vi.mocked(saveInspection).mockResolvedValue();
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress', vehicle_type: 'remorque' }) });
    const wheels = await screen.findByRole('radiogroup', { name: 'Roues essieu 2' });
    expect(within(wheels).getByRole('radio', { name: '2 roues' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(wheels).getByRole('radio', { name: '4 roues (jumelées)' }));
    await waitFor(() =>
      expect(saveInspection).toHaveBeenCalledWith('ro1', {
        remorque_essieux: [{}, { roues: 4 }, {}],
      }),
    );
  });

  it('kilométrage enregistré tout seul après la saisie, sans bouton', async () => {
    vi.mocked(updateMileage).mockResolvedValue();
    setup('/atelier/or/ro1', { order: order() });
    await userEvent.type(await screen.findByLabelText('Kilométrage'), '184320');
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull();
    await waitFor(() => expect(updateMileage).toHaveBeenCalledWith('ro1', 184320), { timeout: 5000 });
    expect(updateMileage).toHaveBeenCalledTimes(1);
  });

  it('étiquette du hayon importée en PDF : envoyée telle quelle comme photo de l’étiquette', async () => {
    vi.mocked(addPhoto).mockResolvedValue('f-pdf');
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress' }) });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Importer « Étiquette contrôle hayon » (photo ou PDF)' }),
    );
    const input = screen.getByTestId('photo-document');
    expect(input).toHaveAttribute('accept', expect.stringContaining('application/pdf') as string);
    expect(input).not.toHaveAttribute('capture');
    const pdf = new File(['%PDF-1.7'], 'hayon.pdf', { type: 'application/pdf' });
    await userEvent.upload(input, pdf);
    await waitFor(() => expect(addPhoto).toHaveBeenCalledWith('ro1', pdf, 'Étiquette contrôle hayon'));
  });

  it('démarre le badgeage une fois les prérequis remplis', async () => {
    vi.mocked(startTimer).mockResolvedValue();
    setup('/atelier/or/ro1', { order: order({ mileage: 184320, missing_photo_labels: [] }) });
    await userEvent.click(await screen.findByRole('button', { name: /Démarrer le badgeage/ }));
    expect(startTimer).toHaveBeenCalledWith('ro1');
  });

  it('hors connexion : le badgeage est refusé tout de suite (heure prise par le serveur)', async () => {
    setup('/atelier/or/ro1', { order: order({ mileage: 184320, missing_photo_labels: [] }) });
    const start = await screen.findByRole('button', { name: /Démarrer le badgeage/ });
    vi.mocked(startTimer).mockClear();
    onlineManager.setOnline(false);
    try {
      await userEvent.click(start);
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Hors connexion : le badgeage a besoin du réseau, réessaie dès qu’il revient',
        ),
      );
      expect(startTimer).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('fiche complète exigée : bandeau en haut, juste sous la liste des tâches', async () => {
    setup('/atelier/or/ro1', { order: order({ inspection_required: true }) });
    const tasks = await screen.findByRole('region', { name: 'Travaux demandés' });
    const banner = screen.getByText(/Fiche complète exigée par la direction : \d+ points OK \/ 50 % \/ HS/);
    // Bandeau placé tout de suite après les tâches, avant le badgeage et la fiche de contrôle
    expect(tasks.nextElementSibling).toBe(banner.closest('[role="status"]'));
    const inspection = screen.getByRole('heading', { name: 'Fiche de contrôle véhicule' });
    expect(banner.compareDocumentPosition(inspection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(/Fiche complète exigée par la direction/)).toHaveLength(1);
  });

  it('note du bureau : affichée juste au-dessus des tâches', async () => {
    setup('/atelier/or/ro1', {
      order: order({ technician_note: ['Clés au bureau', 'Client sur place'].join('\n') }),
    });
    const tasks = await screen.findByRole('region', { name: 'Travaux demandés' });
    const note = screen.getByRole('note', { name: 'Note du bureau' });
    expect(note).toHaveTextContent('Clés au bureau Client sur place');
    expect(note.nextElementSibling).toBe(tasks);
  });

  it('OR de SAV : affiché comme un OR normal, sans pastille SAV', async () => {
    setup('/atelier/or/ro1', {
      order: order({ sav_of_repair_order_id: 'ro0', sav_of_number: 'OR00012' }),
    });
    await screen.findByRole('region', { name: 'Travaux demandés' });
    expect(screen.queryByText('SAV')).toBeNull();
    expect(screen.queryByTitle(/SAV de/)).toBeNull();
    expect(screen.queryByText(/OR00012/)).toBeNull();
  });

  it('sans note : pas de bloc vide', async () => {
    setup('/atelier/or/ro1', { order: order({ technician_note: null }) });
    await screen.findByRole('region', { name: 'Travaux demandés' });
    expect(screen.queryByRole('note', { name: 'Note du bureau' })).toBeNull();
  });

  it('fiche de contrôle : un choix est enregistré automatiquement', async () => {
    vi.mocked(saveInspection).mockResolvedValue();
    setup('/atelier/or/ro1', { order: order() });
    const row = await screen.findByRole('radiogroup', { name: 'Plaquettes avant' });
    await userEvent.click(within(row).getByRole('radio', { name: 'HS' }));
    expect(within(row).getByRole('radio', { name: 'HS' })).toHaveAttribute('aria-checked', 'true');
    await waitFor(() =>
      expect(saveInspection).toHaveBeenCalledWith('ro1', { usure: { plaquettes_avant: 'HS' } }),
    );
  });

  it('travaux : ajout d’une tâche et temps estimé', async () => {
    vi.mocked(addLine).mockResolvedValue(line({ id: 'l2' }));
    vi.mocked(updateLine).mockResolvedValue();
    setup('/atelier/or/ro1', { order: order(), lines: [line({})] });

    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Temps estimé' }), '12h+');
    expect(updateLine).toHaveBeenCalledWith('l1', { estimated_hours: 12, estimate_is_minimum: true });

    const [addDone] = screen.getAllByRole('button', { name: /Ajouter une tâche/ });
    await userEvent.click(addDone!);
    expect(addLine).toHaveBeenCalledWith('ro1', 'done', 1, '');
  });

  it('OR issu d’un devis : temps estimé à saisir, sans forfait ni heures du devis, travail non fait retiré après confirmation', async () => {
    vi.mocked(deleteLine).mockResolvedValue();
    vi.mocked(updateLine).mockResolvedValue();
    setup('/atelier/or/ro1', {
      order: order({ status: 'in_progress' }),
      lines: [
        line({
          id: 'q1',
          line_type: 'package',
          description: 'Forfait vidange PL',
          estimated_hours: null,
          standard_hours: 1.5,
          billed_hours: 1.5,
          source_quote_line_id: 'ql1',
        }),
        line({
          id: 'q2',
          position: 1,
          description: 'Remplacement Extincteur 6 kg camion',
          estimated_hours: 0.5,
          billed_hours: 0.3,
          source_quote_line_id: 'ql2',
        }),
      ],
    });

    const done = (await screen.findByRole('heading', { name: 'Travaux effectués' })).closest<HTMLElement>(
      '[data-slot="card"]',
    )!;
    const [forfait, extincteur] = within(done).getAllByRole('combobox', { name: 'Temps estimé' });
    expect(forfait).toBeEnabled();
    expect(forfait).toHaveValue('');
    // Le technicien ne voit ni le forfait ni les heures facturées au devis
    expect(within(done).queryByText('Forfait')).toBeNull();
    expect(within(done).queryByText(/facturé/)).toBeNull();
    expect(extincteur).toHaveValue('0.5h');
    await userEvent.selectOptions(forfait!, '2h');
    expect(updateLine).toHaveBeenCalledWith('q1', { estimated_hours: 2, estimate_is_minimum: false });

    // Le forfait finalement non fait se retire, après confirmation
    const [removePackage] = within(done).getAllByRole('button', { name: 'Supprimer la tâche' });
    await userEvent.click(removePackage!);
    const confirm = screen.getByRole('dialog', { name: 'Retirer ce travail ?' });
    expect(confirm).toHaveTextContent('« Vidange PL » n’a finalement pas été fait');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(deleteLine).toHaveBeenCalledWith('q1'));
  });

  it('dictée : la phrase prononcée devient une tâche des travaux effectués', async () => {
    // Fausse reconnaissance vocale : « remplacement des plaquettes avant. » puis fin d'écoute
    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      maxAlternatives = 1;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        // Ce qui est compris pendant qu'on parle, puis la phrase terminée
        setTimeout(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [Object.assign([{ transcript: 'remplacement des' }], { isFinal: false })],
          });
        }, 0);
        setTimeout(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [
              Object.assign([{ transcript: 'remplacement des plaquettes avant.' }], { isFinal: true }),
            ],
          });
          this.onend?.();
        }, 300);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    vi.mocked(addLine).mockResolvedValue(line({ id: 'l9' }));
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress' }), lines: [line({})] });

    const done = (await screen.findByRole('heading', { name: 'Travaux effectués' })).closest<HTMLElement>(
      '[data-slot="card"]',
    )!;
    await userEvent.click(within(done).getByRole('button', { name: 'Parler, dicter une tâche' }));
    expect(within(done).getByRole('button', { name: 'Stop, arrêter la dictée' })).toBeInTheDocument();
    expect(await within(done).findByText('« remplacement des »')).toBeInTheDocument();
    await waitFor(() =>
      expect(addLine).toHaveBeenCalledWith('ro1', 'done', 1, 'Remplacement des plaquettes avant'),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Tâche ajoutée : Remplacement des plaquettes avant'),
    );
    vi.unstubAllGlobals();
  });

  it('dictée indisponible sur ce navigateur : pas de bouton micro', async () => {
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress' }) });
    await screen.findByRole('heading', { name: 'Travaux effectués' });
    expect(screen.queryByRole('button', { name: 'Parler, dicter une tâche' })).toBeNull();
  });

  it('travaux terminés : demande si un devis est nécessaire', async () => {
    vi.mocked(completeRepairOrder).mockResolvedValue();
    vi.mocked(fetchMyRepairOrders).mockResolvedValue([]);
    setup('/atelier/or/ro1', { order: order({ status: 'in_progress' }) });

    const finish = await screen.findByRole('button', { name: /Travaux terminés/ });
    expect(finish).toBeDisabled(); // réponse à « Devis nécessaire ? » obligatoire
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Devis nécessaire ?' })).getByRole('button', { name: 'OUI' }),
    );
    await userEvent.click(finish);
    await waitFor(() => expect(completeRepairOrder).toHaveBeenCalledWith('ro1', true));
    expect(await screen.findByRole('heading', { name: 'Mes ordres de réparation' })).toBeInTheDocument();
  });

  it('travaux terminés : ce qu’il reste à compléter est listé, le bouton attend', async () => {
    vi.mocked(fetchMyRepairOrders).mockResolvedValue([]);
    setup('/atelier/or/ro1', {
      order: order({ status: 'in_progress' }),
      lines: [line({}), line({ id: 'l2', kind: 'planned', description: 'Remplacement plaquettes' })],
      inspection: { pneus: { avant_etat: 'HS' }, controles: { hayon: 'HS' } },
      photos: ['Extincteur 1 kg cabine'],
    });

    const blockers = await screen.findByRole('status', { name: 'À compléter avant de terminer' });
    expect(
      within(blockers)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Temps estimé manquant : 1 tâche des travaux effectués',
      'Temps estimé manquant : 1 tâche à prévoir',
      'Taille des pneus avant obligatoire (HS)',
      'Photo du contrôle technique obligatoire',
      'Photo de l’étiquette contrôle hayon obligatoire (HS)',
    ]);
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Devis nécessaire ?' })).getByRole('button', { name: 'NON' }),
    );
    expect(screen.getByRole('button', { name: /Travaux terminés/ })).toBeDisabled();

    // Signalé à l'endroit à corriger
    expect(screen.getByRole('textbox', { name: 'Taille pneus avant' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByText('Taille obligatoire : pneus à HS.')).toBeInTheDocument();
    expect(screen.getByText('Étiquette HS : photo obligatoire avant de terminer l’OR.')).toBeInTheDocument();
    // Photo de l'étiquette : simple icône, sur la ligne OK / HS (angles morts compris)
    for (const label of ['Étiquettes angles morts', 'Étiquette contrôle hayon', 'Extincteur 6 kg camion']) {
      expect(
        screen.getByRole('button', { name: new RegExp(`^Photo de l’étiquette « ${label} »`) }),
      ).toHaveTextContent('');
    }
    expect(
      screen.getByRole('button', { name: 'Photo de l’étiquette « Extincteur 1 kg cabine » (déjà prise)' }),
    ).toBeInTheDocument();
    // 0,5 h proposé dans la liste des temps
    expect(screen.getAllByRole('option', { name: '0,5 h' }).length).toBeGreaterThan(0);
  });

  it('pièces prévues par le bureau : état de commande, sans prix ni édition', async () => {
    setup('/atelier/or/ro1', {
      order: order(),
      lines: [
        line({
          id: 'p1',
          line_type: 'part',
          description: 'Plaquettes avant',
          unit_price: 138,
          order_status: 'received',
        }),
      ],
    });
    const parts = (await screen.findByRole('heading', { name: 'Pièces' })).closest<HTMLElement>(
      '[data-slot="card"]',
    )!;
    expect(within(parts).getByText('Plaquettes avant')).toBeInTheDocument();
    expect(within(parts).getByText('Reçue')).toBeInTheDocument();
    expect(within(parts).queryByText(/138/)).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Description de la tâche' })).toBeNull();
  });

  it('renouvellement du hayon : nouvelle étiquette obligatoire, date vérifiée puis enregistrée', async () => {
    vi.mocked(addPhoto).mockResolvedValue('f-hayon');
    vi.mocked(recordRenewal).mockResolvedValue();
    setup('/atelier/or/ro1', {
      order: order({ status: 'in_progress', requested_work: '- Contrôle hayon\n- Freins avant' }),
      tailgateDue: '2026-11-01',
      // Réparation à prévoir : pour plus tard, pas un renouvellement sur cet OR
      lines: [line({ kind: 'planned', description: 'Contrôle technique', estimated_hours: 0.5 })],
    });

    const group = await screen.findByRole('group', { name: 'À renouveler sur cet OR' });
    expect(within(group).getByText('Contrôle hayon')).toBeInTheDocument();
    expect(within(group).queryByText('Contrôle technique')).toBeNull();
    expect(within(group).getByText('Photo de la nouvelle étiquette obligatoire')).toBeInTheDocument();
    const blockers = await screen.findByRole('status', { name: 'À compléter avant de terminer' });
    expect(blockers).toHaveTextContent('Photo de la nouvelle étiquette obligatoire : contrôle hayon');

    await userEvent.click(
      within(group).getByRole('button', {
        name: 'Importer la nouvelle étiquette (photo ou PDF) : Contrôle hayon',
      }),
    );
    const pdf = new File(['%PDF-1.7'], 'hayon.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByTestId('photo-document'), pdf);
    await waitFor(() =>
      expect(addPhoto).toHaveBeenCalledWith('ro1', pdf, 'Nouvelle étiquette contrôle hayon'),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle étiquette : contrôle hayon' });
    expect(await within(dialog).findByText('Avant : 11/2026')).toBeInTheDocument();
    const [month, year] = within(dialog).getAllByRole('combobox');
    await userEvent.selectOptions(month!, '11');
    await userEvent.selectOptions(year!, '2026');
    // Même mois que l'ancienne étiquette : avertissement
    expect(within(dialog).getByRole('alert')).toHaveTextContent('c’est bien la nouvelle étiquette ?');
    await userEvent.selectOptions(month!, '05');
    await userEvent.selectOptions(year!, '2027');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByText('Après : 05/2027')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valider' }));
    await waitFor(() =>
      expect(recordRenewal).toHaveBeenCalledWith({
        repairOrderId: 'ro1',
        kind: 'tailgate',
        newDue: '2027-05-01',
        fileId: 'f-hayon',
      }),
    );
  });

  it('renouvellement enregistré : en vert, plus de blocage', async () => {
    vi.mocked(fetchMyRepairOrders).mockResolvedValue([]);
    vi.mocked(fetchRenewals).mockResolvedValueOnce([
      {
        id: 'r1',
        kind: 'extinguisher',
        previous_due: null,
        new_due: '2027-11-01',
        file_id: 'f1',
        created_at: '2026-11-24T10:00:00Z',
      },
    ]);
    setup('/atelier/or/ro1', {
      order: order({ status: 'in_progress', requested_work: 'Contrôle des extincteurs' }),
    });
    const group = await screen.findByRole('group', { name: 'À renouveler sur cet OR' });
    expect(await within(group).findByText('Renouvelé : prochain 11/2027')).toBeInTheDocument();
    expect(screen.queryByText(/Photo de la nouvelle étiquette obligatoire/)).toBeNull();
  });

  it('OR terminé : consultation seulement', async () => {
    setup('/atelier/or/ro1', { order: order({ status: 'work_done' }), lines: [line({})] });
    expect(await screen.findByText('Cet OR est terminé : consultation seulement.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Démarrer le badgeage/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Travaux terminés/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ajouter une tâche/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Description de la tâche' })).toBeDisabled();
  });
});
