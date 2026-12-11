import { describe, expect, it } from 'vitest';
import type { AgentConversation } from './api';
import { groupConversations, searchConversations } from './conversations';

const conversation = (title: string, date: Date): AgentConversation => ({
  id: title,
  title,
  updated_at: date.toISOString(),
});

describe('bandeau des discussions', () => {
  it('rangées par jour, puis par mois', () => {
    const now = new Date(2027, 0, 10, 9, 0);
    const groups = groupConversations(
      [
        conversation('ce matin', new Date(2027, 0, 10, 0, 1)),
        conversation('hier soir', new Date(2027, 0, 9, 23, 59)),
        conversation('lundi', new Date(2027, 0, 4, 10, 0)),
        conversation('début janvier', new Date(2027, 0, 2, 10, 0)),
        conversation('noël', new Date(2026, 11, 24, 10, 0)),
        conversation('avent', new Date(2026, 11, 1, 10, 0)),
      ],
      now,
    );
    expect(groups.map(({ label, conversations }) => [label, conversations.map(({ id }) => id)])).toEqual([
      ['Aujourd’hui', ['ce matin']],
      ['Hier', ['hier soir']],
      ['7 derniers jours', ['lundi']],
      ['Janvier', ['début janvier']],
      ['Décembre 2026', ['noël', 'avent']],
    ]);
  });

  it('cherchées sans tenir compte des accents, des majuscules ni de l’apostrophe', () => {
    const list = [
      conversation('Qui nous doit de l’argent ?', new Date()),
      conversation('Géométrie', new Date()),
    ];
    expect(searchConversations(list, "L'ARGENT").map(({ id }) => id)).toEqual([
      'Qui nous doit de l’argent ?',
    ]);
    expect(searchConversations(list, ' geometrie ').map(({ id }) => id)).toEqual(['Géométrie']);
    expect(searchConversations(list, '')).toHaveLength(2);
  });
});
