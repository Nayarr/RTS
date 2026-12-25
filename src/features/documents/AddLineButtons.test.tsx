import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { fetchParts, savePartSalePrice, type Part } from '@/features/catalogs/api';
import type * as CatalogApi from '@/features/catalogs/api';
import { renderRoutes } from '@/test/render';
import { AddLineButtons } from './AddLineButtons';
import { LineRow, TotalsList } from './LineRow';
import { computeTotals, offeredTotal, type EditableLine } from './lines';

vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogApi>()),
  fetchMiscLines: vi.fn().mockResolvedValue([]),
  fetchParts: vi.fn(),
  fetchPartReferences: vi.fn().mockResolvedValue([]),
  fetchPartFigures: vi.fn().mockResolvedValue([]),
  savePartSalePrice: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('./hooks', () => ({
  useServicePackages: () => ({ data: [], isSuccess: true }),
  useLaborRates: () => ({ data: laborRates }),
}));

// Taux des réglages (seed)
const { laborRates } = vi.hoisted(() => ({
  laborRates: [
    ['r1', 'pl', 'PL', 90, 1],
    ['r2', 'vul', 'VUL', 75, 2],
    ['r3', 'remorque', 'Remorque', 90, 3],
    ['r4', 'tolerie', 'Tôlerie/Carrosserie', 80, 4],
    // Type ajouté par la direction (sans catégorie)
    ['r5', null, 'Électricité', 95, 100],
  ].map(([id, category, label, hourly_rate, sort_order]) => ({
    id,
    category,
    label,
    labor_line_label: `MO ${String(label)}`,
    hourly_rate,
    sort_order,
    updated_at: '',
  })),
}));

const basePart: Part = {
  id: 'p1',
  designation: 'Plaquettes de frein avant',
  brand: 'Knorr-Bremse',
  manufacturer_ref: 'K-1137',
  oem_ref: null,
  oem_key: null,
  manufacturer_key: null,
  merged_into_id: null,
  vehicle_ref: 'Volvo FH 500',
  supplier_id: null,
  supplier_name: null,
  purchase_price: 100,
  shipping_cost: 10,
  margin_kind: 'percent',
  margin_value: 25,
  sale_price: 137.5,
  is_active: true,
  is_tire: false,
  legacy_id: null,
  created_at: '2026-10-01T08:00:00Z',
  updated_at: '2026-10-01T08:00:00Z',
};

const renderButtons = (onAdd = vi.fn().mockResolvedValue(undefined)) => {
  renderRoutes([
    { path: '/', element: <AddLineButtons vehicleType="pl" laborRate={90} lines={[]} onAdd={onAdd} /> },
  ]);
  return onAdd;
};

