import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Lancé par vitest depuis la racine du dépôt
const read = (path) => readFileSync(path, 'utf8');

describe('sécurité du site et de la CI', () => {
  it('même politique de contenu sur Vercel et chez o2switch', () => {
    const vercel = JSON.parse(read('vercel.json'))
      .headers.flatMap((rule) => rule.headers)
      .find((header) => header.key === 'Content-Security-Policy')?.value;
    const apache = /Content-Security-Policy "([^"]+)"/.exec(read('public/.htaccess'))?.[1];
    expect(vercel).toBeTruthy();
    expect(apache).toBe(vercel);
    // Aucun script en ligne ni évalué
    expect(vercel).toContain("script-src 'self'");
    expect(vercel).not.toMatch(/unsafe-inline|'unsafe-eval'/);
  });

  it('actions GitHub figées sur un commit, version en commentaire', () => {
    const folder = '.github/workflows';
    const uses = readdirSync(folder)
      .filter((name) => name.endsWith('.yml'))
      .flatMap((name) => read(`${folder}/${name}`).match(/uses: .+/g) ?? []);
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });
});
