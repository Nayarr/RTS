import { expect, test, type Page } from '@playwright/test';

// Comptes de développement créés par supabase/seed.sql (base locale uniquement).
const PASSWORD = 'atelier-dev-2026';

async function loginAs(page: Page, email: string) {
  await page.goto('/connexion');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
}

const BODY = [
  'Bonjour,',
  '',
  'Notre camion GH-482-TK a un voyant moteur allumé depuis ce matin :',
  '- voyant moteur orange',
  '- perte de puissance en côte',
  '',
  'Pouvez-vous nous proposer un créneau cette semaine ? Le véhicule doit repartir lundi.',
  '',
  'Cordialement,',
  'Jean Dupont',
  'Responsable parc',
  'www.transports-morel.fr',
  '',
  'Le 18/11/2026 à 10:02, atelier@rapidtruckservice.fr a écrit :',
  '> Bonjour, votre véhicule est prêt.',
].join('\n');

/** Mail simulé : les copies sont écrites par l'Edge Function (webhook Resend), jamais depuis l'appli. */
async function simulateMail(page: Page) {
  const mail = {
    id: '00000000-e2e0-0000-0000-0000000000b1',
    mailbox: 'atelier@rapidtruckservice.fr',
    from_name: 'Jean Dupont',
    from_address: 'j.dupont@transports-morel.fr',
    subject: 'Voyant moteur GH-482-TK : créneau cette semaine ?',
    body: BODY,
    attachments: [{ filename: 'photo-tableau-de-bord.jpg', content_type: 'image/jpeg' }],
    received_at: new Date().toISOString(),
    triage_status: 'done',
    category: 'rendez_vous',
    urgency: 'normale',
    summary: 'Voyant moteur et perte de puissance sur GH-482-TK, veut un créneau avant lundi.',
    needs_reply: true,
    handled_at: null,
    clients: { name: 'Transports Morel' },
  };
  await page.route('**/rest/v1/inbox_emails?*', (route) =>
    route.request().method() === 'HEAD'
      ? route.fulfill({
          status: 200,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'content-range',
            'content-range': '*/1',
          },
        })
      : route.fulfill({ json: [mail] }),
  );
}

test('mails reçus : corps mis en forme, signature et message cité repliés, texte d’origine', async ({
  page,
}) => {
  await simulateMail(page);
  await loginAs(page, 'direction@rts.local');
  await page.goto('/agent-direction/mails?filtre=tous');
  await page.getByRole('button', { name: /^Jean Dupont/ }).click();

  const prose = page.locator('.mail-prose');
  await expect(prose.getByRole('listitem')).toHaveText([
    'voyant moteur orange',
    'perte de puissance en côte',
  ]);
  await expect(prose.locator('p')).toHaveCount(4);
  await expect(page.getByText('votre véhicule est prêt')).toBeHidden();

  const signature = page.getByRole('button', { name: /Signature · Jean Dupont, Responsable parc/ });
  await signature.click();
  await expect(signature).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Afficher le message cité' }).click();
  await expect(page.getByText(/votre véhicule est prêt/)).toBeVisible();

  const chips = page.getByRole('list', { name: 'Liens et pièces jointes' });
  await expect(chips.getByRole('link', { name: /transports-morel\.fr/ })).toHaveAttribute('target', '_blank');
  await expect(chips).toContainText('photo-tableau-de-bord.jpg');

  // Largeur de lecture limitée, texte à 14 px
  const style = await prose.evaluate((element) => {
    const computed = getComputedStyle(element);
    return { size: computed.fontSize, width: element.getBoundingClientRect().width };
  });
  expect(style.size).toBe('14px');
  expect(style.width).toBeLessThanOrEqual(720);

  await page.getByRole('button', { name: 'Voir le mail d’origine' }).click();
  await expect(page.getByLabel('Mail d’origine')).toContainText('> Bonjour, votre véhicule est prêt.');
});
