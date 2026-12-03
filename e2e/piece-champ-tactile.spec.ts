import { createClient } from '@supabase/supabase-js';
import { expect, test, type Locator, type Page } from '@playwright/test';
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

/** Tap (mobile) ou clic (bureau) réel au centre du champ mesuré avant le contact, puis frappe au clavier. */
async function touchAndType(page: Page, field: Locator, text: string, touch: boolean) {
  await field.scrollIntoViewIfNeeded();
  await expect(field).toBeInViewport();
  // Fenêtre encore animée ou en défilement : on attend que le champ ne bouge plus
  let box = await field.boundingBox();
  await expect
    .poll(async () => {
      const previous = box;
      box = await field.boundingBox();
      return previous !== null && box !== null && previous.x === box.x && previous.y === box.y;
    })
    .toBe(true);
  if (!box) throw new Error('Champ invisible');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.keyboard.type(text);
}

for (const where of ['OR', 'devis'] as const) {
  test(`pièce (${where}) : liste de la base ouverte, la saisie tapée dans « Réf. fabricant » y reste`, async ({
    page,
  }, testInfo) => {
    const touch = testInfo.project.name.includes('mobile');
    const id = `${String(Date.now()).slice(-6)}${touch ? 'M' : 'D'}${where === 'OR' ? 'O' : 'Q'}`;
    sql(`insert into public.parts (designation, manufacturer_ref, brand, sale_price)
         values ('Filtre tactile ${id}', 'CAT-${id}', 'Mann', 30)`);
    await loginAs(page, 'reception@rts.local');
    if (where === 'OR') {
      const reception = createClient<Database>(
        env.VITE_SUPABASE_URL ?? '',
        env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
        { auth: { persistSession: false } },
      );
      await reception.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
      const { data: order, error } = await reception.rpc('create_repair_order', {
        p_plate: `PT${id}`,
        p_vehicle_type: 'pl',
        p_client_name: 'Transports E2E',
        p_requested_work: 'Filtres',
      });
      if (error) throw error;
      await page.goto(`/or/${order.id}`);
    } else {
      await page.goto('/devis/nouveau');
      await page.getByLabel('Client').fill('Transports E2E');
      await page.getByRole('button', { name: 'Créer le devis' }).click();
      await expect(page.getByRole('heading', { name: 'DEVIS', exact: true, level: 2 })).toBeVisible({
        timeout: 15_000,
      });
    }
    await page.getByRole('button', { name: 'Ajouter une pièce' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Ajouter une pièce' });
    await dialog.getByLabel('Désignation').fill(`Filtre tactile ${id}`);
    const suggestions = dialog.getByRole('list', { name: 'Pièces de la base' });
    await expect(suggestions).toBeVisible();

    await touchAndType(page, dialog.getByLabel('Réf. fabricant'), `REF-${id}`, touch);
    await expect(suggestions).toBeHidden();
    await expect(dialog.getByLabel('Réf. fabricant')).toHaveValue(`REF-${id}`);
    await expect(dialog.getByLabel('Réf. constructeur')).toHaveValue('');
  });
}
