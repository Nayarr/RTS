import { supabase } from '@/lib/supabase';
import { marginPercent } from '@/lib/margin';
import type { Tables, TablesInsert, TablesUpdate } from '@/types/database';

export type Consumable = Tables<'consumables'>;
export type Part = Tables<'parts'> & { supplier_name: string | null };

const FK_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';

// ---------------------------------------------------------------- Consommables

export async function fetchConsumables(): Promise<Consumable[]> {
  const { data, error } = await supabase.from('consumables').select('*').eq('is_active', true).order('name');
  if (error) throw error;
  return data;
}

export type ConsumableCategory = 'fluid' | 'other';

export interface ConsumableInput {
  name: string;
  unit: string;
  sale_price: number;
  purchase_price: number;
  alert_threshold: number | null;
  category: ConsumableCategory;
}

/** Groupes proposés au mécano sur son OR. */
export const CONSUMABLE_CATEGORIES: Record<ConsumableCategory, string> = {
  fluid: 'Fluides',
  other: 'Ampoules et divers',
};

/** Modification rapide depuis les Réglages (nom, unité, prix, groupe, proposé ou non au mécano). */
export async function updateConsumable(
  id: string,
  patch: Partial<Pick<Consumable, 'name' | 'unit' | 'sale_price' | 'category' | 'workshop_visible'>>,
) {
  const { data, error } = await supabase.from('consumables').update(patch).eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Modification réservée à la direction');
}

/** Création (avec stock de départ, tracé comme un inventaire) ou modification. */
export async function saveConsumable(id: string | null, input: ConsumableInput, initialStock: number | null) {
  if (id) {
    const { data, error } = await supabase.from('consumables').update(input).eq('id', id).select('id');
    if (error) throw error;
    if (!data.length) throw new Error('Modification réservée à la direction');
    return;
  }
  const { data, error } = await supabase.from('consumables').insert(input).select('id').single();
  if (error) throw error;
  if (initialStock) await setConsumableStock(data.id, initialStock, 'Stock de départ');
}

export async function restockConsumable(id: string, quantity: number, note: string | null) {
  const { error } = await supabase
    .from('consumable_movements')
    .insert({ consumable_id: id, quantity, reason: 'restock', note });
  if (error) throw error;
}

export async function setConsumableStock(id: string, quantity: number, note: string | null) {
  const { error } = await supabase.rpc('set_consumable_stock', {
    p_consumable_id: id,
    p_quantity: quantity,
    p_note: note ?? undefined,
  });
  if (error) throw error;
}

/**
 * Retire un consommable du catalogue. S'il a déjà servi sur un OR, il est archivé
 * (les OR et factures gardent la référence).
 */
export async function removeConsumable(id: string): Promise<'deleted' | 'archived'> {
  const { data, error } = await supabase.from('consumables').delete().eq('id', id).select('id');
  if (!error) {
    if (!data.length) throw new Error('Suppression réservée à la direction');
    return 'deleted';
  }
  if (error.code !== FK_VIOLATION) throw error;
  const archived = await supabase.from('consumables').update({ is_active: false }).eq('id', id);
  if (archived.error) throw archived.error;
  return 'archived';
}

// ---------------------------------------------------------------- Pièces

/** Pièces de la base : une référence trouvée propose aussi ses équivalentes (même réf. constructeur). */
export async function fetchParts(search: string): Promise<Part[]> {
  const { data, error } = await supabase
    .rpc('search_parts', { p_term: search })
    .select('*, supplier:suppliers(name)');
  if (error) throw error;
  return data.map(({ supplier, ...part }) => ({ ...part, supplier_name: supplier?.name ?? null }));
}

/** Fiche d'une pièce (avec son fournisseur). */
export async function fetchPart(id: string): Promise<Part | null> {
  const { data, error } = await supabase
    .from('parts')
    .select('*, supplier:suppliers(name)')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { supplier, ...part } = data;
  return { ...part, supplier_name: supplier?.name ?? null };
}

/** Fournisseur saisi par son nom : retrouvé ou créé. */
export async function ensureSupplier(name: string): Promise<string | null> {
  if (!name.trim()) return null;
  const { data, error } = await supabase.rpc('ensure_supplier', { p_name: name });
  if (error) throw error;
  return data;
}

/** Nom d'un fournisseur (ligne de devis ou de facture : seul son identifiant est gardé). */
export async function fetchSupplierName(id: string): Promise<string> {
  const { data, error } = await supabase.from('suppliers').select('name').eq('id', id).maybeSingle();
  if (error) throw error;
  return data?.name ?? '';
}

export type PartInput = Omit<TablesInsert<'parts'>, 'supplier_id'> & { supplier_name: string };
type PartUpdate = Omit<TablesUpdate<'parts'>, 'supplier_id'> & { supplier_name: string };

/**
 * Enregistre la pièce dans la base (création ou mise à jour) et renvoie son identifiant.
 * Vendue sous son prix d'achat : la base n'accepte pas de marge négative, le prix saisi est gardé sans marge.
 */
