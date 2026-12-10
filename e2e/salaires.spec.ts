import { expect, test, type Page } from '@playwright/test';

// Comptes de développement créés par supabase/seed.sql (base locale uniquement).
const PASSWORD = 'atelier-dev-2026';

async function loginAs(page: Page, email: string) {
  await page.goto('/connexion');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
}

test('la direction saisit un salaire : la marge apparaît dans Performance', async ({ page }) => {
  await loginAs(page, 'direction@rts.local');
  await page.goto('/equipe');
  // Un employé par projet : ordinateur et téléphone tournent en parallèle sur la même base.
  const [fullName, name] = test.info().project.name.includes('mobile')
    ? ['Bruno Petit', 'Bruno']
    : ['Alice Martin', 'Alice'];
  await page.getByRole('button', { name: `Actions pour ${fullName}` }).click();
  await page.getByRole('menuitem', { name: /Modifier/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Coût par mois (€)').fill('3100');
  await dialog.getByLabel('À partir du').fill('2026-01-01');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/pilotage/performance');
  const card = page.getByRole('article', { name, exact: true });
  await expect(card.getByLabel('Marge')).toContainText('Salaire');

  // Saisie supprimée : « à saisir » revient
  await page.goto('/equipe');
  await page.getByRole('button', { name: `Actions pour ${fullName}` }).click();
  await page.getByRole('menuitem', { name: /Modifier/ }).click();
  await dialog.getByRole('button', { name: 'Supprimer le salaire du 01/01/2026' }).click();
  await expect(dialog.getByRole('list', { name: 'Salaires enregistrés' })).toBeHidden();
});
