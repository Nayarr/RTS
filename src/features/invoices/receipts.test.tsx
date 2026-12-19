import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientReceiptsCard } from '@/features/customers/ClientReceiptsCard';
import { renderRoutes } from '@/test/render';
import { cancelPayment, recordClientReceipt } from './api';
import type * as InvoicesApi from './api';
import { ReceiptDialog } from './ReceiptDialog';
import {
  allocateReceipt,
  groupReceipts,
  payableInvoices,
  summarizeReceipt,
  toggleInvoice,
  type ClientPaymentRow,
  type PayableInvoice,
} from './receipts';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof InvoicesApi>()),
  recordClientReceipt: vi.fn(),
  cancelPayment: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** Cinq factures de 20 000 €, échéances du 1er au 5 décembre. */
const FIVE: PayableInvoice[] = [1, 2, 3, 4, 5].map((n) => ({
  id: `i${n}`,
  number: `F${n}`,
  due_date: `2026-12-0${n}`,
  balance_due: 20000,
}));

describe('répartition d’un règlement', () => {
  it('cinq factures de 20 000 € réglées par 30 000, 30 000, 30 000 et 10 000 €', () => {
    let due = FIVE;
    const history = ['30000', '30 000', '30000,00', '10000'].map((amount) => {
      const parts = allocateReceipt(amount, due);
      const { ready } = summarizeReceipt(amount, parts, due);
      expect(ready).not.toBeNull();
      due = due
        .map((invoice) => ({
          ...invoice,
          balance_due: invoice.balance_due - (ready?.find((p) => p.invoice_id === invoice.id)?.amount ?? 0),
        }))
        .filter((invoice) => invoice.balance_due > 0);
      return parts;
    });
    expect(history).toEqual([
      { i1: '20000', i2: '10000' },
      { i2: '10000', i3: '20000' },
      { i4: '20000', i5: '10000' },
      { i5: '10000' },
    ]);
    expect(due).toEqual([]);
  });

  it('factures à régler : émises, pas soldées, la plus ancienne échéance d’abord', () => {
    const invoice = (id: string, due_date: string, balance_due: number, status = 'issued') => ({
      id,
      number: id,
      status,
      due_date,
      balance_due,
    });
    expect(
      payableInvoices([
        invoice('F3', '2026-12-03', 10),
        invoice('F1', '2026-12-01', 10),
        invoice('F2', '2026-12-02', 0),
        invoice('B', '2026-11-01', 10, 'draft'),
      ]).map(({ id }) => id),
    ).toEqual(['F1', 'F3']);
  });

  it('centimes exacts, sans erreur d’arrondi', () => {
    const invoices = [0.1, 0.2].map((balance_due, n) => ({ ...FIVE[n]!, balance_due }));
    const parts = allocateReceipt('0,30', invoices);
    expect(parts).toEqual({ i1: '0,1', i2: '0,2' });
    expect(summarizeReceipt('0,30', parts, invoices)).toMatchObject({ left: 0, problem: null });
  });

  it('cocher une facture lui donne ce qui reste, la décocher le libère', () => {
    const one = toggleInvoice('30000', {}, FIVE[2]!);
    expect(one).toEqual({ i3: '20000' });
    const two = toggleInvoice('30000', one, FIVE[4]!);
    expect(two).toEqual({ i3: '20000', i5: '10000' });
    expect(toggleInvoice('30000', two, FIVE[2]!)).toEqual({ i5: '10000' });
  });

  it('factures cochées avant le montant : seules elles sont réglées', () => {
    expect(allocateReceipt('30000', FIVE, { i3: '', i4: '', i5: '' })).toEqual({
      i3: '20000',
      i4: '10000',
      i5: '',
    });
  });

  it('refuse : montant pas tout réparti, trop réparti, plus que le dû, plus que la facture, texte', () => {
    const check = (amount: string, parts: Record<string, string>) => summarizeReceipt(amount, parts, FIVE);
    expect(check('30000', { i1: '20000' })).toMatchObject({ left: 10000, ready: null });
    expect(check('30000', { i1: '20000' }).problem).toMatch(/Il reste 10\s000,00\s€ à répartir/);
    expect(check('10000', { i1: '20000' }).problem).toMatch(/10\s000,00\s€ de trop/);
    expect(check('110000', allocateReceipt('110000', FIVE)).problem).toMatch(/ne doit que 100\s000,00\s€/);
    expect(check('30000', { i1: '30000' })).toMatchObject({ ready: null });
    expect(check('30000', { i1: '30000' }).partErrors.i1).toMatch(/Au plus 20\s000,00\s€/);
    expect(check('abc', {}).amountError).not.toBeNull();
    expect(check('10000', { i1: '10000', i2: 'abc' }).ready).toBeNull();
    expect(check('', {})).toMatchObject({ problem: null, outcome: null, ready: null });
  });
});

