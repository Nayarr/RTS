import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import { applyMailActions, fetchMailActions, fetchOpenOrders } from './api';
import { choicesFor, decisionSummary, defaultChecked, moreLabel, type MailAction } from './mail-actions';
import { MailActions } from './MailActions';

vi.mock('./api', () => ({
  fetchMailActions: vi.fn(),
  fetchOpenOrders: vi.fn(),
  applyMailActions: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

let n = 0;
const action = (overrides: Partial<MailAction> = {}): MailAction => ({
  id: `a${++n}`,
  position: n,
  kind: 'deadline',
  status: 'proposed',
  title: 'GH-482-TK · Contrôle technique',
  detail: '14/01/2027 → 14/03/2027',
  note: null,
  payload: {},
  decided_at: null,
  decider: null,
  ...overrides,
});

const setup = () =>
  renderRoutes([{ path: '/', element: <MailActions mailId="m1" readFiles={['parc-morel-2027.xlsx']} /> }]);

describe('Actions proposées par l’agent', () => {
  beforeEach(() => {
    n = 0;
    vi.mocked(fetchOpenOrders).mockResolvedValue([{ id: 'ro1', number: 'OR-2026-0412', plate: 'AB-123-CD' }]);
    vi.mocked(applyMailActions).mockResolvedValue({ applied: 2, failed: 0, dismissed: 1 });
  });

  it('logique : cochées par défaut sauf OR à choisir, récapitulatif, choix envoyés', () => {
    const rows = [
      action(),
      action({ kind: 'part_received', payload: { needs_ro: true } }),
      action({ status: 'blocked' }),
    ];
    expect([...defaultChecked(rows)]).toEqual(['a1']);
    expect(moreLabel(1, 'échéance')).toBe('+ 1 autre échéance');
    expect(moreLabel(4, 'échéance')).toBe('+ 4 autres échéances');
    expect(
      decisionSummary([
        action({ status: 'applied' }),
        action({ status: 'applied' }),
        action({ kind: 'vehicle', status: 'applied' }),
        action({ status: 'dismissed' }),
        action({ status: 'failed' }),
      ]),
    ).toBe('2 échéances · 1 véhicule créé · 1 écartée · 1 non appliquée');
    expect(
      choicesFor(['x', 'y'], { x: { brand: ' ', model: 'R 500' }, y: { brand: '' }, z: { model: 'a' } }),
    ).toEqual({
      x: { model: 'R 500' },
    });
  });

  it('coche, corrige le véhicule, choisit l’OR, puis applique seulement au clic', async () => {
    vi.mocked(fetchMailActions).mockResolvedValue([
      action(),
      action({ title: 'FS-115-LM · Tachygraphe' }),
      action({
        kind: 'vehicle',
        title: 'AB-771-QX · Scania R 450 · poids lourd · 2023',
        detail: 'dans la flotte de Transports Morel',
        payload: { plate: 'AB-771-QX', brand: 'Scania', model: 'R 450', vehicle_type: 'pl', year: 2023 },
      }),
      action({
        kind: 'part_received',
        title: 'Courroie CR-88 x 1',
        detail: 'aucune commande en attente : choisis l’OR',
        payload: { needs_ro: true },
      }),
      action({
        title: 'ZZ-104-KP · Contrôle technique',
        status: 'blocked',
        note: 'Véhicule d’un autre client',
      }),
    ]);
    const user = userEvent.setup();
    setup();
    const card = await screen.findByRole('region', { name: 'Actions proposées par l’agent' });
    expect(within(card).getByText('L’agent propose 4 actions')).toBeInTheDocument();
    expect(within(card).getByRole('group', { name: 'Échéances · 2' })).toBeInTheDocument();
    expect(within(card).getByRole('checkbox', { name: /ZZ-104-KP/ })).toBeDisabled();
    expect(within(card).getByText('véhicule d’un autre client')).toBeInTheDocument();
    // Pièce sans commande : pas cochable tant que l'OR n'est pas choisi
    expect(within(card).getByRole('checkbox', { name: /Courroie/ })).toBeDisabled();
    expect(within(card).getByText('1 à compléter')).toBeInTheDocument();
    expect(applyMailActions).not.toHaveBeenCalled();

    await user.click(within(card).getByRole('checkbox', { name: /FS-115-LM/ }));
    expect(within(card).getByText('1 décochée · 1 à compléter')).toBeInTheDocument();
    await user.clear(within(card).getByLabelText('Modèle'));
    await user.type(within(card).getByLabelText('Modèle'), 'R 500');
    await user.selectOptions(await within(card).findByLabelText('Rattacher à l’OR'), 'ro1');
    expect(within(card).getByRole('checkbox', { name: /Courroie/ })).toBeChecked();

    await user.click(within(card).getByRole('button', { name: 'Appliquer 3 actions' }));
    await waitFor(() =>
      expect(applyMailActions).toHaveBeenCalledWith('m1', ['a1', 'a3', 'a4'], {
        a3: { model: 'R 500' },
        a4: { repair_order_id: 'ro1' },
      }),
    );
  });

  it('« Tout écarter » n’applique rien', async () => {
    vi.mocked(fetchMailActions).mockResolvedValue([action()]);
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Tout écarter' }));
    await waitFor(() => expect(applyMailActions).toHaveBeenCalledWith('m1', [], {}));
  });

  it('après validation : qui, quand, et ce qui n’a pas été appliqué', async () => {
    const at = new Date().toISOString();
    const by = { full_name: 'Rayan' };
    vi.mocked(fetchMailActions).mockResolvedValue([
      action({ status: 'applied', decided_at: at, decider: by }),
      action({
        kind: 'mileage',
        title: 'GH-482-TK · 412 300 km',
        status: 'applied',
        decided_at: at,
        decider: by,
      }),
      action({
        title: 'EK-903-PB · Contrôle hayon',
        status: 'failed',
        note: 'la fiche a déjà une date plus tardive (11/2027)',
        decided_at: at,
        decider: by,
      }),
    ]);
    const user = userEvent.setup();
    setup();
    const card = await screen.findByRole('region', { name: 'Actions de l’agent traitées' });
    expect(within(card).getByText(/^2 actions appliquées par Rayan, aujourd’hui à/)).toBeInTheDocument();
    expect(within(card).getByText('1 échéance · 1 kilométrage · 1 non appliquée')).toBeInTheDocument();
    expect(
      within(card).getByText(
        'EK-903-PB · Contrôle hayon : non appliqué, la fiche a déjà une date plus tardive (11/2027).',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Appliquer/ })).not.toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Voir le détail' }));
    expect(within(card).getByText('GH-482-TK · 412 300 km')).toBeInTheDocument();
  });
});
