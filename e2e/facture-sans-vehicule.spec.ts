import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { loadEnv } from 'vite';
import type { Database } from '../src/types/database';
import { fillNewProClient } from './support/new-client';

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

test('direction : facture sans véhicule, client créé, ligne ajoutée, facture émise', async ({
  page,
}, testInfo) => {
  const clientName = `Client comptoir ${suffix(testInfo.project.name)}`;
  await loginAs(page, 'direction@rts.local');
  await page.goto('/factures');
  await page.getByRole('button', { name: 'Facture sans véhicule' }).click();
  const dialog = page.getByRole('dialog', { name: 'Facture sans véhicule' });
  await dialog.getByLabel('Client', { exact: true }).fill(clientName);
  await dialog.getByRole('button', { name: 'Créer le brouillon' }).click();
  await expect(dialog.getByText(/Client inconnu/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Nouveau client' }).click();
  await expect(dialog.getByLabel('Raison sociale *')).toHaveValue(clientName);
  await fillNewProClient(dialog);
  await dialog.getByRole('button', { name: 'Créer le client' }).click();

  await expect(page.getByRole('heading', { name: 'FACTURE', exact: true })).toBeVisible();
  await expect(page.getByText(clientName).first()).toBeVisible();
  await expect(page.getByText('Véhicule :')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Désignation' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Ajouter une ligne' }).click();
  await page.getByRole('textbox', { name: 'Désignation' }).fill('Bidon d’huile 5 L');
  await page.getByRole('textbox', { name: 'Désignation' }).blur();
  const price = page.getByRole('textbox', { name: 'Prix unit. HT' });
  await price.fill('40');
  await price.blur();
  await expect(page.getByLabel('Totaux')).toContainText('48,00 €');

  await page.getByRole('button', { name: 'Émettre la facture' }).click();
  await page
    .getByRole('dialog', { name: 'Émettre définitivement cette facture ?' })
    .getByRole('button', { name: 'Émettre la facture' })
    .click();
  await expect(page.getByText(/Facture émise : elle ne se modifie plus/)).toBeVisible();
});

test('réception : ni bouton, ni création par l’API', async ({ page }, testInfo) => {
  await loginAs(page, 'reception@rts.local');
  await page.goto('/factures');
  await expect(page.getByRole('button', { name: 'Facture groupée' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Facture sans véhicule' })).toHaveCount(0);
  const reception = await apiAs('reception@rts.local');
  const { error } = await reception.rpc('create_free_invoice', {
    p_client_name: `Refusé ${suffix(testInfo.project.name)}`,
  });
  expect(error?.message).toContain('Seule la direction');
});
