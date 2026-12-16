import { describe, expect, it } from 'vitest';
import type { PartReference, PartStats } from './api';
import { buildPieces, hasOem, pieceMatches, refKey } from './part-groups';

const part = (patch: Partial<PartStats>) =>
  ({
    id: 'p',
    designation: 'Filtre à huile',
    oem_ref: null,
    manufacturer_ref: null,
    brand: null,
    vehicle_ref: null,
    supplier_name: null,
    quantity_sold: 0,
    quotes_count: 0,
    revenue_ht: 0,
    margin_ht: 0,
    ...patch,
  }) as PartStats;

const reference = (patch: Partial<PartReference>) =>
  ({ id: patch.ref, kind: 'brand', brand: null, ...patch }) as PartReference;

const filtre = part({ id: 'a', designation: 'Filtre à huile', supplier_name: 'Autodistribution' });
const seule = part({ id: 'c', designation: 'Ampoule H7' });
const refs = [
  reference({ part_id: 'a', kind: 'oem', ref: '5010-477 842' }),
  reference({ part_id: 'a', ref: 'HU 12 140 x', brand: 'Mann' }),
  reference({ part_id: 'a', ref: 'E 340 H', brand: 'Hengst' }),
];

describe('références des pièces', () => {
  it('compare sans casse ni séparateurs', () => {
    expect(refKey('5010-477 842')).toBe(refKey('5010477842'));
    expect(refKey('hu 12.140/x')).toBe('HU12140X');
  });

  it('une ligne par pièce, ses références rattachées', () => {
    const pieces = buildPieces([filtre, seule], refs);
    expect(pieces.map((piece) => piece.references.length)).toEqual([3, 0]);
    expect(pieces.map(hasOem)).toEqual([true, false]);
  });

  it.each(['e340h', 'E 340 H', '5010 477 842', 'hengst', 'autodistribution', 'filtre a huile'])(
    'recherche « %s » : la pièce, par l’une de ses références ou sa fiche',
    (search) => {
      const found = buildPieces([filtre, seule], refs).filter((piece) => pieceMatches(piece, search));
      expect(found.map((piece) => piece.part.id)).toEqual(['a']);
    },
  );
});

describe('recherche par référence avec ou sans espaces', () => {
  const collee = part({ id: 'e', designation: 'Filtre gasoil', manufacturer_ref: 'Rx9767BF' });
  const espacee = part({ id: 'f', designation: 'Filtre à air', oem_ref: 'RX 9767 BF' });
  const enDesignation = part({ id: 'g', designation: 'Joint RX-9767.BF/2 de culasse' });
  const enVehicule = part({ id: 'h', designation: 'Durite', vehicle_ref: 'Renault T 480 / réf. DU 55-12' });
  const autre = part({ id: 'i', designation: 'Filtre gasoil', manufacturer_ref: 'K-77' });
  const all = [collee, espacee, enDesignation, enVehicule, autre];
  const found = (search: string) =>
    buildPieces(all, [])
      .filter((piece) => pieceMatches(piece, search))
      .map((piece) => piece.part.id);

  it.each(['Rx9767 BF', 'Rx9767BF', 'rx-9767.bf', 'RX 9767/BF'])(
    '« %s » trouve la référence, collée ou espacée, et dans la désignation',
    (search) => {
      expect(found(search).sort()).toEqual(['e', 'f', 'g']);
    },
  );

  it('référence dans la référence véhicule', () => {
    expect(found('du5512')).toEqual(['h']);
  });

  it('recherche par nom inchangée', () => {
    expect(found('filtre gasoil').sort()).toEqual(['e', 'i']);
    expect(found('à air')).toEqual(['f']);
    expect(found('egas')).toEqual([]);
  });
});
