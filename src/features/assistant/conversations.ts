import type { AgentConversation } from './api';

export interface ConversationGroup {
  label: string;
  conversations: AgentConversation[];
}

const MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long' });

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replaceAll('’', "'")
    .toLowerCase();

/** Discussions dont le titre contient la recherche (sans tenir compte des accents ni des majuscules). */
export function searchConversations(
  conversations: readonly AgentConversation[],
  search: string,
): AgentConversation[] {
  const wanted = fold(search.trim());
  return conversations.filter((conversation) => fold(conversation.title).includes(wanted));
}

/** Titre de la période : aujourd'hui, hier, 7 derniers jours, puis le mois (avec l'année si elle a changé). */
function periodLabel(iso: string, now: Date): string {
  const date = new Date(iso);
  // Minuit du jour concerné : un changement d'heure ne décale pas la limite
  const midnight = (daysAgo: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  if (date.getTime() >= midnight(0)) return 'Aujourd’hui';
  if (date.getTime() >= midnight(1)) return 'Hier';
  if (date.getTime() >= midnight(7)) return '7 derniers jours';
  const month = MONTH.format(date);
  const label = month.charAt(0).toUpperCase() + month.slice(1);
  return date.getFullYear() === now.getFullYear() ? label : `${label} ${date.getFullYear()}`;
}

/** Discussions (de la plus récente à la plus ancienne) rangées par période. */
export function groupConversations(
  conversations: readonly AgentConversation[],
  now = new Date(),
): ConversationGroup[] {
  const groups: ConversationGroup[] = [];
  for (const conversation of conversations) {
    const label = periodLabel(conversation.updated_at, now);
    const last = groups.at(-1);
    if (last?.label === label) last.conversations.push(conversation);
    else groups.push({ label, conversations: [conversation] });
  }
  return groups;
}