describe('ajout d’une pièce', () => {
  it('saisie directe : marge liée au prix de vente, total de la ligne, pièce créée seulement sur un OR', async () => {
    vi.mocked(fetchParts).mockResolvedValue([]);
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une pièce' });
    await userEvent.type(within(dialog).getByLabelText('Désignation'), 'Disque de frein');
    await userEvent.type(within(dialog).getByLabelText('Réf. fabricant'), 'DF-22');
    // Réf. constructeur saisie comme dans l'OR
    await userEvent.type(within(dialog).getByLabelText('Réf. constructeur'), '21 456 789');
    await userEvent.type(within(dialog).getByLabelText('Prix d’achat HT (€)'), '80');
    await userEvent.type(within(dialog).getByLabelText('Frais de port HT (€)'), '5');
    // Marge saisie : prix de vente recalculé (sur le prix d'achat seul)
    await userEvent.type(within(dialog).getByLabelText('Marge (%)'), '20');
    expect(within(dialog).getByLabelText('Prix de vente HT (€)')).toHaveValue('96');
    // Prix de vente changé : marge recalculée
    const sale = within(dialog).getByLabelText('Prix de vente HT (€)');
    await userEvent.clear(sale);
    await userEvent.type(sale, '100');
    expect(within(dialog).getByLabelText('Marge (%)')).toHaveValue('25');
    const quantity = within(dialog).getByLabelText('Quantité');
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '2');
    expect(within(dialog).getByLabelText('Total HT de la ligne')).toHaveTextContent('200,00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter la pièce' }));

    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    expect(savePartSalePrice).not.toHaveBeenCalled();
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        line_type: 'part',
        description: 'Disque de frein',
        unit_price: 100,
        quantity: 2,
        purchase_price: 80,
        shipping_cost: 10,
        manufacturer_ref: 'DF-22',
        oem_ref: '21 456 789',
        part_id: null,
      }),
    );
  });

  it('pièce proposée par la base : fenêtre remplie, modèle modifiable avant l’ajout', async () => {
    vi.mocked(fetchParts).mockResolvedValue([basePart]);
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une pièce' });
    await userEvent.type(within(dialog).getByLabelText('Désignation'), 'plaq');
    const suggestions = await within(dialog).findByRole('list', { name: 'Pièces de la base' });
    await userEvent.click(within(suggestions).getByRole('button', { name: /Plaquettes de frein avant/ }));
    expect(within(dialog).getByLabelText('Référence véhicule')).toHaveValue('Volvo FH 500');
    expect(within(dialog).getByLabelText('Prix de vente HT (€)')).toHaveValue('137,5');
    expect(within(dialog).getByLabelText('Marge (%)')).toHaveValue('37,5');
    // Autre marque : la ligne reste sur la même pièce (jamais de doublon)
    const brand = within(dialog).getByLabelText('Marque');
    await userEvent.clear(brand);
    await userEvent.type(brand, 'Textar');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter la pièce' }));
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ part_id: 'p1', brand: 'Textar' })),
    );
  });

  it('liste des pièces de la base fermée par un clic ailleurs, rouverte à la saisie', async () => {
    vi.mocked(fetchParts).mockResolvedValue([basePart]);
    renderButtons();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une pièce' });
    const designation = within(dialog).getByLabelText('Désignation');
    await userEvent.type(designation, 'plaq');
    expect(await within(dialog).findByRole('list', { name: 'Pièces de la base' })).toBeInTheDocument();

    // Clic sur un autre champ : la liste se ferme pour laisser la place
    await userEvent.click(within(dialog).getByLabelText('Quantité'));
    expect(within(dialog).queryByRole('list', { name: 'Pièces de la base' })).toBeNull();

    // La saisie de la désignation reprend : la liste revient
    await userEvent.type(designation, 'u');
    expect(await within(dialog).findByRole('list', { name: 'Pièces de la base' })).toBeInTheDocument();
  });

  it('liste des pièces de la base gardée au simple contact, fermée quand un autre champ prend le focus', async () => {
    vi.mocked(fetchParts).mockResolvedValue([basePart]);
    renderButtons();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une pièce' });
    await userEvent.type(within(dialog).getByLabelText('Désignation'), 'plaq');
    expect(await within(dialog).findByRole('list', { name: 'Pièces de la base' })).toBeInTheDocument();

    // Doigt posé sur un champ : la liste reste tant que le champ touché n'est pas choisi
    fireEvent.pointerDown(within(dialog).getByLabelText('Réf. fabricant'));
    expect(within(dialog).getByRole('list', { name: 'Pièces de la base' })).toBeInTheDocument();

    // Le champ prend le focus : la liste se ferme, la saisie va bien dans ce champ
    act(() => within(dialog).getByLabelText('Réf. fabricant').focus());
    expect(within(dialog).queryByRole('list', { name: 'Pièces de la base' })).toBeNull();
    await userEvent.type(within(dialog).getByLabelText('Réf. fabricant'), 'K-1137');
    expect(within(dialog).getByLabelText('Réf. fabricant')).toHaveValue('K-1137');
    expect(within(dialog).getByLabelText('Réf. constructeur')).toHaveValue('');
  });

  it('pièce hors de la base sans prix de vente : ajoutée, le prix se complète sur la ligne', async () => {
    vi.mocked(fetchParts).mockResolvedValue([]);
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une pièce' });
    await userEvent.type(within(dialog).getByLabelText('Désignation'), 'Durite spéciale');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter la pièce' }));
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          line_type: 'part',
          description: 'Durite spéciale',
          unit_price: null,
          part_id: null,
        }),
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'Ajouter une pièce' })).toBeNull();
  });

  it('refus de la base : sa raison est affichée, la fenêtre reste ouverte', async () => {
    vi.mocked(fetchParts).mockResolvedValue([basePart]);
    // Erreur de la base : un objet avec un message, pas une Error
    vi.mocked(savePartSalePrice).mockRejectedValue({ code: '42501', message: 'Accès refusé par la base' });
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une pièce' });
    await userEvent.type(within(dialog).getByLabelText('Désignation'), 'plaq');
    const suggestions = await within(dialog).findByRole('list', { name: 'Pièces de la base' });
    await userEvent.click(within(suggestions).getByRole('button', { name: /Plaquettes de frein avant/ }));
    const sale = within(dialog).getByLabelText('Prix de vente HT (€)');
    await userEvent.clear(sale);
    await userEvent.type(sale, '150');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /comme prix de vente de la pièce/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter la pièce' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Accès refusé par la base'));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Ajouter une pièce' })).toBeInTheDocument();
  });
});