const row = (id: string, overrides: Partial<ClientPaymentRow>): ClientPaymentRow => ({
  id,
  amount_ttc: 10000,
  method: 'bank_transfer',
  paid_on: '2026-12-05',
  note: null,
  created_at: '2026-12-05T10:00:00Z',
  receipt_id: null,
  reverses_payment_id: null,
  invoice: { id: 'i1', number: 'F1' },
  ...overrides,
});

const ROWS = [
  row('p1', { receipt_id: 'r1', amount_ttc: 20000, note: 'VIR 0512' }),
  row('p2', { receipt_id: 'r1', invoice: { id: 'i2', number: 'F2' } }),
  row('p3', { paid_on: '2026-12-10', amount_ttc: 50, method: 'card' }),
  row('p4', { paid_on: '2026-12-11', amount_ttc: -50, method: 'card', reverses_payment_id: 'p3' }),
];

describe('règlements reçus', () => {
  it('regroupe les parts d’un virement, garde les paiements simples et les annulés', () => {
    expect(groupReceipts(ROWS)).toMatchObject([
      { paymentId: 'p3', amount: 50, cancelled: true, parts: [{ number: 'F1' }] },
      {
        paymentId: 'p1',
        amount: 30000,
        note: 'VIR 0512',
        cancelled: false,
        parts: [
          { number: 'F1', amount: 20000 },
          { number: 'F2', amount: 10000 },
        ],
      },
    ]);
  });

  beforeEach(() => {
    vi.mocked(recordClientReceipt).mockReset().mockResolvedValue();
    vi.mocked(cancelPayment).mockReset().mockResolvedValue();
  });

  const renderCard = (canCancel: boolean) =>
    renderRoutes([
      {
        path: '/',
        element: (
          <ClientReceiptsCard receipts={groupReceipts(ROWS)} canCancel={canCancel} onCollect={undefined} />
        ),
      },
    ]);

  it('annule tout le virement, en disant quelles factures sont touchées', async () => {
    renderCard(true);
    // Un seul bouton : le paiement par carte est déjà annulé
    await userEvent.click(await screen.findByRole('button', { name: /Annuler le règlement de 30\s000,00/ }));
    expect(screen.getAllByText('Annulé')).toHaveLength(1);
    const dialog = screen.getByRole('dialog', { name: /Annuler le règlement de 30\s000,00\s€ \?/ });
    expect(dialog).toHaveTextContent(/F1 de 20\s000,00\s€, F2 de 10\s000,00\s€/);
    await userEvent.type(within(dialog).getByLabelText('Motif (facultatif)'), 'Virement rejeté');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler le règlement' }));
    await waitFor(() => expect(cancelPayment).toHaveBeenCalledWith('p1', 'Virement rejeté'));
  });

  it('pas d’annulation hors de la direction', async () => {
    renderCard(false);
    expect(await screen.findByRole('link', { name: /^F2/ })).toHaveAttribute('href', '/factures/i2');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('fenêtre : la répartition suit le montant, le reste bloque, puis tout est enregistré', async () => {
    const onClose = vi.fn();
    renderRoutes([
      {
        path: '/',
        element: (
          <ReceiptDialog
            clientId="c1"
            clientName="Transports Morel"
            invoices={FIVE}
            defaultMethod="bank_transfer"
            onClose={onClose}
          />
        ),
      },
    ]);
    const save = await screen.findByRole('button', { name: 'Enregistrer le règlement' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Montant reçu (€)'), '30000');
    expect(screen.getByLabelText('Montant réglé sur F1')).toHaveValue('20000');
    expect(screen.getByLabelText('Montant réglé sur F2')).toHaveValue('10000');
    expect(screen.getByRole('status')).toHaveTextContent(/F1 sera soldée\. Il restera 10\s000,00\s€/);

    await userEvent.click(screen.getByRole('checkbox', { name: /^F2/ }));
    expect(screen.getByRole('status')).toHaveTextContent(/Il reste 10\s000,00\s€ à répartir/);
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /^F5/ }));
    await userEvent.type(screen.getByLabelText('Référence (facultatif)'), ' VIR 0512 ');
    await userEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(recordClientReceipt).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({
        amount: 30000,
        method: 'bank_transfer',
        note: 'VIR 0512',
        parts: [
          { invoice_id: 'i1', amount: 20000 },
          { invoice_id: 'i5', amount: 10000 },
        ],
      }),
    );
  });

  it('un montant de facture saisi à la main ne bouge plus quand le montant reçu change', async () => {
    renderRoutes([
      {
        path: '/',
        element: (
          <ReceiptDialog
            clientId="c1"
            clientName="Transports Morel"
            invoices={FIVE}
            defaultMethod="bank_transfer"
            onClose={vi.fn()}
          />
        ),
      },
    ]);
    const amount = await screen.findByLabelText('Montant reçu (€)');
    await userEvent.type(amount, '20000');
    const first = screen.getByLabelText('Montant réglé sur F1');
    await userEvent.clear(first);
    await userEvent.type(first, '5000');
    await userEvent.clear(amount);
    await userEvent.type(amount, '5000');
    expect(first).toHaveValue('5000');
    expect(screen.getByRole('button', { name: 'Enregistrer le règlement' })).toBeEnabled();
  });
});
