import { createClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { loadEnv } from 'vite';
import type { Database } from '../src/types/database';

const env = loadEnv('production', process.cwd(), 'VITE_');
// Comptes de développement créés par supabase/seed.sql (base locale uniquement).
const PASSWORD = 'atelier-dev-2026';

async function loginAs(page: Page, email: string) {
  await page.goto('/connexion');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
}

const uid = ({ project }: TestInfo) =>
  `${project.name.includes('mobile') ? 'M' : 'D'}${String(Date.now()).slice(-6)}`;

async function newClient(id: string, kind: 'individual' | 'pro') {
  const api = createClient<Database>(env.VITE_SUPABASE_URL ?? '', env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '', {
    auth: { persistSession: false },
  });
  await api.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
  const contact = { email: `parking.${id}@e2e.fr`, billing_address: '12 rue des Lilas\n95190 Goussainville' };
  const client = await api
    .from('clients')
    .insert(
      kind === 'individual'
        ? { kind, first_name: 'Julie', last_name: `Parking${id}`, name: '', ...contact }
        : { kind, name: `Transports Parking ${id}`, ...contact },
    )
    .select('id, name')
    .single();
  if (client.error) throw client.error;
  return client.data;
}

/** Le client chez lui : navigateur séparé, sans compte. */
async function publicPage(browser: Browser, { project }: TestInfo, link: string) {
  const { baseURL, viewport, isMobile, hasTouch, locale, timezoneId } = project.use;
  const context = await browser.newContext({ baseURL, viewport, isMobile, hasTouch, locale, timezoneId });
  const page = await context.newPage();
  await page.goto(new URL(link).pathname);
  return { page, close: () => context.close() };
}

async function sign(page: Page, name: string, submit: string) {
  await page.getByLabel('Votre nom').fill(name);
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  const pad = page.getByRole('img', { name: 'Signature du client' });
  await pad.scrollIntoViewIfNeeded();
  const area = await pad.boundingBox();
  if (!area) throw new Error('Zone de signature introuvable');
  await page.mouse.move(area.x + 30, area.y + 40);
  await page.mouse.down();
  await page.mouse.move(area.x + 120, area.y + 100, { steps: 8 });
  await page.mouse.move(area.x + 220, area.y + 30, { steps: 8 });
  await page.mouse.up();
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByText(/Contrat signé\. Merci/)).toBeVisible({ timeout: 20_000 });
}

test('professionnel : contrat envoyé à la création, signé en ligne, facture en brouillon, avenant, arrêt', async ({
  page,
  browser,
}, testInfo) => {
  test.slow();
  const client = await newClient(uid(testInfo), 'pro');
  await loginAs(page, 'reception@rts.local');
  await page.goto(`/location/parking/nouveau?client=${client.id}`);
  await expect(page.getByText(client.name)).toBeVisible();

  // Deux prix différents : 1 × 100 € et 1 × 250 €
  const lines = page.getByRole('list', { name: 'Places à louer' }).getByRole('listitem');
  await lines.nth(0).getByLabel('HT / place / mois *').fill('100');
  await page.getByRole('button', { name: 'Ajouter une ligne' }).click();
  await lines.nth(1).getByLabel('Nom (facultatif)').fill('Zone poids lourds');
  await lines.nth(1).getByLabel('HT / place / mois *').fill('250');
  const summary = page.getByRole('region', { name: 'Récapitulatif' });
  await expect(summary.getByText(/350,00\s€/)).toBeVisible();
  await expect(summary.getByText(/420,00\s€/)).toBeVisible();
  await page.getByRole('button', { name: 'Créer et envoyer le contrat' }).click();

  // E-mails de l'appli non activés en local : le message prêt s'ouvre, adresse remplie
  const send = page.getByRole('dialog', { name: /^PK\d{5} : contrat à signer$/ });
  await expect(send.getByLabel('E-mail du client')).toHaveValue(/^parking\..*@e2e\.fr$/);
  const link = await send.getByLabel('Lien', { exact: true }).inputValue();
  await page.keyboard.press('Escape');
  const invoices = page.getByRole('table', { name: 'Factures' });
  await expect(invoices.getByText('À valider')).toBeVisible();
  await expect(invoices.getByText(/350,00\s€/)).toBeVisible();

  const reader = await publicPage(browser, testInfo, link);
  await expect(reader.page.getByText(/420,00\s€ TTC par mois/)).toBeVisible();
  await sign(reader.page, 'M. Dupont', 'Signer le contrat');
  const download = reader.page.waitForEvent('download');
  await reader.page.getByRole('button', { name: 'Télécharger le PDF' }).click();
  expect((await download).suggestedFilename()).toMatch(/^Contrat-parking_PK\d{5}_signe\.pdf$/);
  await reader.close();

  await page.reload();
  await expect(send).toHaveCount(0);
  const contract = page.getByRole('region', { name: 'Contrat', exact: true });
  await expect(contract.getByText(/^Signé en ligne par M\. Dupont/)).toBeVisible();

  // Nouveau prix : avenant à signer, brouillon déjà préparé inchangé
  await page.getByRole('button', { name: 'Modifier les places' }).click();
  const edit = page.getByRole('dialog', { name: 'Modifier les places' });
  await edit.getByLabel('HT / place / mois *').first().fill('120');
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(
    page.getByRole('region', { name: 'Avenant n° 1' }).getByText('À signer', { exact: true }),
  ).toBeVisible();
  await expect(invoices.getByText(/350,00\s€/)).toBeVisible();

  await page.getByRole('button', { name: 'Arrêter le contrat' }).click();
  await page
    .getByRole('dialog', { name: /^Arrêter le contrat PK/ })
    .getByRole('button', { name: 'Arrêter le contrat' })
    .click();
  await expect(page.getByText('Plus de facture prévue')).toBeVisible();
  await page.getByRole('button', { name: 'Annuler l’arrêt' }).click();
  await expect(page.getByText('Prochaine facture')).toBeVisible();
});

test('particulier : signe, puis renonce au contrat en ligne', async ({ page, browser }, testInfo) => {
  test.slow();
  const client = await newClient(uid(testInfo), 'individual');
  await loginAs(page, 'reception@rts.local');
  await page.goto(`/location/parking/nouveau?client=${client.id}`);
  await page.getByLabel('HT / place / mois *').fill('80');
  await page.getByRole('button', { name: 'Durée fixée' }).click();
  await page.getByLabel('Durée en mois *').fill('3');
  await expect(page.getByText(/Fin le .*, sans reconduction/)).toBeVisible();
  await page.getByRole('button', { name: 'Créer et envoyer le contrat' }).click();
  const link = await page
    .getByRole('dialog', { name: /contrat à signer$/ })
    .getByLabel('Lien', { exact: true })
    .inputValue();

  const reader = await publicPage(browser, testInfo, link);
  await sign(reader.page, client.name, 'Signer le contrat avec obligation de paiement');
  await reader.page.getByRole('button', { name: 'Renoncer au contrat ici' }).click();
  await reader.page.getByRole('button', { name: 'Confirmer la rétractation' }).click();
  await expect(reader.page.getByRole('heading', { name: 'Accusé de réception' })).toBeVisible();
  await reader.close();

  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByText('Rétracté', { exact: true })).toBeVisible();
});
