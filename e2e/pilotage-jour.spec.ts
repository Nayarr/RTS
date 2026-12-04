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

/** Jour de Paris au format AAAA-MM-JJ, décalé de `days` jours. */
const parisDay = (days = 0) => {
  const date = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(date);
};

test('pilotage : vue « Jour » en Performance et Rentabilité, jour gardé dans l’adresse', async ({ page }) => {
  await loginAs(page, 'direction@rts.local');
  await page.goto('/pilotage/performance');
  await page.getByRole('button', { name: 'Jour', exact: true }).click();
  await expect(page).toHaveURL(/periode=jour$/);
  const day = page.getByLabel('Jour', { exact: true });
  await expect(day).toHaveValue(parisDay());
  await expect(page.getByRole('button', { name: 'Jour suivant' })).toBeDisabled();
  await expect(page.getByText('Présence').first()).toBeVisible();

  await page.getByRole('button', { name: 'Jour précédent' }).click();
  await expect(page).toHaveURL(new RegExp(`jour=${parisDay(-1)}`));
  await expect(day).toHaveValue(parisDay(-1));
  await page.getByRole('button', { name: 'Aujourd’hui' }).click();
  await expect(page).toHaveURL(/periode=jour$/);

  // Calendrier : un jour choisi directement, gardé au rechargement
  await day.fill(parisDay(-7));
  await expect(page).toHaveURL(new RegExp(`jour=${parisDay(-7)}`));
  await page.reload();
  await expect(page.getByLabel('Jour', { exact: true })).toHaveValue(parisDay(-7));

  await page.goto(`/pilotage/rentabilite?periode=jour&jour=${parisDay(-2)}`);
  await expect(page.getByRole('button', { name: 'Jour', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('Jour', { exact: true })).toHaveValue(parisDay(-2));
});
