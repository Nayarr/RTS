import { createClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { loadEnv } from 'vite';
import type { Database } from '../src/types/database';

const env = loadEnv('production', process.cwd(), 'VITE_');
// Comptes de développement créés par supabase/seed.sql (base locale uniquement).
const PASSWORD = 'atelier-dev-2026';

async function login(page: Page, email: string) {
  await page.goto('/connexion');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
}

async function api(email: string) {
  const client = createClient<Database>(
    env.VITE_SUPABASE_URL ?? '',
    env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    {
      auth: { persistSession: false },
    },
  );
  await client.auth.signInWithPassword({ email, password: PASSWORD });
  return client;
}

/** Nouveau navigateur (borne), avec les réglages du projet. */
async function newPage(browser: Browser, { project }: TestInfo) {
  const { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale, timezoneId } =
    project.use;
  const context = await browser.newContext({
    baseURL,
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    locale,
    timezoneId,
  });
  return { page: await context.newPage(), close: () => context.close() };
}

/** Deux forfaits poids lourds propres au test (180 et 270 € HT), désactivés à la fin. */
async function testPackages(id: string) {
  const direction = await api('direction@rts.local');
  const names = [`Forfait barre E2E ${id}`, `Forfait kit E2E ${id}`] as const;
  const { data, error } = await direction
    .from('service_packages')
    .insert([
      { name: names[0], category: 'pl', standard_hours: 2, price: 180 },
      { name: names[1], category: 'pl', standard_hours: 3, price: 270 },
    ])
    .select('id');
  if (error) throw error;
  return {
    names: names as [string, string],
    ids: data.map((row) => row.id),
    remove: () =>
      direction
        .from('service_packages')
        .update({ is_active: false })
        .in(
          'id',
          data.map((row) => row.id),
        ),
  };
}

async function addPackage(page: Page, name: string) {
  await page.getByRole('button', { name: 'Ajouter un forfait' }).click();
  await page.getByRole('dialog', { name: 'Insérer un forfait' }).getByRole('button', { name }).click();
}

test('tout au forfait : prix et total à la création, puis sur la borne ; lignes forfait sur l’OR', async ({
  page,
  browser,
}, testInfo) => {
  // Forfaits créés pour le test, création d'OR depuis le PC
  test.skip(testInfo.project.name.includes('mobile'), 'Création d’OR depuis le PC, borne sur tablette');
  test.slow();
  const id = String(Date.now()).slice(-6);
  const plate = `FO${id}D`;
  const packages = await testPackages(id);
  try {
    await login(page, 'reception@rts.local');
    await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
    await page.goto('/or/nouveau');
    await page.getByLabel('Immatriculation').fill(plate);
    await page.getByLabel('Client', { exact: true }).fill('Transports E2E');
    await addPackage(page, packages.names[0]);
    await addPackage(page, packages.names[1]);
    await expect(page.getByRole('list', { name: 'Forfaits' }).getByRole('listitem')).toHaveCount(2);

    // Signature sur l'écran : forfaits et total au-dessus du cadre
    const card = page.getByRole('region', { name: 'Signature client' });
    const summary = card.getByRole('group', { name: 'Forfaits' });
    await expect(summary).toContainText(packages.names[0]);
    await expect(summary).toContainText(/Total HT\s*450,00\s€/);
    await expect(summary).toContainText(/Total TTC\s*540,00\s€/);

    // Sur la borne : même résumé, total dans la liste
    await card.getByRole('button', { name: 'Sur la borne' }).click();
    await page.getByRole('button', { name: 'Créer l’OR' }).click();
    const panel = page.getByLabel('Signature du client');
    await expect(panel.getByRole('status')).toContainText(/En attente sur la borne/);
    const orderId = new URL(page.url()).pathname.split('/').pop() ?? '';

    const kiosk = await newPage(browser, testInfo);
    await login(kiosk.page, 'signature@rts.local');
    const kioskCard = kiosk.page.getByRole('listitem').filter({ hasText: plate });
    await expect(kioskCard).toContainText(/forfait 180,00\s€ HT/, { timeout: 15_000 });
    await expect(kioskCard).toContainText(/Total TTC\s*540,00\s€/);
    await kioskCard.getByRole('button', { name: /^Signer : Ordre de réparation / }).click();
    const dialog = kiosk.page.getByRole('dialog', { name: /Signature de l’ordre de réparation OR\d{5}/ });
    await expect(dialog.getByRole('group', { name: 'Forfaits' })).toContainText(/Total TTC\s*540,00\s€/);
    await kiosk.close();
    await panel.getByRole('button', { name: 'Annuler la demande' }).click();

    // Travaux effectués : une ligne forfait par forfait, au prix du catalogue, sans tâche en double
    const reception = await api('reception@rts.local');
    const { data: lines } = await reception
      .from('ro_lines')
      .select('line_type, description, unit_price, package_id')
      .eq('repair_order_id', orderId)
      .order('position');
    expect(lines).toEqual([
      { line_type: 'package', description: packages.names[0], unit_price: 180, package_id: packages.ids[0] },
      { line_type: 'package', description: packages.names[1], unit_price: 270, package_id: packages.ids[1] },
    ]);
  } finally {
    await packages.remove();
  }
});

test('OR mixte : lien e-mail avec le prix du forfait et la tâche au temps passé, sans total', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'Forfaits partagés entre navigateurs');
  const id = String(Date.now()).slice(-6);
  const packages = await testPackages(id);
  try {
    const reception = await api('reception@rts.local');
    const { data: order, error } = await reception.rpc('create_repair_order', {
      p_plate: `FM${id}D`,
      p_vehicle_type: 'pl',
      p_client_name: 'Transports E2E',
      p_requested_work: 'Bruit au freinage à l’arrière',
      p_package_ids: [packages.ids[0] ?? ''],
    });
    if (error) throw error;
    const request = await reception.rpc('request_repair_order_signature', {
      p_repair_order_id: order.id,
      p_channel: 'email',
    });
    if (request.error) throw request.error;

    await page.goto(`/d/${(request.data as { token: string }).token}`);
    await expect(page.getByRole('heading', { name: 'ORDRE DE RÉPARATION' })).toBeVisible();
    const summary = page.getByRole('group', { name: 'Forfaits' });
    await expect(summary).toContainText(new RegExp(`${packages.names[0]}\\s*180,00\\s€ HT`));
    await expect(summary).toContainText(/Bruit au freinage à l’arrière\s*au temps passé/);
    await expect(summary).not.toContainText('Total TTC');
  } finally {
    await packages.remove();
  }
});
