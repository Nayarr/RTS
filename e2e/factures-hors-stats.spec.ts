import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { loadEnv } from 'vite';
import type { Database } from '../src/types/database';

const env = loadEnv('production', process.cwd(), 'VITE_');
const PASSWORD = 'atelier-dev-2026';

async function loginAs(page: Page, email: string) {
  await page.goto('/connexion');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
}

/** Brouillon de facture d'un OR terminé (API, comme la réception). */
async function createDraft(plate: string, clientName: string) {
  const client = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false } },
  );
  await client.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
  const { data: order, error } = await client.rpc('create_repair_order', {
    p_plate: plate,
    p_vehicle_type: 'pl',
    p_client_name: clientName,
    p_requested_work: 'Freinage',
    p_mileage: 184320,
  });
  if (error) throw error;
  const draft = await client.rpc('build_invoice_draft', { p_repair_order_ids: [order.id] });
  if (draft.error) throw draft.error;
  return draft.data;
}

test('la direction sort une facture des statistiques, puis la remet', async ({ page }, testInfo) => {
  test.slow();
  const id = `${testInfo.project.name.includes('mobile') ? 'M' : 'D'}${String(Date.now()).slice(-7)}`;
  const clientName = `Client hors stats ${id}`;
  const invoiceId = await createDraft(`H${id}`, clientName);

  await loginAs(page, 'direction@rts.local');
  await page.goto(`/factures/${invoiceId}`);
  const card = page.getByRole('region', { name: 'Statistiques' });
  await card.getByRole('button', { name: 'Ne pas compter dans les stats' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Motif (facultatif)').fill('Facture de formation');
  await dialog.getByRole('button', { name: 'Ne pas compter' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText('Motif : Facture de formation')).toBeVisible();

  // Liste : filtre et pastille
  await page.goto('/factures');
  await page.getByRole('button', { name: /^Hors stats/ }).click();
  await page.getByLabel('Rechercher une facture').fill(clientName);
  await expect(page.getByText(clientName).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Hors stats', { exact: true }).filter({ visible: true }).last()).toBeVisible();

  // Réception : la pastille, pas le bouton
  await page.getByRole('button', { name: 'Se déconnecter' }).first().click();
  await expect(page).toHaveURL(/\/connexion$/);
  await loginAs(page, 'reception@rts.local');
  await page.goto(`/factures/${invoiceId}`);
  await expect(page.getByText('Hors stats', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remettre dans les stats' })).toHaveCount(0);

  // Remise dans les statistiques
  await page.getByRole('button', { name: 'Se déconnecter' }).first().click();
  await expect(page).toHaveURL(/\/connexion$/);
  await loginAs(page, 'direction@rts.local');
  await page.goto(`/factures/${invoiceId}`);
  await page.getByRole('button', { name: 'Remettre dans les stats' }).click();
  await expect(page.getByRole('button', { name: 'Ne pas compter dans les stats' })).toBeVisible();
  await expect(page.getByText('Hors stats', { exact: true })).toHaveCount(0);
});
