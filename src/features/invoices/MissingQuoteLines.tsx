import { FileWarning, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OfficeLink } from '@/features/auth/OfficeLink';
import { formatEuro } from '@/lib/numbers';
import { addMissingQuoteLines, type MissingQuoteLine } from './api';
import { useInvoiceMutation } from './hooks';

const REASONS: Record<MissingQuoteLine['reason'], string> = {
  removed: 'retiré de l’OR par le technicien (non fait)',
  missing: 'absent de la facture',
  no_order: 'OR du devis pas encore créé',
};

/**
 * Brouillon : lignes du devis accepté qui ne sont pas sur la facture. Jamais ajoutées d'office (le travail
 * n'a peut-être pas été fait) : le bureau choisit, au prix du devis.
 */
export function MissingQuoteLines({ invoiceId, lines }: { invoiceId: string; lines: MissingQuoteLine[] }) {
  const add = useInvoiceMutation(
    (ids: string[]) => addMissingQuoteLines(invoiceId, ids),
    (count) => (count > 1 ? `${count} lignes du devis ajoutées` : 'Ligne du devis ajoutée'),
  );
  if (lines.length === 0) return null;

  const addable = lines.filter((line) => line.reason !== 'no_order');
  // Devis accepté dont l'OR reste à créer : c'est cet OR qui facturera ses travaux
  const waiting = [
    ...new Map(
      lines.filter((line) => line.reason === 'no_order').map((line) => [line.quote_id, line.quote_number]),
    ),
  ];

  return (
    <section className="alert s-warn items-start" aria-label="Lignes du devis manquantes">
      <FileWarning className="i" />
      <div className="col min-w-0 flex-1 gap-2.5">
        <b>
          {lines.length > 1
            ? `${lines.length} lignes du devis accepté ne sont pas sur cette facture`
            : 'Une ligne du devis accepté n’est pas sur cette facture'}
        </b>
        <ul className="col gap-2">
          {lines.map((line) => {
            const label = line.description.split('\n')[0] ?? '';
            return (
              <li key={line.quote_line_id} className="row flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 basis-52">
                  {label} · <b className="num whitespace-nowrap">{formatEuro(line.net_ht)} HT</b>
                  <span className="hint block">
                    {line.quote_number ? `Devis ${line.quote_number} · ` : ''}
                    {REASONS[line.reason]}
                  </span>
                </span>
                {line.reason !== 'no_order' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={add.isPending}
                    aria-label={`Ajouter à la facture : ${label}`}
                    onClick={() => add.mutate([line.quote_line_id])}
                  >
                    <Plus /> Ajouter
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {addable.length > 0 && (
          <span className="hint">
            Ajoute-les seulement si le travail a été fait : elles gardent le prix du devis.
          </span>
        )}
        {addable.length > 1 && (
          <Button
            type="button"
            size="sm"
            className="self-start"
            disabled={add.isPending}
            onClick={() => add.mutate(addable.map((line) => line.quote_line_id))}
          >
            <Plus /> Tout ajouter à la facture
          </Button>
        )}
        {waiting.map(([quoteId, number]) => (
          <span key={quoteId} className="hint">
            Crée l’OR depuis le{' '}
            <OfficeLink linkClassName="ul" to={`/devis/${quoteId}`}>
              devis {number ?? 'accepté'}
            </OfficeLink>{' '}
            : ses travaux seront facturés sur ce nouvel OR.
          </span>
        ))}
      </div>
    </section>
  );
}
