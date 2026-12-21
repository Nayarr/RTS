import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import { decideDeadlineUpdates, fetchInboxEmails, fetchInboxWebhookStatus, setMailsHandled } from './api';
import { deadlineUpdateLine, matchesMailFilter, sortMails, type InboxEmail } from './mails';
import { MailsPage } from './MailsPage';

vi.mock('./api', () => ({
  fetchInboxEmails: vi.fn(),
  fetchInboxWebhookStatus: vi.fn(),
  setMailsHandled: vi.fn(),
  decideDeadlineUpdates: vi.fn(),
  fetchMailActions: vi.fn(() => Promise.resolve([])),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mail = (overrides: Partial<InboxEmail> = {}): InboxEmail => ({
  id: 'm1',
  mailbox: 'atelier@rapidtruckservice.fr',
  from_name: 'Jean Moreau',
  from_address: 'jean@transports-moreau.fr',
  subject: 'Devis embrayage AB-123-CD',
  body: 'Bonjour,\nPouvez-vous me faire un devis ?\n<script>alert(1)</script>',
  attachments: [{ filename: 'photo.jpg', content_type: 'image/jpeg' }],
  received_at: '2026-10-08T08:12:00Z',
  triage_status: 'done',
  category: 'devis',
  urgency: 'normale',
  summary: 'Transports Moreau demande un devis embrayage pour AB-123-CD.',
  needs_reply: true,
  handled_at: null,
  deadline_updates: [],
  deadline_updates_status: 'none',
  clients: { name: 'Transports Moreau & Fils' },
  ...overrides,
});

const MAILS = [
  mail(),
  mail({
    id: 'm2',
    from_name: 'Fontaine Livraisons',
    subject: 'Camion en panne',
    summary: 'Camion immobilisé à Cergy, demande un dépannage.',
    urgency: 'urgente',
    category: 'rendez_vous',
    received_at: '2026-10-07T09:00:00Z',
    clients: null,
  }),
  mail({ id: 'm3', subject: 'Promo pneus', category: 'publicite', urgency: 'faible', needs_reply: false }),
  mail({ id: 'm4', subject: 'Facture réglée', handled_at: '2026-10-08T10:00:00Z', needs_reply: false }),
];

const setup = () =>
  renderRoutes([{ path: '/agent-direction/mails', element: <MailsPage /> }], {
    initialPath: '/agent-direction/mails',
  });

describe('Mails reçus', () => {
  beforeEach(() => {
    vi.mocked(fetchInboxEmails).mockResolvedValue(MAILS);
    vi.mocked(setMailsHandled).mockResolvedValue();
    vi.mocked(fetchInboxWebhookStatus).mockResolvedValue({
      id: true,
      received_at: '2026-10-08T08:12:00Z',
      result: 'stored',
      recipients: [],
      domain: 'rapidtruckservice.fr',
    });
  });

  it('liste vide : la raison du dernier mail ignoré est affichée', async () => {
    vi.mocked(fetchInboxEmails).mockResolvedValue([]);
    vi.mocked(fetchInboxWebhookStatus).mockResolvedValue({
      id: true,
      received_at: '2026-10-08T08:12:00Z',
      result: 'not_atelier',
      recipients: ['tri-7f3k@abc.resend.app'],
      domain: 'rapidtruckservice.fr',
    });
    setup();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Dernier mail ignoré : il n’est adressé à aucune boîte @rapidtruckservice.fr (destinataires : tri-7f3k@abc.resend.app)',
    );
  });

  it('aucun appel de Resend : redirecteur et webhook à vérifier', async () => {
    vi.mocked(fetchInboxEmails).mockResolvedValue([]);
    vi.mocked(fetchInboxWebhookStatus).mockResolvedValue(null);
    setup();
    expect(await screen.findByRole('status')).toHaveTextContent(/Aucun mail n’est encore arrivé de Resend/);
  });

  it('filtres : à traiter sans publicité ni mails traités, urgents en premier', () => {
    expect(MAILS.filter((item) => matchesMailFilter(item, 'todo')).map(({ id }) => id)).toEqual(['m1', 'm2']);
    expect(MAILS.filter((item) => matchesMailFilter(item, 'junk')).map(({ id }) => id)).toEqual(['m3']);
    expect(MAILS.filter((item) => matchesMailFilter(item, 'handled')).map(({ id }) => id)).toEqual(['m4']);
    expect(sortMails(MAILS.slice(0, 2), 'todo').map(({ id }) => id)).toEqual(['m2', 'm1']);
    expect(sortMails(MAILS.slice(0, 2), 'all').map(({ id }) => id)).toEqual(['m1', 'm2']);
  });

  it('liste triée : résumé, client reconnu, catégorie, réponse attendue', async () => {
    setup();
    const list = await screen.findByRole('list', { name: 'Mails' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Camion immobilisé à Cergy');
    expect(within(rows[0]!).getByRole('img', { name: 'Urgence : urgent' })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('client : Transports Moreau & Fils');
    expect(rows[1]).toHaveTextContent('Demande de devis');
    expect(rows[1]).toHaveTextContent('Réponse attendue');
    expect(rows[1]).toHaveTextContent('1 pièce jointe');
    expect(screen.getByRole('button', { name: /^À traiter/ })).toHaveTextContent('2');
  });

  it('mail ouvert : texte brut affiché tel quel (aucun code exécuté)', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /^Jean Moreau/ }));
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    // Client reconnu à l’adresse seule : rien ne prouve que le mail vient de lui
    expect(screen.getByText(/expéditeur non vérifié/)).toBeInTheDocument();
    expect(screen.getByText(/reçu sur atelier@rapidtruckservice.fr · /)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Liens et pièces jointes' })).toHaveTextContent('photo.jpg');
  });

  it('mail ouvert : ce que contient chaque pièce jointe lue par le tri', async () => {
    vi.mocked(fetchInboxEmails).mockResolvedValue([
      mail({
        attachments: [
          {
            filename: 'facture-88.pdf',
            content_type: 'application/pdf',
            summary: 'Facture Eurorepar n° 88, 450 € TTC',
          },
          { filename: 'logo.png', content_type: 'image/png' },
        ],
      }),
    ]);
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /^Jean Moreau/ }));
    const files = screen.getByRole('list', { name: 'Pièces jointes lues' });
    expect(within(files).getAllByRole('listitem')).toHaveLength(1);
    expect(files).toHaveTextContent('facture-88.pdfFacture Eurorepar n° 88, 450 € TTC');
    const chips = screen.getByRole('list', { name: 'Liens et pièces jointes' });
    expect(
      within(chips)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual(['facture-88.pdf', 'logo.png']);
  });

  it('pièce jointe lue : détail affiché en cliquant sur son encadré, pièce sans détail non cliquable', async () => {
    vi.mocked(fetchInboxEmails).mockResolvedValue([
      mail({
        attachments: [
          {
            filename: 'commande-4471.pdf',
            content_type: 'application/pdf',
            summary: 'Bon de commande Distri PL n° 4471, 2 pièces',
            detail: ['Réf. 1457429 · Filtre à huile · 2 x 18,50 €', '  ', 'Total HT 179,00 €', 42],
          },
          { filename: 'photo.jpg', content_type: 'image/jpeg', summary: 'Photo du colis reçu', detail: [] },
        ],
      }),
    ]);
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /^Jean Moreau/ }));
    const files = screen.getByRole('list', { name: 'Pièces jointes lues' });
    expect(within(files).getAllByRole('listitem')).toHaveLength(2);
    // Pièce sans détail : pas de bouton
    expect(within(files).queryByRole('button', { name: /photo\.jpg/ })).not.toBeInTheDocument();

    const toggle = within(files).getByRole('button', { name: /commande-4471\.pdf/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('Détail');
    expect(screen.queryByRole('list', { name: 'Contenu de commande-4471.pdf' })).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Masquer');
    const detail = screen.getByRole('list', { name: 'Contenu de commande-4471.pdf' });
    expect(
      within(detail)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Réf. 1457429 · Filtre à huile · 2 x 18,50 €', 'Total HT 179,00 €']);

    await userEvent.click(toggle);
    expect(screen.queryByRole('list', { name: 'Contenu de commande-4471.pdf' })).not.toBeInTheDocument();
  });

  it('mail marqué traité, puis remis à traiter depuis « Traités »', async () => {
    setup();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Marquer traité : Devis embrayage AB-123-CD' }),
    );
    await waitFor(() => expect(setMailsHandled).toHaveBeenCalledWith(['m1'], true));

    await userEvent.click(screen.getByRole('button', { name: /^Traités/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remettre à traiter : Facture réglée' }));
    await waitFor(() => expect(setMailsHandled).toHaveBeenLastCalledWith(['m4'], false));
  });

  it('aucun mail : explique d’où viennent les copies', async () => {
    vi.mocked(fetchInboxEmails).mockResolvedValue([]);
    setup();
    expect(await screen.findByText(/Aucun mail reçu pour l’instant/)).toBeInTheDocument();
  });
});

describe('mail qui confirme un contrôle renouvelé', () => {
  const RENEWAL = mail({
    id: 'm9',
    subject: 'CT fait',
    category: 'administratif',
    needs_reply: false,
    deadline_updates: [
      { vehicle_id: 'v1', plate: 'AB-123-CD', kind: 'ct', date: '2027-10-27', current: '2026-10-28' },
      { vehicle_id: 'v1', plate: 'AB-123-CD', kind: 'tailgate', date: '2027-09-01', current: null },
    ],
    deadline_updates_status: 'proposed',
  });

  it('libellés : date du contrôle technique, mois du hayon, date de la fiche', () => {
    expect(
      deadlineUpdateLine({
        vehicle_id: 'v1',
        plate: 'AB-123-CD',
        kind: 'ct',
        date: '2027-10-27',
        current: '2026-10-28',
      }),
    ).toBe('AB-123-CD : contrôle technique au 27/10/2027 (fiche : 28/10/2026)');
    expect(
      deadlineUpdateLine({
        vehicle_id: 'v1',
        plate: 'AB-123-CD',
        kind: 'tailgate',
        date: '2027-09-01',
        current: null,
      }),
    ).toBe('AB-123-CD : contrôle hayon en 09/2027 (fiche : vide)');
  });

  it('nouvelles dates proposées, fiche mise à jour en un clic', async () => {
    vi.mocked(fetchInboxEmails).mockResolvedValue([RENEWAL]);
    vi.mocked(fetchInboxWebhookStatus).mockResolvedValue(null);
    vi.mocked(decideDeadlineUpdates).mockResolvedValue();
    setup();
    const row = await screen.findByRole('button', { name: /CT fait.*Échéance à mettre à jour/ });
    expect(row).toHaveTextContent('Échéance à mettre à jour');
    await userEvent.click(row);
    const card = screen.getByRole('region', { name: 'Échéances proposées' });
    expect(card).toHaveTextContent('Mettre à jour la fiche du véhicule ?');
    expect(card).toHaveTextContent('AB-123-CD : contrôle technique au 27/10/2027 (fiche : 28/10/2026)');
    await userEvent.click(within(card).getByRole('button', { name: 'Mettre à jour' }));
    await waitFor(() => expect(decideDeadlineUpdates).toHaveBeenCalledWith('m9', true));
  });
});
