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

test('la direction ajoute une ligne « Divers », la réception la met sur un devis', async ({
  page,
}, testInfo) => {
  const label = `Câblage ${suffix(testInfo.project.name)}`;
  const direction = await apiAs('direction@rts.local');
  try {
    await loginAs(page, 'direction@rts.local');
    await page.goto('/reglages?onglet=divers');
    const form = page.getByRole('form', { name: 'Nouvelle ligne' });
    await form.getByLabel('Nouvelle ligne : libellé').fill(label);
    await form.getByLabel('Nouvelle ligne : prix de vente HT').fill('80');
    await form.getByRole('button', { name: 'Ajouter' }).click();
    await expect(page.getByRole('listitem', { name: label })).toBeVisible();

    const { data: quote, error } = await direction.rpc('create_quote', {
      p_client_name: `Client ${label}`,
      p_vehicle_type: 'pl',
    });
    if (error) throw error;
    await page.goto(`/devis/${quote.id}`);
    await page.getByRole('button', { name: 'Divers', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Gérer les lignes (direction)' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Carburant\s*Prix à saisir/ })).toBeVisible();
    await page.getByRole('menuitem', { name: new RegExp(label) }).click();
    await expect(page.getByRole('textbox', { name: 'Désignation' }).last()).toHaveValue(label);
    await expect(page.getByRole('textbox', { name: 'Prix unit. HT' }).last()).toHaveValue('80');

    await page.getByRole('button', { name: 'Divers', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: new RegExp(`${label}\\s*Déjà ajoutée`) })).toBeVisible();
  } finally {
    // Liste commune à toute l'appli : la ligne du test est retirée
    await direction.from('misc_lines').delete().eq('label', label);
  }
});
