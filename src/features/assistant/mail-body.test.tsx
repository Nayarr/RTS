import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { linkLabel, splitLinks, structureMailBody } from './mail-body';
import { MailBody } from './MailBody';

const MAIL = [
  'Bonjour,',
  '',
  'Notre camion GH-482-TK a un voyant moteur allumé depuis ce matin :',
  '- voyant moteur orange',
  '- perte de puissance en côte',
  '',
  'Pouvez-vous nous proposer un créneau cette semaine ? Le véhicule doit repartir lundi.',
  'Commande : https://transports-morel.fr/commande/4471.',
  '',
  'Cordialement,',
  'Jean Dupont',
  'Responsable parc',
  '06 12 34 56 78',
  'www.transports-morel.fr',
  '',
  'Le 18/11/2026 à 10:02, atelier@rapidtruckservice.fr a écrit :',
  '> Bonjour, votre véhicule est prêt.',
  '> Bonne journée',
].join('\n');

describe('mails reçus : texte structuré', () => {
  it('paragraphes, puces, signature après la formule de politesse, message cité', () => {
    const mail = structureMailBody(MAIL);
    expect(mail.blocks).toEqual([
      { kind: 'paragraph', lines: ['Bonjour,'] },
      { kind: 'paragraph', lines: ['Notre camion GH-482-TK a un voyant moteur allumé depuis ce matin :'] },
      { kind: 'list', items: ['voyant moteur orange', 'perte de puissance en côte'] },
      {
        kind: 'paragraph',
        lines: [
          'Pouvez-vous nous proposer un créneau cette semaine ? Le véhicule doit repartir lundi.',
          'Commande : https://transports-morel.fr/commande/4471.',
        ],
      },
      { kind: 'paragraph', lines: ['Cordialement,'] },
    ]);
    expect(mail.signature).toEqual([
      'Jean Dupont',
      'Responsable parc',
      '06 12 34 56 78',
      'www.transports-morel.fr',
    ]);
    expect(mail.quoteHeader).toBe('Le 18/11/2026 à 10:02, atelier@rapidtruckservice.fr a écrit :');
    // En-tête affiché à part, pas répété dans le message cité
    expect(mail.quote).toEqual(['Bonjour, votre véhicule est prêt.', 'Bonne journée']);
    // Point final exclu du lien ; liens de la signature gardés, pas ceux du message cité
    expect(mail.links).toEqual(['https://transports-morel.fr/commande/4471', 'www.transports-morel.fr']);
  });

  it('signature après « -- », listes numérotées, lignes coupées par le logiciel de mail rejointes', () => {
    const mail = structureMailBody(
      [
        'Bonjour, voici la liste des travaux à prévoir sur la remorque avant le contrôle',
        'technique de la semaine prochaine :',
        '1. feux arrière',
        '2) bâche',
        '--',
        'Garage Martin',
      ].join('\n'),
    );
    expect(mail.blocks).toEqual([
      {
        kind: 'paragraph',
        lines: [
          'Bonjour, voici la liste des travaux à prévoir sur la remorque avant le contrôle technique de la semaine prochaine :',
        ],
      },
      { kind: 'list', items: ['feux arrière', 'bâche'] },
    ]);
    expect(mail.signature).toEqual(['Garage Martin']);
    expect(mail.quote).toEqual([]);
  });

  it('transfert Outlook (De : / Envoyé :) et message d’origine repliés, en-tête coupé sur deux lignes', () => {
    const outlook = structureMailBody('Pour info\n\nDe : Paul\nEnvoyé : lundi\nObjet : devis');
    expect(outlook.quote).toEqual(['De : Paul', 'Envoyé : lundi', 'Objet : devis']);
    expect(outlook.quoteHeader).toBeNull();
    const wrapped = structureMailBody(
      'Ok\n\nLe lun. 18 nov. 2026 à 10:02, Atelier RTS\n<atelier@rts.fr> a écrit :\n> Prêt',
    );
    expect(wrapped.blocks).toEqual([{ kind: 'paragraph', lines: ['Ok'] }]);
    expect(wrapped.quoteHeader).toBe('Le lun. 18 nov. 2026 à 10:02, Atelier RTS <atelier@rts.fr> a écrit :');
    expect(wrapped.quote).toEqual(['Prêt']);
    const forwarded = structureMailBody('Voir ci-dessous\n-------- Message d’origine --------\nTexte');
    expect(forwarded.blocks).toEqual([{ kind: 'paragraph', lines: ['Voir ci-dessous'] }]);
    expect(forwarded.quoteHeader).toBeNull();
  });

  it('longue fin après « Merci » : pas une signature', () => {
    const mail = structureMailBody(
      ['Merci', ...Array.from({ length: 10 }, (_, i) => `Ligne ${i}`)].join('\n'),
    );
    expect(mail.signature).toEqual([]);
  });

  it('liens : morceaux de texte et libellé court', () => {
    expect(splitLinks('Voir www.rts.fr ou https://a.fr/x, merci')).toEqual([
      { text: 'Voir ' },
      { text: 'www.rts.fr', href: 'https://www.rts.fr' },
      { text: ' ou ' },
      { text: 'https://a.fr/x', href: 'https://a.fr/x' },
      { text: ', merci' },
    ]);
    expect(splitLinks('javascript:alert(1)')).toEqual([{ text: 'javascript:alert(1)' }]);
    expect(linkLabel('https://www.transports-morel.fr/commande')).toBe('transports-morel.fr');
  });
});

describe('mails reçus : rendu', () => {
  it('signature et message cité repliés, liens en nouvel onglet, pastilles, texte d’origine', async () => {
    render(<MailBody text={MAIL} files={['photo.jpg']} />);
    expect(screen.getByRole('list', { name: '' })).toHaveTextContent('voyant moteur orange');
    const sig = screen.getByRole('button', {
      name: /Signature · Jean Dupont, Responsable parc, 06 12 34 56 78/,
    });
    expect(sig).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Bonjour, votre véhicule est prêt.', { exact: false })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Afficher le message cité' }));
    expect(screen.getByText(/votre véhicule est prêt/)).toBeInTheDocument();

    const link = screen.getByRole('link', { name: 'https://transports-morel.fr/commande/4471' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const chips = screen.getByRole('list', { name: 'Liens et pièces jointes' });
    expect(chips).toHaveTextContent('transports-morel.fr');
    expect(chips).toHaveTextContent('photo.jpg');

    await userEvent.click(screen.getByRole('button', { name: 'Voir le mail d’origine' }));
    expect(screen.getByLabelText('Mail d’origine').textContent).toBe(MAIL);
  });

  it('balises du mail affichées comme du texte, jamais interprétées', () => {
    const { container } = render(
      <MailBody text={'Bonjour\n<img src=x onerror=alert(1)><script>x</script>'} files={[]} />,
    );
    expect(container.querySelector('img, script')).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)><script>x<\/script>/)).toBeInTheDocument();
  });

  it('mail vide', () => {
    render(<MailBody text="  " files={[]} />);
    expect(screen.getByText('(mail vide)')).toBeInTheDocument();
  });
});