describe('geste commercial', () => {
  const line: EditableLine = {
    id: 'l1',
    line_type: 'labor',
    description: 'Contrôle hayon',
    unit_price: 45,
    quantity: 1,
    discount_percent: 0,
    vat_rate: 20,
  };

  it('« Offrir » passe la ligne à 100 % de remise ; la ligne offerte est signalée', async () => {
    const onSave = vi.fn();
    renderRoutes([
      {
        path: '/',
        element: <LineRow line={line} vehicleType="pl" locked={false} onSave={onSave} onDelete={vi.fn()} />,
      },
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Offrir Contrôle hayon' }));
    expect(onSave).toHaveBeenCalledWith({ discount_percent: 100 });
  });

  it('« Dont offert » : valeur des prestations offertes', () => {
    const lines = [line, { ...line, id: 'l2', unit_price: 90, quantity: 2, discount_percent: 100 }];
    expect(offeredTotal(lines)).toBe(180);
    renderRoutes([
      { path: '/', element: <TotalsList totals={computeTotals(lines)} offered={offeredTotal(lines)} /> },
    ]);
    expect(screen.getByLabelText('Totaux')).toHaveTextContent('Dont offert');
  });
});

describe('ajout de main d’œuvre', () => {
  it('taux du véhicule proposé, tôlerie choisie : taux et catégorie de la ligne suivent', async () => {
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: /Ajouter de la main d’œuvre/ }));
    const dialog = screen.getByRole('dialog', { name: 'Main d’œuvre' });
    const choice = within(dialog).getByLabelText('Taux horaire');
    expect(choice).toHaveValue('pl');
    expect(within(dialog).getByLabelText('Taux HT (€/h)')).toHaveValue('90');
    await userEvent.selectOptions(choice, 'tolerie');
    expect(within(dialog).getByLabelText('Taux HT (€/h)')).toHaveValue('80');
    await userEvent.type(within(dialog).getByLabelText('Prestation'), 'Redressage longeron');
    await userEvent.type(within(dialog).getByLabelText('Temps (heures)'), '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith({
        line_type: 'labor',
        description: 'Redressage longeron',
        hours: 3,
        quantity: 3,
        unit_price: 80,
        labor_category: 'tolerie',
      }),
    );
  });

  it('taux du client proposé d’abord, taux modifiable pour la ligne', async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    renderRoutes([
      { path: '/', element: <AddLineButtons vehicleType="vul" laborRate={70} lines={[]} onAdd={onAdd} /> },
    ]);
    await userEvent.click(screen.getByRole('button', { name: /Ajouter de la main d’œuvre/ }));
    const dialog = screen.getByRole('dialog', { name: 'Main d’œuvre' });
    expect(within(dialog).getByLabelText('Taux horaire')).toHaveValue('client');
    const rate = within(dialog).getByLabelText('Taux HT (€/h)');
    expect(rate).toHaveValue('70');
    await userEvent.clear(rate);
    await userEvent.type(rate, '72,5');
    await userEvent.type(within(dialog).getByLabelText('Prestation'), 'Diagnostic');
    await userEvent.type(within(dialog).getByLabelText('Temps (heures)'), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({ unit_price: 72.5, labor_category: 'vul', hours: 1 }),
      ),
    );
  });
});

describe('type de main d’œuvre ajouté par la direction', () => {
  it('proposé à l’ajout : son prix, la catégorie du véhicule sur la ligne', async () => {
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: /Ajouter de la main d’œuvre/ }));
    const dialog = screen.getByRole('dialog', { name: 'Main d’œuvre' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Taux horaire'), 'r5');
    expect(within(dialog).getByLabelText('Taux HT (€/h)')).toHaveValue('95');
    await userEvent.type(within(dialog).getByLabelText('Prestation'), 'Recherche de panne');
    await userEvent.type(within(dialog).getByLabelText('Temps (heures)'), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          unit_price: 95,
          labor_category: 'pl',
          labor_rate_id: 'r5',
          description: 'Recherche de panne',
        }),
      ),
    );
  });

  it('taux de base : pas de type gardé sur la ligne', async () => {
    const onAdd = renderButtons();
    await userEvent.click(screen.getByRole('button', { name: /Ajouter de la main d’œuvre/ }));
    const dialog = screen.getByRole('dialog', { name: 'Main d’œuvre' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Taux horaire'), 'tolerie');
    await userEvent.type(within(dialog).getByLabelText('Prestation'), 'Redressage');
    await userEvent.type(within(dialog).getByLabelText('Temps (heures)'), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ labor_category: 'tolerie', unit_price: 80 }),
    );
    expect(onAdd.mock.calls[0]?.[0]).not.toHaveProperty('labor_rate_id');
  });
});
