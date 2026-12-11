import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { Mail, PanelLeft, Search, SquarePen, Sun, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { countMailsToHandle, fetchConversations } from './api';
import { groupConversations, searchConversations } from './conversations';

const COLLAPSED_KEY = 'rts-agent-bandeau';

interface AgentRailProps {
  /** Téléphone : barre en haut de la page et discussions dans un tiroir. */
  phone: boolean;
  conversationId: string | undefined;
  briefingShown: boolean;
  onNew: () => void;
  onBriefing: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

/**
 * Bandeau des discussions : nouvelle conversation, point du jour, mails reçus, puis les dernières
 * discussions rangées par date. Il se replie en une colonne d'icônes.
 */
export function AgentRail({ phone, ...props }: AgentRailProps) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === 'replie');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const toggle = () => {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? 'ouvert' : 'replie');
    setCollapsed(!collapsed);
  };

  if (phone) {
    return (
      <div className="agent-strip">
        <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <DialogPrimitive.Trigger className="rail-icon" aria-label="Discussions">
            <PanelLeft className="size-[18px]" />
          </DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(12,14,12,.42)] duration-200 data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/60" />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className="fixed inset-y-0 left-0 z-50 flex w-[300px] max-w-[85vw] bg-card pt-[env(safe-area-inset-top)] duration-240 ease-(--ease-out) outline-none data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:slide-out-to-left data-[state=open]:animate-in data-[state=open]:slide-in-from-left"
            >
              <DialogPrimitive.Title className="sr-only">Discussions</DialogPrimitive.Title>
              <aside className="agent-rail w-full!" aria-label="Discussions">
                <Conversations
                  {...props}
                  onOpen={(id) => {
                    setDrawerOpen(false);
                    props.onOpen(id);
                  }}
                />
              </aside>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
        <h1 className="grow truncate font-semibold">Agent Direction</h1>
        <RailMenu {...props} iconsOnly />
      </div>
    );
  }

  return (
    <aside className={cn('agent-rail', collapsed && 'collapsed')} aria-label="Discussions">
      <div className="rail-head">
        <h1 className={cn('grow truncate', collapsed && 'sr-only')}>Agent Direction</h1>
        <button
          type="button"
          className="rail-icon"
          aria-label={collapsed ? 'Ouvrir le bandeau' : 'Replier le bandeau'}
          title={collapsed ? 'Ouvrir le bandeau' : 'Replier le bandeau'}
          aria-expanded={!collapsed}
          onClick={toggle}
        >
          <PanelLeft className="size-[17px]" />
        </button>
      </div>
      <RailMenu {...props} iconsOnly={collapsed} />
      {!collapsed && <Conversations {...props} />}
    </aside>
  );
}

function RailMenu({
  conversationId,
  briefingShown,
  onNew,
  onBriefing,
  iconsOnly,
}: Pick<AgentRailProps, 'conversationId' | 'briefingShown' | 'onNew' | 'onBriefing'> & {
  iconsOnly: boolean;
}) {
  const mailsToHandle = useQuery({
    queryKey: ['agent', 'mails', 'a-traiter'],
    queryFn: countMailsToHandle,
    refetchInterval: 2 * 60_000,
  });
  const fresh = !briefingShown && !conversationId;
  const label = cn('grow truncate text-left', iconsOnly && 'sr-only');
  return (
    <nav className={cn('rail-menu', iconsOnly && 'icons')} aria-label="Agent Direction">
      <button
        type="button"
        className={cn('rail-item', fresh && 'on')}
        aria-pressed={fresh}
        title={iconsOnly ? 'Nouvelle conversation' : undefined}
        onClick={onNew}
      >
        <SquarePen className="size-[17px]" />
        <span className={label}>Nouvelle conversation</span>
      </button>
      <button
        type="button"
        className={cn('rail-item', briefingShown && 'on')}
        aria-pressed={briefingShown}
        title={iconsOnly ? 'Point du jour' : undefined}
        onClick={onBriefing}
      >
        <Sun className="size-[17px]" />
        <span className={label}>Point du jour</span>
      </button>
      <Link to="/agent-direction/mails" className="rail-item" title={iconsOnly ? 'Mails reçus' : undefined}>
        <Mail className="size-[17px]" />
        <span className={label}>Mails reçus</span>
        {Boolean(mailsToHandle.data) && (
          <span className="rail-count" aria-label={`${mailsToHandle.data} à traiter`}>
            {mailsToHandle.data}
          </span>
        )}
      </Link>
    </nav>
  );
}

function Conversations({
  conversationId,
  onOpen,
  onDelete,
}: Pick<AgentRailProps, 'conversationId' | 'onOpen' | 'onDelete'>) {
  const [search, setSearch] = useState('');
  const conversations = useQuery({ queryKey: ['agent', 'conversations'], queryFn: fetchConversations });
  const all = conversations.data ?? [];
  const found = searchConversations(all, search);

  return (
    <div className="rail-list">
      <label className="rail-search">
        <Search className="size-[15px] shrink-0" aria-hidden />
        <input
          type="search"
          value={search}
          placeholder="Rechercher une discussion"
          aria-label="Rechercher une discussion"
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <div className="rail-scroll">
        {conversations.isPending && <p className="rail-note">Chargement…</p>}
        {conversations.isError && <p className="rail-note">Discussions non chargées.</p>}
        {conversations.isSuccess && all.length === 0 && (
          <p className="rail-note">Tes discussions apparaîtront ici.</p>
        )}
        {all.length > 0 && found.length === 0 && (
          <p className="rail-note">Aucune discussion avec « {search.trim()} ».</p>
        )}
        {groupConversations(found).map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h2 className="rail-group">{group.label}</h2>
            <ul>
              {group.conversations.map((conversation) => (
                <li
                  key={conversation.id}
                  className={cn('rail-conv', conversation.id === conversationId && 'on')}
                >
                  <button
                    type="button"
                    className="rail-open"
                    title={conversation.title}
                    aria-current={conversation.id === conversationId ? 'true' : undefined}
                    onClick={() => onOpen(conversation.id)}
                  >
                    {conversation.title}
                  </button>
                  <button
                    type="button"
                    className="rail-delete"
                    aria-label={`Effacer la conversation « ${conversation.title} »`}
                    title="Effacer"
                    onClick={() => onDelete(conversation.id)}
                  >
                    <Trash2 className="size-[15px]" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {all.length > 0 && <p className="rail-note">Effacées automatiquement après 90 jours sans échange.</p>}
      </div>
    </div>
  );
}
