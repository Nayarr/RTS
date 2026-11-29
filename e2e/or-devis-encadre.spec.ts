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
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
}

test('fiche OR : le devis se prépare puis se rouvre depuis l’encadré de l’immatriculation', async ({
  page,
}, testInfo) => {
  const id = `${String(Date.now()).slice(-6)}${testInfo.project.name.includes('mobile') ? 'M' : 'D'}`;
  const reception = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    {
      auth: { persistSession: false },
    },
  );
  await reception.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
  const { data: order, error } = await reception.rpc('create_repair_order', {
    p_plate: `DE${id}`,
    p_vehicle_type: 'pl',
    p_client_name: 'Transports E2E',
    p_requested_work: 'Freinage',
  });
  if (error) throw error;

  await loginAs(page, 'reception@rts.local');
  await page.goto(`/or/${order.id}`);
  const header = page.getByRole('region', { name: 'Véhicule et demande' });
  const slot = header.getByLabel('Devis de l’OR');
  await expect(slot.getByRole('button', { name: 'Préparer le devis' })).toBeVisible();
  // Plus de bouton du devis dans la barre du haut : seulement dans l'encadré et la carte « Devis »
  await expect(page.getByRole('button', { name: 'Préparer le devis' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Dupliquer/ })).toBeVisible();

  await slot.getByRole('button', { name: 'Préparer le devis' }).click();
  await expect(page).toHaveURL(/\/devis\//);
  const quoteUrl = page.url();

  await page.goto(`/or/${order.id}`);
  const link = slot.getByRole('link', { name: /^Devis / });
  await expect(link).toBeVisible();
  await expect(slot).toContainText(/À faire|En cours/);
  await link.click();
  await expect(page).toHaveURL(quoteUrl);
});
