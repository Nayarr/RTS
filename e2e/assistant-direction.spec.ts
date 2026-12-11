import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { loadEnv } from 'vite';
import type { Database } from '../src/types/database';

const env = loadEnv('production', process.cwd(), 'VITE_');
// Comptes de développement créés par supabase/seed.sql (base locale uniquement).
const PASSWORD = 'atelier-dev-2026';
const ANSWER = 'Ce mois-ci, 12 450 euros hors taxes sur 18 factures.';
const BRIEFING =
  'Transports Moreau doit 4 380 euros depuis le 12 septembre.\nSix OR au programme aujourd’hui.';

async function loginAs(page: Page, email: string) {
  await page.goto('/connexion');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible();
}

async function setAgentEnabled(enabled: boolean) {
  const api = createClient<Database>(env.VITE_SUPABASE_URL ?? '', env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '', {
    auth: { persistSession: false },
  });
  await api.auth.signInWithPassword({ email: 'direction@rts.local', password: PASSWORD });
  const { error } = await api.from('app_settings').update({ agent_enabled: enabled }).eq('id', true);
  if (error) throw error;
}

/**
 * Voix du navigateur simulée : le texte lu est gardé dans window.__spoken. Le point du jour est
 * noté comme déjà écouté aujourd'hui : il ne se lit pas tout seul à l'ouverture.
 */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    localStorage.setItem('rts-point-du-jour-ecoute', JSON.stringify({ day, at: now.toISOString() }));
    const spoken: string[] = [];
    Object.assign(window, { __spoken: spoken });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (utterance: SpeechSynthesisUtterance) => {
          spoken.push(utterance.text);
          utterance.onend?.(new Event('end') as SpeechSynthesisEvent);
        },
        cancel: () => undefined,
        getVoices: () => [],
      },
    });
  });
}

/** Dictée simulée : le micro « entend » la phrase donnée. */
async function fakeDictation(page: Page, phrase: string) {
  await page.addInitScript((heard) => {
    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      maxAlternatives = 1;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [Object.assign([{ transcript: heard }], { isFinal: true })],
          });
          this.onend?.();
        }, 200);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    // Chromium a aussi sa propre reconnaissance, sans préfixe : les deux sont remplacées
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
      Object.defineProperty(window, name, { configurable: true, writable: true, value: FakeRecognition });
    }
  }, phrase);
}

/**
 * Assistant simulé (la clé de l'API n'existe pas en test) : la fonction répond, puis la page relit
 * la conversation et sa question dans la base, simulées elles aussi.
 */
async function simulateAgent(page: Page) {
  const requests: Record<string, unknown>[] = [];
  const briefings: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/agent', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (body.briefing) {
      briefings.push(body);
      const text = body.refresh ? 'Rien d’urgent ce matin.' : BRIEFING;
      await route.fulfill({
        json: {
          briefing: {
            day: '2026-10-09',
            text,
            tools: ['factures_impayees', 'atelier_aujourdhui'],
            updated_at: new Date().toISOString(),
          },
        },
      });
      return;
    }
    requests.push(body);
    await route.fulfill({
      json: { conversation_id: 'c0000000-e2e0-0000-0000-000000000001', turn_id: 't1', answer: ANSWER },
    });
  });
  await page.route('**/rest/v1/agent_conversations?*', (route) =>
    route.fulfill({
      json: requests.length
        ? [
            {
              id: 'c0000000-e2e0-0000-0000-000000000001',
              title: String(requests[0]?.question),
              updated_at: new Date().toISOString(),
            },
          ]
        : [],
    }),
  );
  await page.route('**/rest/v1/agent_turns?*', (route) =>
    route.fulfill({
      json: requests.map((request, index) => ({
        id: `t${index + 1}`,
        conversation_id: 'c0000000-e2e0-0000-0000-000000000001',
        question: request.question,
        answer: ANSWER,
        spoken: request.spoken,
        tools: ['chiffres_du_mois', 'factures_impayees'],
        created_at: new Date().toISOString(),
      })),
    }),
  );
  return { requests, briefings };
}

test('direction : Agent Direction activé dans les réglages', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'Réglage global : une seule fois');
  await setAgentEnabled(false);
  try {
    await loginAs(page, 'direction@rts.local');
    await page.goto('/reglages?onglet=atelier');
    const toggle = page.getByRole('switch', { name: 'Agent Direction' });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Réglages de l’atelier enregistrés')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Agent Direction' })).toBeChecked();
  } finally {
    await setAgentEnabled(false);
  }
});

