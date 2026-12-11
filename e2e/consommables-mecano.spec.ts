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
  await expect(page.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
}

async function api(email: string) {
  const client = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false } },
  );
  await client.auth.signInWithPassword({ email, password: PASSWORD });
  return client;
}

test('le mécano note une ampoule ajoutée par la direction dans les Réglages', async ({ page }, testInfo) => {
  test.slow();
  const id = `${String(Date.now()).slice(-8)}${testInfo.project.name.includes('mobile') ? 'M' : 'D'}`;
  const bulb = `Ampoule test ${id}`;
  const direction = await api('direction@rts.local');
  const { data: alice } = await direction
    .from('technicians')
    .select('id')
    .eq('display_name', 'Alice')
    .single();
  const order = await direction.rpc('create_repair_order', {
    p_plate: `C${id}`,
    p_vehicle_type: 'pl',
    p_client_name: 'Transports E2E',
    p_requested_work: 'Entretien',
    p_technician_id: alice?.id,
  });
  if (order.error) throw order.error;

  try {
    // Direction : nouvelle ampoule dans les Réglages
    await loginAs(page, 'direction@rts.local');
    await page.goto('/reglages?onglet=consommables');
    const group = page.getByRole('region', { name: 'Ampoules et divers' });
    await group.getByLabel('Nouveau produit (Ampoules et divers) : nom').fill(bulb);
    await group.getByRole('button', { name: 'Ajouter' }).click();
    await expect(group.getByRole('row', { name: bulb })).toBeVisible();
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await expect(page).toHaveURL(/\/connexion$/);

    // Mécano : entre la fiche de contrôle et les échéances, stock à zéro accepté
    await loginAs(page, 'alice@rts.local');
    await page.goto(`/atelier/or/${order.data.id}`);
    const section = page.getByRole('region', { name: 'Consommables' });
    await section.getByRole('button', { name: 'Ajouter un consommable' }).click();
    const dialog = page.getByRole('dialog', { name: 'Consommable utilisé' });
    await dialog.getByRole('button', { name: bulb }).click();
    await dialog.getByRole('button', { name: 'Plus' }).click();
    await dialog.getByRole('button', { name: 'Ajouter 2' }).click();
    await expect(section.getByRole('listitem')).toContainText(bulb);

    const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
    const at = headings.findIndex((title) => title.trim() === 'Consommables');
    expect(headings[at - 1]).toContain('Fiche de contrôle');
    expect(headings[at + 1]).toContain('Échéances');

    const { data } = await direction.from('consumables').select('stock_qty').eq('name', bulb).single();
    expect(data?.stock_qty).toBe(-2);
  } finally {
    await direction.from('consumables').update({ is_active: false }).eq('name', bulb);
  }
});
