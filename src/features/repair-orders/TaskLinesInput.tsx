import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface TaskLinesInputProps {
  /** Identifiant du premier champ (relié au libellé « Tâche à faire »). */
  id: string;
  /** Tâches, une par ligne (texte de la colonne requested_work). */
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  /** Libellés de la liste : tâches d'un OR par défaut, motifs d'un rendez-vous… */
  labels?: Partial<TaskLinesLabels>;
  /** Lignes déjà au-dessus (forfaits de l'OR) : la numérotation continue après elles. */
  numberFrom?: number;
  /** Aucune ligne vide d'office (l'OR a déjà ses forfaits) : « Ajouter une tâche » en ouvre une. */
  allowEmpty?: boolean;
  /** Autre bouton à côté de « Ajouter une tâche » (« Ajouter un forfait »). */
  extraAction?: ReactNode;
}

export interface TaskLinesLabels {
  /** Nom de la liste (lecteurs d'écran). */
  list: string;
  /** Nom d'un élément, en minuscules (« Tâche 2 » pour le champ de la 2e ligne). */
  item: string;
  /** Même nom avec son article : « Retirer la tâche 2 », « Retirer le motif 2 ». */
  itemWithArticle: string;
  /** Bouton d'ajout. */
  add: string;
  firstPlaceholder: string;
  nextPlaceholder: string;
}

const TASK_LABELS: TaskLinesLabels = {
  list: 'Tâches à faire',
  item: 'tâche',
  itemWithArticle: 'la tâche',
  add: 'Ajouter une tâche',
  firstPlaceholder: 'Description de l’intervention demandée',
  nextPlaceholder: 'Tâche suivante',
};

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const toRows = (value: string, noRow = false) => (value === '' ? (noRow ? [] : ['']) : value.split('\n'));

/**
 * « Tâche à faire » saisie ligne par ligne : un champ par tâche, Entrée ou « Ajouter une tâche »
 * ouvre la ligne suivante. Plus de retour à la ligne glissé au milieu d'une tâche.
 * Un texte collé sur plusieurs lignes donne une tâche par ligne.
 */
export function TaskLinesInput({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
  labels,
  numberFrom = 0,
  allowEmpty = false,
  extraAction,
}: TaskLinesInputProps) {
  const text = { ...TASK_LABELS, ...labels };
  // Liste vide permise : une ligne vide ouverte par « Ajouter une tâche » donne le même texte vide
  // que pas de ligne du tout, d'où cet état
  const [emptyRowOpen, setEmptyRowOpen] = useState(false);
  const rows = toRows(value, allowEmpty && !emptyRowOpen);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  // Ligne à activer une fois la liste mise à jour (ajoutée, retirée, collée)
  const pendingFocus = useRef<number | null>(null);
  const setFocus = (index: number) => {
    pendingFocus.current = index;
  };

  useEffect(() => {
    if (pendingFocus.current === null) return;
    inputs.current[pendingFocus.current]?.focus();
    pendingFocus.current = null;
  });

  const emit = (next: string[]) => onChange(next.join('\n'));
  const setRow = (index: number, text: string) => emit(rows.map((row, i) => (i === index ? text : row)));
  const insertAfter = (index: number, texts: string[] = ['']) => {
    if (rows.length === 0) setEmptyRowOpen(true);
    emit([...rows.slice(0, index + 1), ...texts, ...rows.slice(index + 1)]);
    setFocus(index + texts.length);
  };
  const remove = (index: number) => {
    if (rows.length === 1) setEmptyRowOpen(false);
    emit(rows.length > 1 || allowEmpty ? rows.filter((_, i) => i !== index) : ['']);
    setFocus(Math.max(0, index - 1));
  };

  return (
    <div className="col gap-2">
      {rows.length > 0 && (
        <ol className="col gap-2" aria-label={text.list}>
          {rows.map((row, index) => (
            <li key={index} className="row gap-2">
              <span className="muted num w-5 shrink-0 text-right text-[13px]" aria-hidden>
                {numberFrom + index + 1}.
              </span>
              <Input
                ref={(element) => {
                  inputs.current[index] = element;
                }}
                id={index === 0 ? id : `${id}-${index + 1}`}
                aria-label={index === 0 ? undefined : `${capitalized(text.item)} ${index + 1}`}
                aria-invalid={invalid ? true : undefined}
                aria-describedby={describedBy}
                placeholder={index === 0 ? text.firstPlaceholder : text.nextPlaceholder}
                value={row}
                maxLength={300}
                onBlur={onBlur}
                onChange={(event) => setRow(index, event.target.value)}
                onPaste={(event) => {
                  const pasted = event.clipboardData.getData('text');
                  if (!pasted.includes('\n')) return;
                  event.preventDefault();
                  const [first = '', ...rest] = pasted
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean);
                  const merged = rows.map((current, i) => (i === index ? `${current}${first}` : current));
                  emit([...merged.slice(0, index + 1), ...rest, ...merged.slice(index + 1)]);
                  setFocus(index + rest.length);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    // Entrée : tâche suivante (jamais l'envoi du formulaire)
                    event.preventDefault();
                    if (row.trim()) insertAfter(index);
                  } else if (event.key === 'Backspace' && row === '' && rows.length > 1) {
                    event.preventDefault();
                    remove(index);
                  }
                }}
              />
              {(rows.length > 1 || allowEmpty) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  aria-label={`Retirer ${text.itemWithArticle} ${index + 1}`}
                  onClick={() => remove(index)}
                >
                  <X />
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="row flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => insertAfter(rows.length - 1)}>
          <Plus /> {text.add}
        </Button>
        {extraAction}
      </div>
    </div>
  );
}