export async function savePart(
  id: string | null,
  { supplier_name, ...input }: PartInput | PartUpdate,
): Promise<string> {
  const row = {
    ...input,
    ...((input.margin_value ?? 0) < 0 ? { margin_value: null } : {}),
    supplier_id: await ensureSupplier(supplier_name),
  };
  const { data, error } = id
    ? await supabase.from('parts').update(row).eq('id', id).select('id')
    : await supabase
        .from('parts')
        .insert(row as TablesInsert<'parts'>)
        .select('id');
  if (error) throw error;
  const saved = data[0];
  if (!saved) throw new Error('Base de pièces modifiable par le bureau seulement');
  return saved.id;
}

export interface CatalogPartOptions {
  /** Pièce déjà choisie (reprise de la base) : ses nouvelles références y sont ajoutées. */
  partId?: string | null;
  /** Prix de vente saisi gardé sur une pièce existante (case « Enregistrer … comme prix de vente »). */
  saveSalePrice?: boolean;
}

/**
 * Pièce ajoutée à un devis, une facture ou un OR, retrouvée dans la base par l'une de ses références
 * (constructeur ou de marque, sans casse ni séparateurs) : jamais de doublon pour une autre désignation,
 * marque ou un autre fournisseur. Rien de connu : nouvelle pièce, enregistrée avec tout ce qui est saisi.
 * Pièce existante : ses nouvelles références sont apprises, son dernier prix d'achat et fournisseur
 * mis à jour ; sa désignation et son prix de vente sont gardés (sauf saveSalePrice).
 */
export async function saveCatalogPart(
  input: PartInput,
  { partId = null, saveSalePrice = false }: CatalogPartOptions = {},
): Promise<string> {
  const { data, error } = await supabase.rpc('resolve_part', {
    p_designation: input.designation,
    p_oem_ref: input.oem_ref ?? '',
    p_brand: input.brand ?? '',
    p_manufacturer_ref: input.manufacturer_ref ?? '',
    ...(partId ? { p_part_id: partId } : {}),
  });
  if (error) throw error;
  const resolved = data[0];
  if (!resolved) throw new Error('Base de pièces modifiable par le bureau seulement');
  if (resolved.created) return savePart(resolved.part_id, { ...input, is_active: true });
  // La désignation et les références de la pièce sont gardées
  return savePart(resolved.part_id, {
    supplier_name: input.supplier_name,
    purchase_price: input.purchase_price,
    is_active: true,
    ...(input.shipping_cost !== undefined ? { shipping_cost: input.shipping_cost } : {}),
    ...(input.vehicle_ref ? { vehicle_ref: input.vehicle_ref } : {}),
    ...(saveSalePrice
      ? { sale_price: input.sale_price, margin_kind: input.margin_kind, margin_value: input.margin_value }
      : {}),
  });
}

// ---------------------------------------------------------------- Références et fusion

/** Référence d'une pièce : constructeur (kind 'oem') ou d'une marque (kind 'brand'). */
export type PartReference = Tables<'part_references'>;

export async function fetchPartReferences(): Promise<PartReference[]> {
  const { data, error } = await supabase
    .from('part_references')
    .select('*')
    .order('kind', { ascending: false })
    .order('created_at')
    .limit(20000);
  if (error) throw error;
  return data;
}

/** Marque vide : référence constructeur ; sinon référence de cette marque. */
export async function addPartReference(partId: string, ref: string, brand: string) {
  const { error } = await supabase.rpc('add_part_reference', {
    p_part_id: partId,
    p_ref: ref,
    ...(brand.trim() ? { p_brand: brand } : {}),
  });
  if (error) throw error;
}

export async function removePartReference(referenceId: string) {
  const { error } = await supabase.rpc('remove_part_reference', { p_reference_id: referenceId });
  if (error) throw error;
}

/** Fusion (direction) : références et achats de la source passent sur la pièce gardée. */
export async function mergeParts(sourceId: string, keptId: string) {
  const { error } = await supabase.rpc('merge_parts', { p_source: sourceId, p_kept: keptId });
  if (error) throw error;
}

/** Nombre d'achats par pièce (pièces posées sur les OR). */
export async function fetchPurchaseCounts(partIds: string[]): Promise<Record<string, number>> {
  if (!partIds.length) return {};
  const { data, error } = await supabase.from('part_purchases').select('part_id').in('part_id', partIds);
  if (error) throw error;
  const counts: Record<string, number> = {};
  for (const { part_id } of data) counts[part_id] = (counts[part_id] ?? 0) + 1;
  return counts;
}

// ---------------------------------------------------------------- Achats

/** Chiffres des achats d'une pièce : dernier achat, plus bas, alerte de hausse. */
export type PartFigures = Tables<'v_part_figures'> & { part_id: string };

export async function fetchPartFigures(): Promise<PartFigures[]> {
  const { data, error } = await supabase.from('v_part_figures').select('*').limit(5000);
  if (error) throw error;
  return data as PartFigures[];
}

/** Achat d'une pièce : pièce posée sur un OR, avec son fournisseur, sa marque, sa référence et son prix. */
export type PartPurchase = Tables<'v_part_purchases'> & {
  id: string;
  purchased_on: string;
  unit_price: number;
};

