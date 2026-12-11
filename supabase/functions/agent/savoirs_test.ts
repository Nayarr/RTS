import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import type { SupabaseClient } from '@supabase/supabase-js';
import { toolAllowed } from './access.ts';
import { ACTION_TOOLS } from './actions.ts';
import { DISPLAY_DEFINITIONS } from './display.ts';
import { METHOD_NAMES, methodText } from './methods.ts';
import { runTool, TOOLS } from './tools.ts';
import { EM_DASH } from './prompt.ts';

function fakeDb(data: unknown) {
  const calls: { name: string; args: unknown }[] = [];
  const db = {
    rpc: (name: string, args?: unknown) => {
      calls.push({ name, args });
      return Promise.resolve({ data, error: null });
    },
  } as unknown as SupabaseClient;
  return { db, calls };
}

Deno.test('historique des pannes : mots transmis, statut lisible', async () => {
  const { db, calls } = fakeDb({ nombre: 1, ordres: [{ numero: 'OR00488', statut: 'work_done' }] });
  const result = await runTool(db, 'historique_pannes', { mots: 'vanne EGR', marque: 'Volvo' });
  assertEquals(calls, [{
    name: 'search_repair_history',
    args: { p_query: 'vanne EGR', p_brand: 'Volvo', p_plate: null },
  }]);
  assertEquals(JSON.parse(result.content).ordres[0].statut, 'terminé atelier');
});

Deno.test('documentation : extraits avec leur page, fiche de la marque reconnue', async () => {
  const { db } = fakeDb([{ title: 'Manuel FH', page: 12, content: 'Pression du circuit', rank: 1 }]);
  const { content } = await runTool(db, 'documentation_technique', {
    question: 'circuit air',
    marque: 'Volvo',
    type: 'pl',
  });
  const found = JSON.parse(content);
  assertEquals(found.documents, [{ document: 'Manuel FH', page: 12, extrait: 'Pression du circuit' }]);
  assertStringIncludes(found.fiche_marque, 'Volvo');
  assertStringIncludes(found.fiche_diagnostic, 'FICHE DE DIAGNOSTIC');
});

Deno.test('documentation : aucun document, dit clairement, sans marque inventée', async () => {
  const { content } = await runTool(fakeDb([]).db, 'documentation_technique', { question: 'boîte' });
  const found = JSON.parse(content);
  assertStringIncludes(found.documents, 'Aucun document');
  assert(!('fiche_marque' in found));
});

Deno.test('méthodes : outils cités réels, direction seulement, méthode inconnue refusée', async () => {
  const names = new Set([...TOOLS, ...ACTION_TOOLS, ...DISPLAY_DEFINITIONS].map((tool) => tool.name));
  for (const method of METHOD_NAMES) {
    const text = methodText(method);
    assert(!text.includes(EM_DASH), method);
    for (const [, name] of text.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)) {
      assert(names.has(name!) || name === 'chiffre_affaires', `${method} cite ${name}`);
    }
    assertEquals((await runTool(fakeDb(null).db, 'methode', { nom: method })).content, text);
  }
  assert((await runTool(fakeDb(null).db, 'methode', { nom: 'autre' })).is_error);
  assert(!toolAllowed('methode', false));
  for (const name of ['historique_pannes', 'documentation_technique']) assert(toolAllowed(name, false), name);
});