test('onglet du menu, question proposée : réponse affichée avec ses sources et lue à voix haute', async ({
  page,
}, testInfo) => {
  await fakeSpeech(page);
  const { requests } = await simulateAgent(page);
  await loginAs(page, 'direction@rts.local');
  if (testInfo.project.name.includes('mobile')) await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name: /Agent Direction/ }).click();
  await expect(page).toHaveURL(/\/agent-direction$/);

  await expect(page.getByRole('region', { name: 'Point du jour' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Assistant prêt' })).toBeVisible();
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await page.getByRole('button', { name: 'Combien on a facturé ce mois-ci ?' }).click();

  await expect(page.getByText(ANSWER)).toBeVisible();
  await expect(page.getByText('Sources : chiffres du mois, factures impayées')).toBeVisible();
  expect(requests).toEqual([{ question: 'Combien on a facturé ce mois-ci ?', spoken: false }]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken))
    .toEqual([ANSWER]);

  // Discussion ajoutée au bandeau (dans un tiroir sur téléphone)
  if (testInfo.project.name.includes('mobile'))
    await page.getByRole('button', { name: 'Discussions' }).click();
  await expect(
    page
      .getByRole('complementary', { name: 'Discussions' })
      .getByRole('region', { name: 'Aujourd’hui' })
      .getByRole('button', { name: /^Combien on a facturé/ }),
  ).toHaveAttribute('aria-current', 'true');
});

test('point du jour à l’ouverture : affiché, écouté, refait, masqué pendant une conversation, nouvelle conversation vide', async ({
  page,
}) => {
  await fakeSpeech(page);
  const { briefings } = await simulateAgent(page);
  await loginAs(page, 'direction@rts.local');
  await page.goto('/agent-direction');

  const card = page.getByRole('region', { name: 'Point du jour' });
  await expect(card.getByText(/Transports Moreau doit 4 380 euros/)).toBeVisible();
  await expect(card.getByText('Sources : factures impayées, atelier du jour')).toBeVisible();
  // Point lu phrase par phrase
  await card.getByRole('button', { name: 'Réécouter' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken))
    .toEqual([
      'Transports Moreau doit 4 380 euros depuis le 12 septembre.',
      'Six OR au programme aujourd’hui.',
    ]);

  await card.getByRole('button', { name: 'Refaire le point avec les données du moment' }).click();
  await expect(card.getByText('Rien d’urgent ce matin.')).toBeVisible();
  expect(briefings).toEqual([{ briefing: true }, { briefing: true, refresh: true }]);

  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await page.getByRole('button', { name: 'Combien on a facturé ce mois-ci ?' }).click();
  await expect(page.getByText(ANSWER)).toBeVisible();
  await expect(card).toBeHidden();
  // Nouvelle conversation : page vide prête pour une question ; « Point du jour » le rouvre
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await expect(page.getByText(ANSWER)).toBeHidden();
  await expect(card).toBeHidden();
  await expect(page.getByRole('list', { name: 'Exemples de questions' })).toBeVisible();
  await page.getByRole('button', { name: 'Point du jour', exact: true }).click();
  await expect(card.getByText('Rien d’urgent ce matin.')).toBeVisible();
});

test('question à la voix : orbe à l’écoute, question envoyée comme posée à la voix', async ({ page }) => {
  await fakeSpeech(page);
  await fakeDictation(page, 'qui nous doit de l’argent ?');
  const { requests } = await simulateAgent(page);
  await loginAs(page, 'direction@rts.local');
  await page.goto('/agent-direction');

  await page.getByRole('button', { name: 'Poser la question à la voix' }).click();
  await expect(page.getByRole('img', { name: 'Assistant à l’écoute' })).toBeVisible();
  await expect(page.getByText(ANSWER)).toBeVisible();
  expect(requests).toEqual([{ question: 'Qui nous doit de l’argent ?', spoken: true }]);
});

test('agent sans clé configurée : message clair, question gardée pour la renvoyer', async ({ page }) => {
  await loginAs(page, 'direction@rts.local');
  await page.goto('/agent-direction');
  const question = page.getByRole('textbox', { name: 'Question à l’agent' });
  await question.fill('Combien de rendez-vous demain ?');
  await question.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Assistant pas encore configuré');
  await expect(
    page.getByRole('region', { name: 'Point du jour' }).getByText(/Point du jour indisponible/),
  ).toBeVisible();
  await expect(question).toHaveValue('Combien de rendez-vous demain ?');
});

test('ancienne adresse Pilotage › Assistant : renvoyée vers Agent Direction', async ({ page }) => {
  await loginAs(page, 'direction@rts.local');
  await page.goto('/pilotage/assistant');
  await expect(page).toHaveURL(/\/agent-direction$/);
});

test('réception : Agent Direction et mails reçus dans le menu ; technicien : pas d’agent', async ({
  page,
}, testInfo) => {
  const mobile = testInfo.project.name.includes('mobile');
  await loginAs(page, 'reception@rts.local');
  if (mobile) await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('link', { name: /Agent Direction/ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Mails reçus' })).toHaveCount(1);

  await page.goto('/');
  if (mobile) await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Se déconnecter' }).first().click();
  // Déconnexion terminée (session effacée) avant de se reconnecter
  await expect(page.getByLabel('E-mail')).toBeVisible();
  await loginAs(page, 'alice@rts.local');
  await expect(page.getByRole('link', { name: /Agent Direction/ })).toHaveCount(0);
  await page.goto('/agent-direction');
  await expect(page.getByText('Accès refusé')).toBeVisible();
});