export async function fetchPartPurchases(partId: string): Promise<PartPurchase[]> {
  const { data, error } = await supabase
    .from('v_part_purchases')
    .select('*')
    .eq('part_id', partId)
    .order('purchased_on', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data as PartPurchase[];
}

/** Prix de vente gardé sur la pièce (modifiable depuis sa fiche). */
export async function savePartSalePrice(
  partId: string,
  salePrice: number | null,
  purchasePrice: number | null,
) {
  const margin = marginPercent(purchasePrice, salePrice);
  const { data, error } = await supabase
    .from('parts')
    .update({
      sale_price: salePrice,
      margin_kind: 'percent',
      margin_value: margin !== null && margin >= 0 ? margin : null,
    })
    .eq('id', partId)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Base de pièces modifiable par le bureau seulement');
}

/** Pièce de la base avec ses chiffres (factures émises) : utilisations, ventes, marge. */
export type PartStats = Tables<'v_part_stats'> & { id: string; designation: string };

export async function fetchPartStats(): Promise<PartStats[]> {
  const { data, error } = await supabase
    .from('v_part_stats')
    .select('*')
    .order('quantity_sold', { ascending: false })
    .order('designation')
    .limit(1000);
  if (error) throw error;
  return data as PartStats[];
}

export async function deletePart(id: string) {
  const { data, error } = await supabase.from('parts').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Suppression réservée à la direction');
}

// ---------------------------------------------------------------- Forfaits

export type ServicePackage = Tables<'service_packages'>;

export async function fetchPackages(): Promise<ServicePackage[]> {
  const { data, error } = await supabase
    .from('service_packages')
    .select('*')
    .eq('is_active', true)
    .order('name');
  if (error) throw error;
  return data;
}

export type PackageInput = Pick<
  TablesInsert<'service_packages'>,
  'name' | 'category' | 'standard_hours' | 'price' | 'details' | 'keywords' | 'trigger_fields' | 'quote_only'
>;

export async function savePackage(id: string | null, input: PackageInput) {
  const { data, error } = id
    ? await supabase.from('service_packages').update(input).eq('id', id).select('id')
    : await supabase.from('service_packages').insert(input).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Forfaits modifiables par la direction seulement');
}

/** Retire un forfait : archivé, pour que les OR, devis et factures qui l'utilisent gardent leur lien. */
export async function removePackage(id: string) {
  const { data, error } = await supabase
    .from('service_packages')
    .update({ is_active: false })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Suppression réservée à la direction');
}

// ---------------------------------------------------------------- Lignes « Divers »

export type MiscLineRow = Tables<'misc_lines'>;
export type MiscLine = MiscLineRow & {
  /** Prix HT proposé sur le document : celui des Réglages pour « Fournitures et recyclage », null : à saisir. */
  default_price: number | null;
};

/** Toutes les lignes, dans l'ordre choisi (les inactives comprises, pour les Réglages). */
export async function fetchMiscLines(): Promise<MiscLine[]> {
  const [lines, company] = await Promise.all([
    supabase.from('misc_lines').select('*').order('position').order('created_at'),
    supabase.from('company_settings').select('supplies_fee_ht').single(),
  ]);
  if (lines.error) throw lines.error;
  if (company.error) throw company.error;
  // Montant vide ou à 0 : pas de ligne automatique, le prix se saisit sur le document
  const suppliesFee = company.data.supplies_fee_ht || null;
  return lines.data.map((line) => ({
    ...line,
    default_price: line.is_supplies ? suppliesFee : line.unit_price,
  }));
}

export type MiscLineInput = Pick<MiscLineRow, 'label' | 'unit_price' | 'quantity'>;

function throwMiscLineError(error: { code: string }): never {
  if (error.code === UNIQUE_VIOLATION) {
    throw new Error('Ce libellé est déjà dans la liste (la ligne est peut-être désactivée)');
  }
  throw error as unknown as Error;
}

/** Nouvelle ligne, en dernier. */
export async function createMiscLine(input: MiscLineInput) {
  const { error } = await supabase.from('misc_lines').insert(input);
  if (error) throwMiscLineError(error);
}

/**
 * Modification ou (dés)activation. « Fournitures et recyclage » (`is_supplies`) : seulement la quantité et
 * l'activation, son prix se change dans Réglages › Facturation.
 */
export async function updateMiscLine(id: string, patch: Partial<MiscLineInput & { is_active: boolean }>) {
  const { data, error } = await supabase.from('misc_lines').update(patch).eq('id', id).select('id');
  if (error) throwMiscLineError(error);
  if (!data.length) throw new Error('Modification réservée à la direction');
}

/** Les documents gardent leur copie de la ligne : rien à archiver. */
export async function deleteMiscLine(id: string) {
  const { data, error } = await supabase.from('misc_lines').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Cette ligne ne se supprime pas : désactive-la');
}

/** Nouvel ordre, après un glisser-déposer. */
export async function reorderMiscLines(lineIds: string[]) {
  const { error } = await supabase.rpc('reorder_misc_lines', { p_line_ids: lineIds });
  if (error) throw error;
}
