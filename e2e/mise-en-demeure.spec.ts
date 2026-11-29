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

/** Facture émise pour un nouveau client, échue depuis un mois, déjà relancée trois fois automatiquement. */
async function createInvoiceWithThreeReminders(plate: string, clientName: string) {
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
  });
  if (error) throw error;
  await client
    .from('clients')
    .update({ billing_address: '12 rue des Transporteurs, 95190 Goussainville' })
    .eq('id', order.client_id ?? '');
  const work = await client.from('ro_lines').insert({
    repair_order_id: order.id,
    kind: 'done',
    line_type: 'labor',
    description: 'Remplacement disques avant',
    estimated_hours: 3,
  });
  if (work.error) throw work.error;
  const draft = await client.rpc('build_invoice_draft', { p_repair_order_ids: [order.id] });
  if (draft.error) throw draft.error;
  const issued = await client.rpc('issue_invoice', { p_invoice_id: draft.data });
  if (issued.error) throw issued.error;
  sql(
    `set rts.migration = 'on'; update public.invoices set issued_at = now() - interval '60 days',
     due_date = current_date - 30 where id = '${draft.data}';
     insert into public.invoice_reminders (invoice_id, auto_level, sent_at) values
       ('${draft.data}', 1, now() - interval '21 days'), ('${draft.data}', 2, now() - interval '14 days'),
       ('${draft.data}', 3, now() - interval '7 days')`,
  );
  return { id: draft.data, number: issued.data, clientId: order.client_id ?? '' };
}

test('mise en demeure : trois relances, lettre préparée, enregistrée puis envoyée en recommandé', async ({
  page,
}, testInfo) => {
  test.slow();
  const id = suffix(testInfo);
  const clientName = `Mise en demeure ${id}`;
  const invoice = await createInvoiceWithThreeReminders(`MD${id}`, clientName);

  await loginAs(page, 'reception@rts.local');
  await page.goto(`/factures/${invoice.id}`);
  const card = page.getByRole('region', { name: 'Relances de paiement' });
  const timeline = card.getByRole('list', { name: 'Relances automatiques' });
  await expect(timeline.getByText('Envoyée')).toHaveCount(3);
  await expect(card).toContainText('Trois relances sans paiement');

  await card.getByRole('button', { name: 'Préparer la mise en demeure' }).click();
  const dialog = page.getByRole('dialog', { name: `Mise en demeure · ${clientName}` });
  await expect(dialog.getByRole('list', { name: 'Factures reprises dans la lettre' })).toContainText(
    invoice.number,
  );
  const text = dialog.getByLabel('Texte de la lettre');
  await expect(text).toHaveValue(/Malgré nos relances des .* la facture/);
  await expect(text).toHaveValue(/article 1344 du Code civil/);
  await text.fill(`${await text.inputValue()}\n\nRéférence dossier ${id}.`);
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();

  await expect
    .poll(() =>
      sql(
        `select count(*) from public.formal_notices where client_id = '${invoice.clientId}'
           and file_id is not null and intro like '%Référence dossier ${id}.%'`,
      ),
    )
    .toBe('1');
  const notices = card.getByRole('list', { name: 'Mises en demeure' });
  await expect(notices).toContainText('À envoyer en recommandé');

  await notices.getByRole('button', { name: 'Marquer envoyée' }).click();
  await page.getByLabel('N° de recommandé (facultatif)').fill(`1A${id}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Marquer envoyée' }).click();
  await expect(notices).toContainText(`Envoyée en recommandé le`);
  await expect(notices).toContainText(`(n° 1A${id})`);

  // Fiche client : la lettre est rangée avec ses documents
  await page.goto(`/clients/${invoice.clientId}`);
  await expect(page.getByRole('region', { name: 'Mises en demeure' })).toContainText(`(n° 1A${id})`);
});
