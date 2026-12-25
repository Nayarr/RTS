import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatEuro } from '@/lib/numbers';
import { draftTotal, emptyLine, type DraftLine } from './lines';

/** Places louées : une ligne par prix (nom facultatif, nombre, prix HT par place et par mois). */
export function LinesEditor({
  lines,
  onChange,
}: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
}) {
  const set = (key: string, patch: Partial<DraftLine>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  return (
    <div className="col gap-3">
      <ul className="col gap-3" aria-label="Places à louer">
        {lines.map((line, index) => (
          <li
            key={line.key}
            className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_76px_132px_92px_36px]"
          >
            <label className="field col-span-2 sm:col-span-1">
              <span className="lbl">Nom (facultatif)</span>
              <Input
                placeholder="Zone A, places 12 à 16…"
                maxLength={120}
                value={line.label}
                onChange={(event) => set(line.key, { label: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="lbl">Places *</span>
              <Input
                inputMode="numeric"
                className="num"
                value={line.quantity}
                onChange={(event) => set(line.key, { quantity: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="lbl">HT / place / mois *</span>
              <Input
                inputMode="decimal"
                className="num"
                placeholder="100"
                value={line.unit_price}
                onChange={(event) => set(line.key, { unit_price: event.target.value })}
              />
            </label>
            <span className="num b self-center text-right sm:pt-5">{formatEuro(draftTotal(line))}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Supprimer la ligne ${index + 1}`}
              disabled={lines.length === 1}
              onClick={() => onChange(lines.filter((other) => other.key !== line.key))}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange([...lines, emptyLine()])}
      >
        <Plus /> Ajouter une ligne
      </Button>
    </div>
  );
}
