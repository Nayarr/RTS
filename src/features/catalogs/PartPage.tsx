import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Pencil, TriangleAlert } from 'lucide-react';
import { PageHeader } from '@/app/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useProfile } from '@/features/auth/useProfile';
import { marginPercent } from '@/lib/margin';
import { decimalText, decimalValue, formatEuro } from '@/lib/numbers';
import { savePartSalePrice } from './api';
import {
  partsKey,
  useCatalogMutation,
  usePart,
  usePartFigures,
  usePartPurchases,
  usePartReferences,
  usePartStats,
} from './hooks';
import { MergePartDialog } from './MergePartDialog';
import { brandRef, frDate, riseAlert, risePercent, shortDate } from './part-figures';
import { buildPieces } from './part-groups';
import { PartRefChips } from './PartRefChips';
import { PartReferenceDialog } from './PartReferenceDialog';
import { PriceChart } from './PriceChart';

const SHOWN_PURCHASES = 5;
const ALL = '';

/** Chiffre de la fiche : libellé, valeur, détail dessous. */
function Tile({ label, value, detail }: { label: string; value: React.ReactNode; detail?: string }) {
  return (
    <li className="card tile">
      <span className="kpi-l">{label}</span>
      <span className="kpi-v text-[22px]!">{value}</span>
      {detail && <span className="muted text-xs">{detail}</span>}
    </li>
  );
}

/** Prix de vente gardé sur la pièce, modifiable ici. */
function SalePrice({
  partId,
  salePrice,
  purchasePrice,
}: {
  partId: string;
  salePrice: number | null;
  purchasePrice: number | null;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(decimalText(salePrice));
  const save = useCatalogMutation(
    partsKey,
    (value: number | null) => savePartSalePrice(partId, value, purchasePrice),
    'Prix de vente enregistré',
  );
  if (!editing) {
    return (
      <span className="row items-baseline gap-2">
        {salePrice === null ? '-' : formatEuro(salePrice)}
        <button
          type="button"
          className="ibtn sm ghost"
          aria-label="Modifier le prix de vente"
          onClick={() => {
            setText(decimalText(salePrice));
            setEditing(true);
          }}
        >
          <Pencil className="i s" />
        </button>
      </span>
    );
  }
  return (
    <form
      className="row gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(decimalValue(text), { onSuccess: () => setEditing(false) });
      }}
    >
      <Input
        aria-label="Prix de vente HT"
        inputMode="decimal"
        className="h-8 w-24 text-base"
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit" size="sm" disabled={save.isPending}>
        OK
      </Button>
    </form>
  );
}

/**
 * Fiche d'une pièce : toutes ses références, ses chiffres d'achat, l'évolution du prix d'achat (une
 * courbe par fournisseur) et ses achats. Le prix de vente reste enregistré sur la pièce et se modifie ici.
 */
