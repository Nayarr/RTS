import type { ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAX_EXTRAS, type MailRecipientsState } from '@/lib/use-mail-recipients';

/** Liste à cocher des destinataires ; `mainInput` : champ de l'e-mail principal (modifiable). */
export function MailRecipients({
  state,
  mainInput,
  billingCopy,
}: {
  state: MailRecipientsState;
  mainInput: ReactNode;
  billingCopy: boolean;
}) {
  const { others, main, setMain, checked, toggle, extras, setExtras, withList } = state;
  return (
    <div className="col gap-2">
      {withList ? (
        <ul className="col overflow-hidden rounded-lg border" aria-label="Destinataires">
          <li className="row gap-2.5 border-b px-3 py-2">
            <input
              type="checkbox"
              aria-label="Envoyer à l’e-mail principal"
              checked={main}
              onChange={(event) => setMain(event.target.checked)}
            />
            <div className="min-w-0 flex-1">{mainInput}</div>
            <span className="badge s-green text-[11.5px]!">Principal</span>
          </li>
          {others.map((other, index) => (
            <li key={`${other.email}-${index}`} className="border-b last:border-b-0">
              <label className="row cursor-pointer gap-2.5 px-3 py-2">
                <input
                  type="checkbox"
                  checked={checked[index] ?? false}
                  onChange={(event) => toggle(index, event.target.checked)}
                />
                <span className="col min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-[13.5px] font-medium">{other.email}</span>
                  <span className="truncate text-[12px] text-muted-foreground">{other.label}</span>
                </span>
                {other.billing_copy && (
                  <span
                    className="badge s-warn text-[11.5px]!"
                    title={
                      billingCopy
                        ? 'Coché d’office pour les factures et relances'
                        : 'En copie des factures et relances'
                    }
                  >
                    Copie factures
                  </span>
                )}
              </label>
            </li>
          ))}
          {extras.map((extra, index) => (
            <li key={index} className="row gap-2.5 border-b px-3 py-2 last:border-b-0">
              <Input
                type="email"
                aria-label={`Autre adresse ${index + 1}`}
                placeholder="adresse@client.fr"
                value={extra}
                autoFocus={!extra}
                onChange={(event) =>
                  setExtras((current) => current.map((item, i) => (i === index ? event.target.value : item)))
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Retirer l’autre adresse ${index + 1}`}
                onClick={() => setExtras((current) => current.filter((_, i) => i !== index))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        mainInput
      )}
      {extras.length < MAX_EXTRAS && (
        <button
          type="button"
          className="row gap-1.5 self-start text-[13px] font-medium text-primary hover:underline"
          onClick={() => setExtras((current) => [...current, ''])}
        >
          <Plus className="size-3.5" /> Autre adresse pour cet envoi
        </button>
      )}
    </div>
  );
}
