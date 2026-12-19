import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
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

const suffix = (testInfo: TestInfo) =>
  `${testInfo.project.name.includes('mobile') ? 'M' : 'D'}${String(Date.now()).slice(-7)}`;

/** Cinq factures émises de 108 € TTC (1 h à 90 € HT) pour un même client (API : réception). */
async function createFiveInvoices(id: string) {
  const client = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false } },
  );
  await client.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
  const numbers: string[] = [];
  let clientId = '';
  for (let n = 1; n <= 5; n++) {
    const { data: order, error } = await client.rpc('create_repair_order', {
      p_plate: `${n}${id}`,
      p_vehicle_type: 'pl',
      p_client_name: `Client règlement ${id}`,
      p_requested_work: 'Freinage',
    });
    if (error) throw error;
    clientId = order.client_id ?? '';
    await client
      .from('clients')
      .update({ billing_address: '12 rue des Transporteurs, 95190 Goussainville' })
      .eq('id', clientId);
    const work = await client.from('ro_lines').insert({
      repair_order_id: order.id,
      kind: 'done',
      line_type: 'labor',
      description: 'Contrôle freinage',
      estimated_hours: 1,
    });
    if (work.error) throw work.error;
    const draft = await client.rpc('build_invoice_draft', { p_repair_order_ids: [order.id] });
    if (draft.error) throw draft.error;
    const issued = await client.rpc('issue_invoice', { p_invoice_id: draft.data });
    if (issued.error) throw issued.error;
    numbers.push(issued.data);
  }
  return { clientId, numbers };
}

test('cinq factures réglées par quatre virements qui ne tombent pas juste, puis un virement annulé', async ({
  page,
}, testInfo) => {
  test.slow();
  const { clientId, numbers } = await createFiveInvoices(suffix(testInfo));
  const [f1 = '', f2 = ''] = numbers;

  await loginAs(page, 'direction@rts.local');
  await page.goto(`/clients/${clientId}`);
  const receipts = page.getByRole('region', { name: 'Règlements reçus' }).getByRole('listitem');
  await expect(page.getByText('Aucun règlement.')).toBeVisible();

  const dialog = page.getByRole('dialog', { name: 'Encaisser un règlement' });
  const save = dialog.getByRole('button', { name: 'Enregistrer le règlement' });
  const collect = async (amount: string, reference: string) => {
    await page.getByRole('button', { name: 'Encaisser', exact: true }).click();
    await dialog.getByLabel('Montant reçu (€)').fill(amount);
    await dialog.getByLabel('Référence (facultatif)').fill(reference);
  };

  // 1er virement : F1 soldée, F2 à moitié. Décocher F2 bloque l'enregistrement.
  await collect('162', 'VIR 1');
  await expect(dialog.getByLabel(`Montant réglé sur ${f1}`)).toHaveValue('108');
  await expect(dialog.getByLabel(`Montant réglé sur ${f2}`)).toHaveValue('54');
  await testInfo.attach('fenetre', { body: await page.screenshot(), contentType: 'image/png' });
  const second = dialog.getByRole('checkbox', { name: new RegExp(`^${f2}`) });
  await second.uncheck();
  await expect(dialog.getByRole('status')).toContainText(/Il reste 54,00\s€ à répartir/);
  await expect(save).toBeDisabled();
  await second.check();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(receipts).toHaveCount(1);
  await expect(receipts.first()).toContainText(/162,00\s€/);

  for (const [amount, reference] of [
    ['162', 'VIR 2'],
    ['162', 'VIR 3'],
    ['54', 'VIR 4'],
  ] as const) {
    await collect(amount, reference);
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(receipts.filter({ hasText: reference })).toHaveCount(1);
  }
  // Tout est soldé : plus rien à encaisser
  await expect(page.getByRole('button', { name: 'Encaisser', exact: true })).toHaveCount(0);
  await expect(receipts).toHaveCount(4);
  await testInfo.attach('fiche', {
    body: await page.getByRole('region', { name: 'Règlements reçus' }).screenshot(),
    contentType: 'image/png',
  });

  // La facture réglée par deux virements dit d'où vient chaque part
  await receipts
    .filter({ hasText: 'VIR 1' })
    .getByRole('link', { name: new RegExp(`^${f2}`) })
    .click();
  const payments = page.getByRole('list', { name: 'Paiements' }).getByRole('listitem');
  await expect(payments).toHaveCount(2);
  await expect(payments.first()).toContainText(/Part d’un règlement de 162,00\s€, avec/);

  // Annuler le premier virement depuis la facture : F1 et F2 redeviennent dues
  await payments
    .filter({ hasText: 'VIR 1' })
    .getByRole('button', { name: /Annuler le paiement/ })
    .click();
  const confirm = page.getByRole('dialog', { name: /Annuler le règlement de 162,00\s€ \?/ });
  await expect(confirm).toContainText(f1);
  await confirm.getByRole('button', { name: 'Annuler le règlement' }).click();
  await expect(page.getByLabel('Solde')).toContainText(/Reste dû\s*54,00\s€/);

  await page.goto(`/clients/${clientId}`);
  await expect(receipts.filter({ hasText: 'VIR 1' })).toContainText('Annulé');
  await expect(page.getByRole('status').filter({ hasText: 'Impayés' })).toContainText(/162,00\s€/);
});
