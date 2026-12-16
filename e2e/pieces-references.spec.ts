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
  `${testInfo.project.name.includes('mobile') ? 'M' : 'D'}${String(Date.now()).slice(-6)}`;

interface PartLine {
  designation: string;
  ref: string;
  oem: string;
  brand: string;
  supplier: string;
  purchase: string;
}

async function addOrPart(page: Page, line: PartLine) {
  const parts = page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole('heading', { name: 'Pièces' }) });
  await parts.getByRole('button', { name: 'Ajouter une pièce' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ajouter une pièce' });
  await dialog.getByLabel('Désignation').fill(line.designation);
  await dialog.getByLabel('Réf. fabricant').fill(line.ref);
  await dialog.getByLabel('Réf. constructeur').fill(line.oem);
  await dialog.getByLabel('Marque').fill(line.brand);
  await dialog.getByLabel('Fournisseur').fill(line.supplier);
  await dialog.getByLabel('Prix d’achat HT (€)').fill(line.purchase);
  await dialog.getByLabel('Prix de vente HT (€)').fill('25');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();
}

test('OR : même référence constructeur, autre marque et désignation : une seule pièce, deux achats', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'Fiche OR du bureau');
  const id = suffix(testInfo);
  const api = createClient<Database>(env.VITE_SUPABASE_URL ?? '', env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '', {
    auth: { persistSession: false },
  });
  await api.auth.signInWithPassword({ email: 'reception@rts.local', password: PASSWORD });
  const { data: order, error } = await api.rpc('create_repair_order', {
    p_plate: `PR${id}`,
    p_vehicle_type: 'pl',
    p_client_name: `Client pièce ${id}`,
    p_requested_work: 'Vidange',
  });
  if (error) throw error;
  const designation = `Filtre ${id}`;
  const oem = `50-${id}`;
  const first = `MANN-${id}`;
  const second = `HENGST-${id}`;
  const supplier = `Distri ${id}`;

  await loginAs(page, 'reception@rts.local');
  await page.goto(`/or/${order.id}`);
  await addOrPart(page, { designation, ref: first, oem, brand: 'Mann', supplier, purchase: '11,60' });
  await addOrPart(page, {
    designation: `Filtre huile moteur ${id}`,
    ref: second,
    oem: oem.replace('-', ' '),
    brand: 'Hengst',
    supplier,
    purchase: '12,40',
  });

  // Une pièce : la référence constructeur et les deux références de marque ; deux achats
  const piece = () =>
    sql(
      `select part_id from public.part_references where kind = 'oem' and ref_key = public.normalize_key('${oem}')`,
    );
  await expect.poll(piece).not.toBe('');
  await expect
    .poll(() => sql(`select count(*) from public.parts where designation like 'Filtre%${id}'`))
    .toBe('1');
  await expect
    .poll(() =>
      sql(`select string_agg(coalesce(brand, '') || ' ' || ref, ', ' order by kind desc, brand)
           from public.part_references where part_id = '${piece()}'`),
    )
    .toBe(`${oem}, Hengst ${second}, Mann ${first}`);
  await expect
    .poll(() =>
      sql(`select string_agg(unit_price::text, ',' order by unit_price) from public.part_purchases
           where part_id = '${piece()}'`),
    )
    .toBe('11.60,12.40');
});
