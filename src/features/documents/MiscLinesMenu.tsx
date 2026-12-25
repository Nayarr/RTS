import { Link } from 'react-router';
import { ChevronDown, Settings2, Shapes } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useProfile } from '@/features/auth/useProfile';
import { useActiveMiscLines } from '@/features/catalogs/hooks';
import { formatEuro } from '@/lib/numbers';
import type { EditableLine, NewLine } from './lines';
import { hasMiscLine, newLineFromMisc } from './misc-lines';

/** Bouton « Divers » d'un devis ou d'une facture : lignes toutes prêtes, choisies par la direction dans les Réglages. */
export function MiscLinesMenu({
  lines,
  disabled,
  onAdd,
}: {
  /** Lignes déjà sur le document. */
  lines: Pick<EditableLine, 'line_type' | 'description'>[];
  disabled: boolean;
  onAdd: (line: NewLine) => void;
}) {
  const items = useActiveMiscLines();
  const isDirection = useProfile().data?.role === 'direction';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          <Shapes /> Divers <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[320px] max-w-[calc(100vw-2rem)]">
        {items.isPending && <p className="hint px-2.5 py-2">Chargement…</p>}
        {items.isError && (
          <p className="px-2.5 py-2 text-[13px] text-destructive">Impossible de charger les lignes.</p>
        )}
        {items.data?.length === 0 && <p className="hint px-2.5 py-2">Aucune ligne proposée.</p>}
        {items.data?.map((item) => {
          const already = hasMiscLine(lines, item);
          return (
            <DropdownMenuItem
              key={item.id}
              className="justify-between gap-3"
              // Fournitures : une seule fois par document. Une autre ligne peut revenir (deux pleins).
              disabled={already && item.is_supplies}
              onSelect={() => onAdd(newLineFromMisc(item))}
            >
              <span className="min-w-0 font-medium">{item.label}</span>
              <span className="hint shrink-0">
                {already
                  ? 'Déjà ajoutée'
                  : item.default_price === null
                    ? 'Prix à saisir'
                    : formatEuro(item.default_price)}
              </span>
            </DropdownMenuItem>
          );
        })}
        {isDirection && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/reglages?onglet=divers">
                <Settings2 /> Gérer les lignes (direction)
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
