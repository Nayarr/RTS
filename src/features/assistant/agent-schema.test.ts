import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

/** Vues décrites à l'agent (schema.ts). */
function describedViews() {
  const block = read('supabase/functions/agent/schema.ts').split('SQL_VIEWS')[1]!.split('\n};')[0]!;
  return new Map([...block.matchAll(/^ {2}(\w+):\s*'([^']*)'/gm)].map((m) => [m[1], m[2]]));
}
/** Vues vérifiées contre la base (pgTAP). */
function testedViews() {
  const block = read('supabase/tests/178_agent_sql.test.sql').split('insert into structure values')[1]!;
  return new Map(
    [...block.split(');\n')[0]!.matchAll(/^ {2}\('(\w+)', '([^']*)'\)?/gm)].map((m) => [m[1], m[2]]),
  );
}

describe('structure de la base donnée à l’agent', () => {
  it('décrit les mêmes vues et colonnes que celles vérifiées dans la base', () => {
    const described = describedViews();
    expect(described.size).toBeGreaterThan(30);
    expect(Object.fromEntries([...described].sort())).toEqual(Object.fromEntries([...testedViews()].sort()));
  });

  it('ne donne aucune colonne sensible', () => {
    for (const columns of describedViews().values()) {
      expect(columns).not.toMatch(/token|jeton|pin\b|secret|signature|naissance|permis|salaire|iban/i);
    }
  });
});

interface EvalQuestion {
  id: number;
  question: string;
  tools: string[];
  croisee?: boolean;
  reference?: string;
  answer?: string;
}

describe('questions types de l’agent', () => {
  const questions = JSON.parse(read('supabase/functions/agent/eval/questions.json')) as EvalQuestion[];

  it('numérotées sans trou ni doublon', () => {
    expect(questions.map((q) => q.id)).toEqual(questions.map((_, index) => index + 1));
  });

  it('chaque question croisée a une réponse vérifiable', () => {
    const crossed = questions.filter((q) => q.croisee);
    expect(crossed).toHaveLength(20);
    for (const q of crossed) expect(Boolean(q.reference ?? q.answer), q.question).toBe(true);
  });
});
