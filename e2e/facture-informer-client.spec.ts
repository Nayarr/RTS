import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { loadEnv } from 'vite';
import type { Database } from '../src/types/database';
import { sql } from './support/db';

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

test('facture : « Informer le client », facture disponible suggérée, envoi tracé sur la facture et l’OR', async ({
  page,
}, testInfo) => {
  test.slow();
  const id = suffix(testInfo);
  const client = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false } },
  );
  await client.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
  const { data: order, error } = await client.rpc('create_repair_order', {
    p_plate: `FI${id}`,
    p_vehicle_type: 'pl',
    p_client_name: `Informer ${id}`,
    p_requested_work: 'Vidange',
  });
  if (error) throw error;
  await client
    .from('clients')
    .update({ billing_address: '12 rue des Transporteurs, 95190 Goussainville', phone: '06 12 34 56 78' })
    .eq('id', order.client_id ?? '');
  await client.from('ro_lines').insert({
    repair_order_id: order.id,
    kind: 'done',
    line_type: 'labor',
    description: 'Vidange',
    estimated_hours: 1,
  });
  const draft = await client.rpc('build_invoice_draft', { p_repair_order_ids: [order.id] });
  if (draft.error) throw draft.error;

  await loginAs(page, 'reception@rts.local');
  // Brouillon : carte grisée
  await page.goto(`/factures/${draft.data}`);
  const card = page.getByRole('region', { name: 'Informer le client' });
  await expect(card).toContainText('Émets la facture pour l’envoyer.');
  await expect(card.getByRole('button', { name: 'Facture disponible' })).toBeDisabled();

  const issued = await client.rpc('issue_invoice', { p_invoice_id: draft.data });
  if (issued.error) throw issued.error;
  await page.reload();
  const available = card.getByRole('button', { name: 'Facture disponible' });
  await expect(available).toHaveAttribute('data-variant', 'default');
  await expect(card.getByRole('button', { name: 'Véhicule prêt' })).toBeVisible();

  await available.click();
  const dialog = page.getByRole('dialog', { name: 'Facture disponible' });
  const sms = dialog.getByRole('link', { name: /Envoyer par SMS/ });
  await expect(sms).toHaveAttribute('href', /%2Fd%2F/);
  await sms.evaluate((link) => link.addEventListener('click', (event) => event.preventDefault()));
  await sms.click();

  await expect
    .poll(() =>
      sql(
        `select repair_order_id || '|' || client_id from public.client_messages
         where invoice_id = '${draft.data}' and message_type = 'invoice_link' and channel = 'sms'`,
      ),
    )
    .toBe(`${order.id}|${order.client_id}`);
  await page.keyboard.press('Escape');
  await expect(card.getByRole('list', { name: 'Messages déjà envoyés' })).toContainText(
    'Facture disponible · envoyé le',
  );
  await expect(card.getByRole('button', { name: 'Facture disponible' })).toHaveAttribute(
    'data-variant',
    'outline',
  );
});
