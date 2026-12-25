import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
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
  await expect(page.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
}

async function apiAs(email: string) {
  const client = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false } },
  );
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return client;
}

const suffix = (project: string) =>
  `${project.includes('mobile') ? 'M' : 'D'}${String(Date.now()).slice(-7)}`;

test('devis accepté : abandonné avec sa raison, retrouvé dans la liste, rétabli par la direction', async ({
  page,
  browser,
}, testInfo) => {
  const id = suffix(testInfo.project.name);
  const reason = `Véhicule vendu ${id}`;
  const reception = await apiAs('reception@rts.local');
  const { data: quote, error } = await reception.rpc('create_quote', {
    p_client_name: `Client abandon ${id}`,
    p_plate: `AB${id}`,
    p_vehicle_type: 'pl',
  });
  if (error) throw error;
  const line = await reception.from('quote_lines').insert({
    quote_id: quote.id,
    line_type: 'labor',
    description: 'Freinage',
    unit_price: 90,
    quantity: 1,
  });
  if (line.error) throw line.error;
  const accepted = await reception.rpc('set_quote_response', { p_quote_id: quote.id, p_status: 'accepted' });
  if (accepted.error) throw accepted.error;

  await loginAs(page, 'reception@rts.local');
  await page.goto(`/devis/${quote.id}`);
  await page.getByRole('button', { name: 'Abandonner le devis' }).click();
  const dialog = page.getByRole('dialog', { name: /Abandonner/ });
  const submit = dialog.getByRole('button', { name: 'Abandonner le devis' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Raison (obligatoire)').fill(reason);
  await submit.click();
  await expect(page.getByRole('note').filter({ hasText: reason })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abandonner le devis' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rétablir le devis' })).toHaveCount(0);

  await page.goto('/devis');
  const search = page.getByRole('searchbox', { name: 'Rechercher un devis' });
  await search.fill(`AB${id}`);
  await expect(page.getByText('Aucun devis ne correspond.')).toBeVisible();
  await page.getByRole('button', { name: /^Abandonnés/ }).click();
  await expect(page.getByText(reason)).toBeVisible();

  const context = await browser.newContext();
  const directionPage = await context.newPage();
  await loginAs(directionPage, 'direction@rts.local');
  await directionPage.goto(`/devis/${quote.id}`);
  await directionPage.getByRole('button', { name: 'Rétablir le devis' }).click();
  await expect(directionPage.getByText('Devis rétabli')).toBeVisible();
  await expect(directionPage.getByRole('button', { name: 'Abandonner le devis' })).toBeVisible();
  await context.close();
});
