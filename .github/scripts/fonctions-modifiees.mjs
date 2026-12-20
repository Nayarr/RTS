// Edge Functions à envoyer en production : celles dont le code a changé depuis la dernière mise
// en production réussie. Une panne de Supabase sur une fonction inchangée ne bloque plus le site.
//
// Les mises en production interrompues depuis la dernière réussie comptent aussi : elles ont pu
// envoyer des fonctions avant d'échouer.
// Dans le doute (aucune réussie trouvée, commit introuvable, config.toml modifié) : toutes.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = 'supabase/functions';
const CONFIG = 'supabase/config.toml';
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/** Fonctions déployables : un dossier avec un index.ts (_shared n'en est pas une). */
export function listFunctions() {
  return readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(`${ROOT}/${entry.name}/index.ts`))
    .map((entry) => entry.name)
    .sort();
}

/** Fichiers atteints par les imports relatifs, à partir de `entry` (compris). */
export function importedFiles(entry, read = (file) => readFileSync(file, 'utf8')) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    for (const [, target] of read(file).matchAll(IMPORT)) {
      queue.push(posix.join(posix.dirname(file), target));
    }
  }
  return seen;
}

/** Fonctions touchées par les fichiers modifiés (les tests ne sont pas envoyés). */
export function changedFunctions(functions, changedFiles, filesOf) {
  if (changedFiles.includes(CONFIG)) return functions;
  const sources = changedFiles.filter((file) => !/_test\.ts$/.test(file));
  return functions.filter((name) => {
    const files = filesOf(name);
    return sources.some((file) => file.startsWith(`${ROOT}/${name}/`) || files.has(file));
  });
}

/**
 * Commits à comparer : la dernière mise en production réussie et celles, interrompues, qui l'ont
 * suivie. `null` si aucune n'a réussi.
 */
export function referenceCommits(runs, currentRunId) {
  const commits = [];
  const recentFirst = runs
    .filter((run) => String(run.id) !== String(currentRunId))
    .sort((a, b) => b.run_started_at.localeCompare(a.run_started_at));
  for (const run of recentFirst) {
    commits.push(run.head_sha);
    if (run.conclusion === 'success') return [...new Set(commits)];
  }
  return null;
}

function selectFunctions() {
  const functions = listFunctions();
  if (process.env.TOUTES === 'true') return functions;

  const { GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  const { workflow_runs: runs } = JSON.parse(
    execFileSync(
      'gh',
      ['api', `repos/${GITHUB_REPOSITORY}/actions/workflows/production.yml/runs?per_page=100`],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    ),
  );
  const commits = referenceCommits(runs, GITHUB_RUN_ID);
  if (!commits) {
    console.log('Aucune mise en production réussie trouvée : toutes les fonctions.');
    return functions;
  }

  const changedFiles = new Set();
  for (const commit of commits) {
    console.log(`Comparaison avec ${commit}`);
    try {
      const diff = execFileSync(
        'git',
        ['diff', '--name-only', '--no-renames', commit, 'HEAD', '--', 'supabase'],
        { encoding: 'utf8' },
      );
      for (const file of diff.split('\n').filter(Boolean)) changedFiles.add(file);
    } catch {
      console.log(`Commit ${commit} introuvable : toutes les fonctions.`);
      return functions;
    }
  }
  return changedFunctions(functions, [...changedFiles], (name) => importedFiles(`${ROOT}/${name}/index.ts`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const selected = selectFunctions();
  console.log(`Fonctions à envoyer : ${selected.join(', ') || 'aucune'}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `fonctions=${selected.join(' ')}\n`);
  }
}
