import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/app/PageHeader';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Pager, SearchField, TableFooterBar } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { formatEuro } from '@/lib/numbers';
import { usePagination } from '@/lib/use-pagination';
import { cn } from '@/lib/utils';
import { deletePart, type Part, type PartStats } from './api';
import { CatalogTabs } from './CatalogTabs';
import { partsKey, useCatalogMutation, usePartFigures, usePartReferences, usePartStats } from './hooks';
import { PartDialog } from './PartDialog';
import { percentLabel, risePercent, shortDate } from './part-figures';
import { PartRefChips } from './PartRefChips';
import { buildPieces, hasOem, pieceMatches, type PieceRow } from './part-groups';

type Sort = 'used' | 'margin' | 'name';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'used', label: 'Plus utilisées' },
  { value: 'margin', label: 'Meilleure marge' },
  { value: 'name', label: 'A à Z' },
];

const PAGE_SIZE = 25;

/**
 * Base de pièces : une ligne par pièce, c'est-à-dire un groupe d'équivalence (référence constructeur et
 * références de toutes les marques achetées). Badge jaune : pas de référence constructeur.
 */
export function PartsPage() {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('used');
  const [withoutOem, setWithoutOem] = useState(false);
  const stats = usePartStats();
  const references = usePartReferences();
  const figuresList = usePartFigures();
  const [editing, setEditing] = useState<PartStats | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PartStats | null>(null);

  const pieces = useMemo(
    () => buildPieces(stats.data ?? [], references.data ?? []),
    [stats.data, references.data],
  );
  const figuresById = useMemo(
    () => new Map((figuresList.data ?? []).map((row) => [row.part_id, row])),
    [figuresList.data],
  );
  const missingOem = useMemo(() => pieces.filter((piece) => !hasOem(piece)).length, [pieces]);
  const rows = useMemo(() => {
    const by: Record<Sort, (a: PieceRow, b: PieceRow) => number> = {
      used: (a, b) =>
        (b.part.quantity_sold ?? 0) - (a.part.quantity_sold ?? 0) ||
        (b.part.quotes_count ?? 0) - (a.part.quotes_count ?? 0),
      margin: (a, b) => (b.part.margin_ht ?? 0) - (a.part.margin_ht ?? 0),
      name: (a, b) => a.part.designation.localeCompare(b.part.designation, 'fr'),
    };
    return pieces
      .filter((piece) => (!withoutOem || !hasOem(piece)) && pieceMatches(piece, search))
      .sort(by[sort]);
  }, [pieces, search, sort, withoutOem]);
  const pages = usePagination(rows, PAGE_SIZE, `${search}|${sort}|${withoutOem}`);

  const totals = useMemo(() => {
    const all = stats.data ?? [];
    const revenue = all.reduce((sum, part) => sum + (part.revenue_ht ?? 0), 0);
    const margin = all.reduce((sum, part) => sum + (part.margin_ht ?? 0), 0);
    return {
      count: all.length,
      references: references.data?.length ?? 0,
      sold: all.reduce((sum, part) => sum + (part.quantity_sold ?? 0), 0),
      revenue,
      margin,
      rate: revenue > 0 ? Math.round((margin / revenue) * 100) : null,
    };
  }, [stats.data, references.data]);

  /** Une pièce : désignation et références, achats, dernier achat, plus bas, vente, actions. */
  const pieceRow = ({ part, references: refs }: PieceRow) => {
    const figures = figuresById.get(part.id);
    const rise = risePercent(figures);
    return (
      <tr key={part.id} aria-label={part.designation}>
        <td className="b whitespace-normal">
          <Link className="hover:underline" to={`/stock/pieces/${part.id}`}>
            {part.designation}
          </Link>
          <PartRefChips references={refs} className="mt-1.5 font-normal" />
        </td>
        <td className="r num">{figures?.purchases_count ?? 0}</td>
        <td className="r">
          {figures?.last_price === null || figures?.last_price === undefined ? (
            <span className="muted">-</span>
          ) : (
            <span className="c2 items-end">
              <span className="row justify-end gap-1">
                {rise !== null && <span className="badge s-bad">▲ {percentLabel(rise)}</span>}
                <b className="num">{formatEuro(figures.last_price)}</b>
              </span>
              <span>
                {[figures.last_supplier_name, shortDate(figures.last_on)].filter(Boolean).join(' · ')}
              </span>
            </span>
          )}
        </td>
        <td className="r">
          {figures?.lowest_price === null || figures?.lowest_price === undefined ? (
            <span className="muted">-</span>
          ) : (
            <span className="c2 items-end">
              <b className="num font-medium">{formatEuro(figures.lowest_price)}</b>
              {figures.lowest_supplier_name && <span>{figures.lowest_supplier_name}</span>}
            </span>
          )}
        </td>
        <td className="r num b">{formatEuro(part.sale_price)}</td>
        <td>
          <div className="row justify-end gap-0.5">
            <button
              type="button"
              className="ibtn sm ghost"
              aria-label={`Modifier ${part.designation}`}
              onClick={() => setEditing(part)}
            >
              <Pencil className="i s" />
            </button>
            <button
              type="button"
              className="ibtn sm ghost text-destructive"
              aria-label={`Supprimer ${part.designation}`}
              onClick={() => setDeleting(part)}
            >
              <Trash2 className="i s" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const remove = useCatalogMutation(
    partsKey,
    (part: PartStats) => deletePart(part.id),
    (_result, part) => `${part.designation} retirée de la base`,
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Stock et catalogues' }, { label: 'Pièces' }]}
        title="Pièces"
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus /> Nouvelle pièce
          </Button>
        }
      />

      <div className="col gap-4">
        <div className="toolbar flex-wrap">
          <CatalogTabs />
          <SearchField
            className="sm:w-[380px]"
            aria-label="Rechercher une pièce"
            placeholder="Réf. constructeur, réf. de marque ou désignation…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        {stats.isPending && <p className="text-muted-foreground">Chargement…</p>}
        {stats.isError && <p className="text-destructive">Impossible de charger les pièces.</p>}

        {stats.data && (
          <ul className="grid grid-cols-2 gap-3.5 xl:grid-cols-4" aria-label="Chiffres des pièces">
            <li className="card kpi">
              <span className="kpi-l">Pièces dans la base</span>
              <span className="kpi-v">
                {totals.count}
                {totals.references !== totals.count && (
                  <span className="muted ml-2 text-base">{totals.references} références</span>
                )}
              </span>
            </li>
            <li className="card kpi">
              <span className="kpi-l">Pièces vendues</span>
              <span className="kpi-v">{String(totals.sold).replace('.', ',')}</span>
            </li>
            <li className="card kpi">
              <span className="kpi-l">Ventes HT</span>
              <span className="kpi-v">{formatEuro(totals.revenue)}</span>
            </li>
            <li className="card kpi">
              <span className="kpi-l">Marge réalisée</span>
              <span className="kpi-v">
                {formatEuro(totals.margin)}
                {totals.rate !== null && <span className="muted ml-2 text-base">{totals.rate} %</span>}
              </span>
            </li>
          </ul>
        )}

        {stats.data?.length === 0 && (
          <p className="empty">
            Aucune pièce : elles s’ajoutent ici dès qu’une pièce est saisie sur un devis ou une facture.
          </p>
        )}
        {stats.data && stats.data.length > 0 && (
          <div className="card tbl-wrap overflow-x-auto!">
            <div className="toolbar border-b px-4 py-2.5">
              <div className="seg" role="group" aria-label="Tri des pièces">
                {SORTS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={cn(sort === option.value && 'on')}
                    aria-pressed={sort === option.value}
                    onClick={() => setSort(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            {rows.length === 0 ? (
              <p className="empty">Aucune pièce correspondante.</p>
            ) : (
              <table className="tbl" aria-label="Pièces">
                <thead>
                  <tr>
                    <th>Pièce et références</th>
                    <th className="r">Achats</th>
                    <th className="r">Dernier achat</th>
                    <th className="r">Plus bas</th>
                    <th className="r">Vente HT</th>
                    <th className="w-[90px]">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>{pages.items.map(pieceRow)}</tbody>
              </table>
            )}
            <TableFooterBar
              pager={<Pager page={pages.page} pageCount={pages.pageCount} onChange={pages.setPage} />}
            >
              {pages.shown} sur {pages.total} pièces
              {missingOem > 0 && (
                <span className="ml-3">
                  {missingOem} {missingOem > 1 ? 'pièces' : 'pièce'} sans réf. constructeur ·{' '}
                  <button
                    type="button"
                    className="link cursor-pointer"
                    aria-pressed={withoutOem}
                    onClick={() => setWithoutOem((on) => !on)}
                  >
                    {withoutOem ? 'Voir toutes les pièces' : 'Voir seulement celles-ci'}
                  </button>
                </span>
              )}
            </TableFooterBar>
          </div>
        )}
      </div>

      {editing && (
        <PartDialog
          part={editing === 'new' ? null : (editing as unknown as Part)}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Retirer ${deleting?.designation ?? ''} de la base ?`}
        description="Les OR, devis et factures qui la contiennent ne sont pas modifiés."
        confirmLabel="Retirer"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}
