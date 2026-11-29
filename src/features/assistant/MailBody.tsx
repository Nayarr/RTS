import { Fragment, useState } from 'react';
import { ChevronRight, Eye, Link2, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { linkHref, linkLabel, splitLinks, structureMailBody } from './mail-body';

/** Texte avec ses liens cliquables (ouverts dans un nouvel onglet), sans interpréter de HTML. */
function Linked({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.href ? (
          <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className="link">
            {part.text}
          </a>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * Corps d'un mail reçu, structuré pour la lecture : paragraphes, puces, signature et message cité
 * repliés, liens et pièces jointes en pastilles. « Voir le mail d'origine » montre le texte brut.
 */
export function MailBody({ text, files }: { text: string; files: string[] }) {
  const [raw, setRaw] = useState(false);
  const [showSignature, setShowSignature] = useState(false);
  const [showQuote, setShowQuote] = useState(false);
  if (!text.trim()) return <p className="mail-prose muted">(mail vide)</p>;
  const mail = structureMailBody(text);

  return (
    <div className="mail-read">
      {raw ? (
        <p className="mail-text" aria-label="Mail d’origine">
          {text}
        </p>
      ) : (
        <div className="mail-prose">
          {mail.blocks.map((block, index) =>
            block.kind === 'list' ? (
              <ul key={index}>
                {block.items.map((item, i) => (
                  <li key={i}>
                    <Linked text={item} />
                  </li>
                ))}
              </ul>
            ) : (
              <p key={index}>
                {block.lines.map((line, i) => (
                  <span key={i}>
                    {i > 0 && <br />}
                    <Linked text={line} />
                  </span>
                ))}
              </p>
            ),
          )}
          {mail.signature.length > 0 && (
            <div className="mail-sig">
              <button
                type="button"
                aria-expanded={showSignature}
                onClick={() => setShowSignature((open) => !open)}
                className="mail-fold"
              >
                <ChevronRight className={cn('size-3.5', showSignature && 'rotate-90')} aria-hidden />
                <span className="truncate">Signature · {mail.signature.slice(0, 3).join(', ')}</span>
              </button>
              {showSignature && (
                <p>
                  {mail.signature.map((line, i) => (
                    <span key={i}>
                      {i > 0 && <br />}
                      <Linked text={line} />
                    </span>
                  ))}
                </p>
              )}
            </div>
          )}
          {mail.quote.length > 0 && (
            <div className="mail-quote">
              <span className="hint">
                {mail.quoteHeader ? `Message précédent · ${mail.quoteHeader}` : 'Message précédent'}
              </span>
              <button
                type="button"
                className="link self-start"
                aria-expanded={showQuote}
                onClick={() => setShowQuote((open) => !open)}
              >
                {showQuote ? 'Masquer le message cité' : 'Afficher le message cité'}
              </button>
              {showQuote && <p className="mail-text">{mail.quote.join('\n')}</p>}
            </div>
          )}
        </div>
      )}
      {(mail.links.length > 0 || files.length > 0) && (
        <ul className="mail-chips" aria-label="Liens et pièces jointes">
          {mail.links.map((url) => (
            <li key={url}>
              <a href={linkHref(url)} target="_blank" rel="noopener noreferrer" className="tag" title={url}>
                <Link2 className="size-3.5" aria-hidden /> {linkLabel(url)}
              </a>
            </li>
          ))}
          {files.map((file) => (
            <li key={file}>
              <span className="tag">
                <Paperclip className="size-3.5" aria-hidden /> {file}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button variant="ghost" size="sm" aria-pressed={raw} onClick={() => setRaw((value) => !value)}>
          <Eye /> {raw ? 'Voir le mail mis en forme' : 'Voir le mail d’origine'}
        </Button>
      </div>
    </div>
  );
}
