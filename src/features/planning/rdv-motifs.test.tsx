import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchActiveTechnicians } from '@/features/repair-orders/api';
import type * as RepairOrdersApi from '@/features/repair-orders/api';
import { todayIso } from '@/features/repair-orders/schemas';
import { renderRoutes } from '@/test/render';
import { fetchUpcomingAppointments, saveAppointment, type Appointment } from './api';
import type * as PlanningApi from './api';
import { AppointmentsPage } from './AppointmentsPage';
import { appointmentMotifs, appointmentMotifsInline, appointmentReminderMessage } from './domain';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof PlanningApi>()),
  fetchUpcomingAppointments: vi.fn(),
  saveAppointment: vi.fn(),
  cancelAppointment: vi.fn(),
  confirmAppointmentRequest: vi.fn(),
  markAppointmentReminded: vi.fn(),
  convertAppointment: vi.fn(),
}));
vi.mock('@/features/repair-orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof RepairOrdersApi>()),
  fetchActiveTechnicians: vi.fn(),
  searchClients: vi.fn().mockResolvedValue([]),
  findClientByName: vi.fn().mockResolvedValue({ id: 'c1', name: 'Transports Morel' }),
  findVehicleByPlate: vi.fn().mockResolvedValue(null),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const appointment = (overrides: Partial<Appointment> = {}): Appointment =>
  ({
    id: 'a1',
    status: 'planned',
    client_id: 'c1',
    client_name: 'Transports Morel',
    vehicle_id: 'v1',
    plate: 'GH-482-TK',
    vehicle_type: 'pl',
    scheduled_date: todayIso(),
    start_time: '09:00:00',
    end_time: '11:00:00',
    end_date: null,
    reason: 'Vidange\nContrôle freinage',
    technician_note: 'Clés au bureau',
    technician_id: null,
    technician_name: null,
    reminder_sent_at: null,
    ...overrides,
  }) as Appointment;

const COMPANY = {
  legal_name: 'RAPID TRUCK SERVICE',
  address_line: '19 rue Gaston Monmousseau',
  postal_code: '95190',
  city: 'Goussainville',
  email: 'atelier@rapidtruckservice.fr',
};

beforeEach(() => {
  vi.mocked(fetchActiveTechnicians).mockResolvedValue([]);
  vi.mocked(saveAppointment).mockResolvedValue({} as never);
});

const renderList = () =>
  renderRoutes([{ path: '/rendez-vous', element: <AppointmentsPage /> }], { initialPath: '/rendez-vous' });

describe('rendez-vous : motifs et note pour le technicien', () => {
  it('liste : motifs en puces et note en encadré', async () => {
    vi.mocked(fetchUpcomingAppointments).mockResolvedValue([appointment()]);
    renderList();
    const list = await screen.findByRole('region', { name: 'Rendez-vous à venir' });
    const motifs = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.tagName === 'LI');
    expect(motifs.map((item) => item.textContent)).toEqual(
      expect.arrayContaining(['Vidange', 'Contrôle freinage']),
    );
    expect(within(list).getByLabelText('Note pour le technicien')).toHaveTextContent('Note : Clés au bureau');
  });

  it('ancien rendez-vous à motif unique, sans note : texte simple, pas d’encadré', async () => {
    vi.mocked(fetchUpcomingAppointments).mockResolvedValue([
      appointment({ reason: 'Vidange + freins', technician_note: null }),
    ]);
    renderList();
    const list = await screen.findByRole('region', { name: 'Rendez-vous à venir' });
    expect(list).toHaveTextContent('Vidange + freins');
    expect(within(list).queryByLabelText('Note pour le technicien')).toBeNull();
  });

  it('fenêtre : motifs repris un par champ, motif retiré, note modifiée, enregistrés', async () => {
    vi.mocked(fetchUpcomingAppointments).mockResolvedValue([appointment()]);
    renderList();
    const list = await screen.findByRole('region', { name: 'Rendez-vous à venir' });
    await userEvent.click(within(list).getByRole('button', { name: /GH-482-TK/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Rendez-vous' });
    expect(within(dialog).getByLabelText('Motifs du rendez-vous')).toHaveValue('Vidange');
    expect(within(dialog).getByLabelText('Motif 2')).toHaveValue('Contrôle freinage');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retirer le motif 1' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter un motif' }));
    await userEvent.type(within(dialog).getByLabelText('Motif 2'), 'Pneus');
    const note = within(dialog).getByLabelText('Note pour le technicien');
    await userEvent.clear(note);
    await userEvent.type(note, '  Client attend sur place ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(saveAppointment).toHaveBeenCalledWith(
        'a1',
        expect.objectContaining({
          reason: 'Contrôle freinage\nPneus',
          technician_note: 'Client attend sur place',
        }),
        expect.any(String),
      ),
    );
  });

  it('fenêtre : motif vide et note vide envoyés sans motif ni note', async () => {
    vi.mocked(fetchUpcomingAppointments).mockResolvedValue([
      appointment({ reason: '', technician_note: null }),
    ]);
    renderList();
    const list = await screen.findByRole('region', { name: 'Rendez-vous à venir' });
    await userEvent.click(within(list).getByRole('button', { name: /GH-482-TK/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Rendez-vous' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(saveAppointment).toHaveBeenCalledWith(
        'a1',
        expect.objectContaining({ reason: '', technician_note: null }),
        expect.any(String),
      ),
    );
  });

  it('motifs : un par ligne, lignes vides ignorées, résumé sur une ligne', () => {
    expect(appointmentMotifs(' Vidange \n\n Freins\r\n')).toEqual(['Vidange', 'Freins']);
    expect(appointmentMotifs(null)).toEqual([]);
    expect(appointmentMotifsInline('Vidange\nFreins')).toBe('Vidange · Freins');
  });

  it('rappel au client : motifs séparés par des virgules', () => {
    const message = appointmentReminderMessage(
      { scheduled_date: '2026-12-02', start_time: '09:00:00', plate: 'GH-482-TK', reason: 'Vidange\nFreins' },
      COMPANY,
    );
    expect(message.body).toContain('pour le véhicule GH-482-TK (Vidange, Freins).');
    const without = appointmentReminderMessage(
      { scheduled_date: '2026-12-02', start_time: '09:00:00', plate: 'GH-482-TK', reason: ' \n ' },
      COMPANY,
    );
    expect(without.body).toContain('pour le véhicule GH-482-TK.');
  });
});
