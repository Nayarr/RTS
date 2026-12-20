import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedFunctions, importedFiles, listFunctions, referenceCommits } from './fonctions-modifiees.mjs';

const filesOf = (name) => importedFiles(`supabase/functions/${name}/index.ts`);
const changed = (...files) => changedFunctions(listFunctions(), files, filesOf);
const run = (id, conclusion, day) => ({
  id,
  conclusion,
  head_sha: `sha${id}`,
  run_started_at: `2026-12-${day}T10:00:00Z`,
});

test('_shared n’est pas une fonction à envoyer', () => {
  assert.ok(listFunctions().includes('knowledge-ingest'));
  assert.ok(!listFunctions().includes('_shared'));
});

test('rien à envoyer quand seule une migration change', () => {
  assert.deepEqual(changed('supabase/migrations/20270414090000_reference_vehicule_lignes.sql'), []);
});

test('une fonction est envoyée quand son code ou ses dépendances changent', () => {
  assert.deepEqual(changed('supabase/functions/vat-check/vat.ts'), ['vat-check']);
  assert.deepEqual(changed('supabase/functions/vat-check/deno.json'), ['vat-check']);
});

test('un fichier partagé entraîne toutes les fonctions qui l’importent', () => {
  assert.deepEqual(changed('supabase/functions/mail-send/mail.ts'), ['auto-mails', 'mail-send', 'relances']);
  // Import indirect : mail-inbox passe par agent/tools.ts
  assert.deepEqual(changed('supabase/functions/diagnostic/brands.ts'), ['agent', 'diagnostic', 'mail-inbox']);
});

test('un test modifié n’envoie rien', () => {
  assert.deepEqual(changed('supabase/functions/knowledge-ingest/chunks_test.ts'), []);
});

test('config.toml modifié : toutes les fonctions', () => {
  assert.deepEqual(changed('supabase/config.toml'), listFunctions());
});

test('imports sur plusieurs lignes, sans nom et dynamiques', () => {
  const sources = {
    'f/index.ts': "import {\n  a,\n} from './a.ts';\nimport './b.ts';\nawait import('../g/c.ts');",
    'f/a.ts': "import { z } from 'zod';",
    'f/b.ts': "export * from './a.ts';",
    'g/c.ts': '',
  };
  assert.deepEqual([...importedFiles('f/index.ts', (file) => sources[file])].sort(), [
    'f/a.ts',
    'f/b.ts',
    'f/index.ts',
    'g/c.ts',
  ]);
});

test('comparaison avec la dernière réussie et les interrompues qui l’ont suivie', () => {
  const runs = [
    run(1, 'success', '10'),
    run(4, null, '20'),
    run(3, 'failure', '19'),
    run(2, 'success', '18'),
  ];
  assert.deepEqual(referenceCommits(runs, '4'), ['sha3', 'sha2']);
});

test('aucune mise en production réussie : pas de référence', () => {
  assert.equal(referenceCommits([run(1, 'failure', '10')], '2'), null);
});
