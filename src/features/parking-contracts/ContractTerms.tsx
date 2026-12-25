import type { TermsArticle } from '@/features/rentals/rental-terms';

/** Conditions générales gardées avec le contrat, articles numérotés. */
export function ContractTerms({ terms }: { terms: TermsArticle[] }) {
  return (
    <ol className="col gap-3 text-[13.5px] leading-relaxed" aria-label="Conditions générales">
      {terms.map((article, index) => (
        <li key={article.title} className="col gap-1">
          <b>
            Article {index + 1} : {article.title}
          </b>
          {article.paragraphs.map((paragraph) => (
            <p key={paragraph} className={paragraph.startsWith('•') ? 'pl-4' : undefined}>
              {paragraph}
            </p>
          ))}
        </li>
      ))}
    </ol>
  );
}