export function PartPage() {
  const { partId = '' } = useParams();
  const navigate = useNavigate();
  const part = usePart(partId);
  const purchases = usePartPurchases(partId);
  const figuresList = usePartFigures();
  const references = usePartReferences();
  const stats = usePartStats();
  const isDirection = useProfile().data?.role === 'direction';
  const [addingRef, setAddingRef] = useState(false);
  const [merging, setMerging] = useState(false);
  const [supplier, setSupplier] = useState(ALL);
  const [showAll, setShowAll] = useState(false);

  const figures = figuresList.data?.find((row) => row.part_id === partId);
  const refs = useMemo(
    () => (references.data ?? []).filter((reference) => reference.part_id === partId),
    [references.data, partId],
  );
  const pieces = useMemo(
    () => buildPieces(stats.data ?? [], references.data ?? []),
    [stats.data, references.data],
  );
  const suppliers = useMemo(() => {
    const names = new Map<string, string>();
    for (const purchase of purchases.data ?? []) {
      if (purchase.supplier_id) names.set(purchase.supplier_id, purchase.supplier_name ?? '');
    }
    return [...names];
  }, [purchases.data]);
  const filtered = (purchases.data ?? []).filter(
    (purchase) => supplier === ALL || purchase.supplier_id === supplier,
  );
  const listed = showAll ? filtered : filtered.slice(0, SHOWN_PURCHASES);
  const older = filtered.length - listed.length;

  if (part.isPending) return <p className="text-muted-foreground">Chargement…</p>;
  if (!part.data) return <p className="text-destructive">Pièce introuvable.</p>;
  const piece = part.data;
  const alert = riseAlert(figures);
  const rise = risePercent(figures);
  const margin = marginPercent(figures?.last_price ?? piece.purchase_price, piece.sale_price);
  const source = stats.data?.find((row) => row.id === piece.id);

  return (
    <>
      <PageHeader
        crumbs={[
          { label: 'Stock et catalogues' },
          { label: 'Pièces', to: '/stock/pieces' },
          { label: piece.designation },
        ]}
        back={{ to: '/stock/pieces', label: 'Retour aux pièces' }}
        title={piece.designation}
        actions={
          isDirection &&
          source && (
            <Button variant="outline" onClick={() => setMerging(true)}>
              Fusionner avec…
            </Button>
          )
        }
      />

      <div className="col gap-4">
        <div className="row flex-wrap items-center gap-1.5">
          <PartRefChips references={refs} />
          <button
            type="button"
            className="link cursor-pointer text-[13px]"
            onClick={() => setAddingRef(true)}
          >
            + Ajouter une référence
          </button>
        </div>

        <ul className="grid grid-cols-2 gap-3.5 xl:grid-cols-4" aria-label="Chiffres de la pièce">
          <Tile
            label="Achats"
            value={figures?.purchases_count ?? 0}
            detail={
              figures?.first_purchase_on ? `depuis le ${frDate(figures.first_purchase_on)}` : 'aucun achat'
            }
          />
          <Tile
            label="Plus bas"
            value={figures?.lowest_price === null || !figures ? '-' : formatEuro(figures.lowest_price)}
            detail={
              figures?.lowest_on
                ? [figures.lowest_brand, figures.lowest_supplier_name, shortDate(figures.lowest_on)]
                    .filter(Boolean)
                    .join(' · ')
                : undefined
            }
          />
          <Tile
            label="Dernier achat"
            value={
              <>
                {figures?.last_price === null || !figures ? '-' : formatEuro(figures.last_price)}
                {rise !== null && (
                  <span className="badge s-bad text-xs">▲ +{String(rise).replace('.', ',')} %</span>
                )}
              </>
            }
            detail={
              figures?.last_on
                ? [figures.last_brand, figures.last_supplier_name, shortDate(figures.last_on)]
                    .filter(Boolean)
                    .join(' · ')
                : undefined
            }
          />
          <Tile
            label="Prix de vente HT"
            value={
              <SalePrice
                partId={piece.id}
                salePrice={piece.sale_price}
                purchasePrice={figures?.last_price ?? piece.purchase_price}
              />
            }
            detail={margin === null ? 'modifiable' : `modifiable · marge ${String(Math.round(margin))} %`}
          />
        </ul>

        {alert && (
          <p
            role="alert"
            className="card row items-start gap-2.5 border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <TriangleAlert className="i s mt-0.5 shrink-0 text-destructive" />
            {alert}
          </p>
        )}

        <PriceChart purchases={purchases.data ?? []} />

        <section className="card tbl-wrap" aria-label="Achats">
          <div className="toolbar border-b px-4 py-2.5">
            <h2 className="text-[14px] font-semibold">Achats · {figures?.purchases_count ?? 0}</h2>
            {suppliers.length > 1 && (
              <label className="row items-center gap-1.5 text-[13px]">
                Fournisseur :
                <select
                  className="bg-transparent"
                  value={supplier}
                  onChange={(event) => setSupplier(event.target.value)}
                >
                  <option value={ALL}>tous</option>
                  {suppliers.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {filtered.length === 0 ? (
            <p className="empty">Aucun achat : une pièce posée sur un OR compte comme achat.</p>
          ) : (
            <table className="tbl" aria-label="Achats de la pièce">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Fournisseur</th>
                  <th>Marque · réf.</th>
                  <th>OR</th>
                  <th className="r">Prix unit. HT</th>
                </tr>
              </thead>
              <tbody>
                {listed.map((purchase, index) => {
                  const previous = filtered
                    .slice(index + 1)
                    .find((other) => other.supplier_id === purchase.supplier_id);
                  const up = previous !== undefined && purchase.unit_price > previous.unit_price;
                  return (
                    <tr key={purchase.id}>
                      <td className="num">{frDate(purchase.purchased_on)}</td>
                      <td>{purchase.supplier_name ?? '-'}</td>
                      <td className="num">{brandRef(purchase.brand, purchase.manufacturer_ref) || '-'}</td>
                      <td>
                        <Link className="link num" to={`/or/${purchase.repair_order_id}`}>
                          {[purchase.repair_order_number, purchase.plate].filter(Boolean).join(' · ')}
                        </Link>
                      </td>
                      <td className="r num b">
                        {formatEuro(purchase.unit_price)}
                        {up && <span className="ml-1 text-destructive">▲</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        {older > 0 && (
          <button
            type="button"
            className="link cursor-pointer self-start text-[13px]"
            onClick={() => setShowAll(true)}
          >
            + {older} {older > 1 ? 'achats plus anciens' : 'achat plus ancien'}
          </button>
        )}
      </div>

      {addingRef && (
        <PartReferenceDialog
          partId={piece.id}
          designation={piece.designation}
          onClose={() => setAddingRef(false)}
        />
      )}
      {merging && source && (
        <MergePartDialog
          source={{ part: source, references: refs }}
          pieces={pieces}
          onClose={() => setMerging(false)}
          onMerged={(keptId) => void navigate(`/stock/pieces/${keptId}`, { replace: true })}
        />
      )}
    </>
  );
}
