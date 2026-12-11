import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Mic, Search, Sun, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { useProfile } from '@/features/auth/useProfile';
import { useSettings } from '@/features/settings/hooks';
import { useDictation } from '@/lib/use-dictation';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/utils';
import {
  askAgent,
  deleteConversation,
  fetchBriefing,
  fetchPendingActions,
  fetchPreparedReplies,
  fetchTurns,
} from './api';
import { AgentActions, type AgentActionsHandle } from './AgentActions';
import { AgentRail } from './AgentRail';
import { AgentTable } from './AgentTable';
import { isGoAhead } from './agent-actions';
import { BriefingPlayer } from './BriefingPlayer';
import { briefingPhrases } from './briefing-player';
import { Composer } from './Composer';
import {
  saveVoicePreference,
  setVoiceProvider,
  speak,
  speechSupported,
  stopSpeaking,
  voicePreference,
} from './speech';
import { RECEPTION_SUGGESTIONS, sourcesLabel, SUGGESTIONS } from './suggestions';
import { VoiceOrb, type OrbState } from './VoiceOrb';

/** Agent Direction : questions à la voix (ou au clavier), réponses lues à voix haute. */
export function AssistantPage() {
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<{ question: string; spoken: boolean; known: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(voicePreference);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  // Sans conversation ouverte : point du jour (à l'ouverture) ou page vide pour une nouvelle question
  const [briefingShown, setBriefingShown] = useState(true);
  const phone = useMediaQuery('(max-width: 1023px)');
  // Voix réglée par la direction : Azure (voix naturelle) ou celle du navigateur
  const settings = useSettings();
  // Réception : lecture seule et mails, questions proposées sans chiffre d'affaires
  const isDirection = useProfile().data?.role !== 'reception';
  const azure = settings.data?.app.tts_provider === 'azure';
  useEffect(() => setVoiceProvider(azure ? 'azure' : 'browser'), [azure]);

  const turns = useQuery({
    queryKey: ['agent', 'turns', conversationId],
    queryFn: () => fetchTurns(conversationId ?? ''),
    enabled: Boolean(conversationId),
  });
  // Point du jour : fait à la première ouverture de la journée, puis relu tel quel
  const briefing = useQuery({
    queryKey: ['agent', 'briefing'],
    queryFn: () => fetchBriefing(),
    staleTime: 30 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // Réponses préparées aux mails reçus, lues après le point du jour
  const replies = useQuery({
    queryKey: ['agent', 'replies'],
    queryFn: fetchPreparedReplies,
    refetchInterval: 60_000,
  });
  // Actions préparées par l'agent dans cette conversation, à valider
  const actions = useQuery({
    queryKey: ['agent', 'actions', conversationId],
    queryFn: () => fetchPendingActions(conversationId ?? ''),
    enabled: Boolean(conversationId),
  });
  const pendingActions = actions.data ?? [];
  const actionsRef = useRef<AgentActionsHandle>(null);
  const shownTurns = conversationId ? (turns.data ?? []) : [];
  // Question en cours : sa réponse peut arriver dans la liste avant la fin de l'envoi
  const thread = pending ? shownTurns.slice(0, pending.known) : shownTurns;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const latestRef = useRef<HTMLDivElement>(null);
  const latestKey = pending ? `question-${pending.known}` : shownTurns.at(-1)?.id;

  // Dernière question ramenée en haut : la réponse se lit depuis son début
  useEffect(() => {
    if (latestKey) latestRef.current?.scrollIntoView({ block: 'start' });
  }, [latestKey]);

  // Page quittée pendant une lecture : on se tait.
  useEffect(() => () => stopSpeaking(), []);

  const read = (id: string, text: string) => {
    if (!speechSupported()) return;
    setSpeakingId(id);
    speak(text, () => setSpeakingId((current) => (current === id ? null : current)));
  };
  const silence = () => {
    stopSpeaking();
    setSpeakingId(null);
  };

  const ask = useMutation({
    mutationFn: askAgent,
    onMutate: ({ question, spoken }) => {
      silence();
      setFailure(null);
      setPending({ question, spoken, known: shownTurns.length });
    },
    onSuccess: async (result) => {
      setConversationId(result.conversation_id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent', 'turns', result.conversation_id] }),
        queryClient.invalidateQueries({ queryKey: ['agent', 'conversations'] }),
        queryClient.invalidateQueries({ queryKey: ['agent', 'actions', result.conversation_id] }),
      ]);
      // Réponse affichée tant que la conversation se charge : le point du jour ne revient pas
      // (en se fermant, il couperait la lecture de la réponse, Azure en particulier)
      setBriefingShown(false);
      setPending(null);
      if (voiceOn) read(result.turn_id ?? 'derniere', result.answer);
    },
    onError: (error, { question }) => {
      setPending(null);
      // Question gardée dans la saisie : un appui sur Entrée suffit pour la renvoyer
      setDraft(question);
      setFailure(error instanceof Error ? error.message : 'Assistant indisponible pour le moment');
    },
  });

  const send = (question: string, spoken: boolean, alternatives: string[] = []) => {
    const text = question.trim();
    if (!text || ask.isPending) return;
    // « Vas-y » avec une action en attente : on la valide plutôt que de reposer une question
    if (pendingActions.length > 0 && isGoAhead(text)) {
      setDraft('');
      actionsRef.current?.validateFirst();
      return;
    }
    setDraft('');
    ask.mutate({ conversationId, question: text, spoken, ...(alternatives.length ? { alternatives } : {}) });
  };

  const dictation = useDictation({
    onFinal: (text, alternatives) => send(text, true, alternatives),
    onError: (message) => toast.error(message),
    keyboard: 'pose ta question au clavier',
    // Plusieurs versions entendues : l'agent choisit celle qui a un sens dans un atelier
    alternatives: 3,
    // iPhone : question enregistrée par l'appli et transcrite par Azure (micro rendu à chaque fois)
    recorded: true,
  });

  const refreshBriefing = useMutation({
    mutationFn: () => fetchBriefing(true),
    onMutate: silence,
    onSuccess: (result) => {
      queryClient.setQueryData(['agent', 'briefing'], result);
      void queryClient.invalidateQueries({ queryKey: ['agent', 'replies'] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Point du jour non refait'),
  });

  const remove = useMutation({
    mutationFn: deleteConversation,
    onSuccess: (_, id) => {
      if (id === conversationId) setConversationId(undefined);
      void queryClient.invalidateQueries({ queryKey: ['agent', 'conversations'] });
    },
    onError: () => toast.error('Conversation non effacée : réessaie'),
  });

  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    saveVoicePreference(next);
    if (!next) silence();
  };
  const leaveConversation = (briefing: boolean) => {
    silence();
    setFailure(null);
    setConversationId(undefined);
    setBriefingShown(briefing);
    // Au clavier d'emblée ; sur téléphone, le clavier ne doit pas s'ouvrir tout seul
    if (!briefing && !phone) inputRef.current?.focus();
  };
  const listen = () => {
    silence();
    setFailure(null);
    dictation.start();
  };
  const openConversation = (id: string) => {
    silence();
    setFailure(null);
    setConversationId(id);
    setBriefingShown(false);
  };

  const inThread = Boolean(conversationId) || pending !== null;
  const showBriefing = briefingShown && !inThread && !dictation.listening && !dictation.transcribing;
  // Page vide d'une nouvelle conversation : la saisie est au milieu, pas en bas
  const fresh = !inThread && !briefingShown;
  const phase: OrbState = dictation.listening
    ? 'listening'
    : ask.isPending || dictation.transcribing
      ? 'thinking'
      : speakingId
        ? 'speaking'
        : 'idle';
  const urgent = briefing.data ? briefingPhrases(briefing.data).filter((phrase) => phrase.urgent).length : 0;
  const isSpeaking = (id: string, last: boolean) => speakingId === id || (last && speakingId === 'derniere');

  return (
    <div className="agent">
      <AgentRail
        phone={phone}
        conversationId={inThread ? (conversationId ?? 'nouvelle') : undefined}
        briefingShown={briefingShown && !inThread}
        onNew={() => leaveConversation(false)}
        onBriefing={() => leaveConversation(true)}
        onOpen={openConversation}
        onDelete={(id) => remove.mutate(id)}
      />

      <section
        className={cn('agent-chat', fresh && 'fresh')}
        aria-label="Conversation avec l’Agent Direction"
      >
        <div className="agent-scroll">
          <div className="agent-col" aria-live="polite">
            {showBriefing ? (
              <BriefingPlayer
                briefing={briefing.data}
                loading={briefing.isPending || refreshBriefing.isPending}
                failure={briefing.error instanceof Error ? briefing.error.message : null}
                replies={replies.data ?? []}
                // Lecture lancée quand les réponses préparées sont là (sinon leurs mails ne sont pas lus)
                autoplay={voiceOn && !replies.isPending}
                refreshing={refreshBriefing.isPending}
                onRefresh={() => refreshBriefing.mutate()}
              />
            ) : inThread ? (
              <>
                {turns.isLoading && !pending && <p className="hint">Chargement…</p>}
                {turns.isError && !pending && (
                  <p className="text-destructive">Discussion non chargée : réessaie dans un instant.</p>
                )}
                {thread.map((turn, at) => {
                  const last = !pending && at === thread.length - 1;
                  return (
                    <div key={turn.id} className="agent-turn" ref={last ? latestRef : undefined}>
                      <Question text={turn.question} spoken={turn.spoken} />
                      <div className="agent-reply">
                        <span className="agent-mark">{last && <VoiceOrb state={phase} size={70} />}</span>
                        <div className="col min-w-0 grow gap-3">
                          <p className="agent-answer">{turn.answer}</p>
                          {turn.tables.map((table, index) => (
                            <AgentTable key={index} table={table} />
                          ))}
                          {last && <AgentActions actions={pendingActions} ref={actionsRef} />}
                          <p className="agent-meta">
                            {speechSupported() &&
                              (isSpeaking(turn.id, last) ? (
                                <button type="button" className="agent-link on" onClick={silence}>
                                  <Volume2 className="size-4" /> Lecture en cours
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="agent-link"
                                  onClick={() => read(turn.id, turn.answer)}
                                >
                                  <Volume2 className="size-4" /> Réécouter
                                </button>
                              ))}
                            {turn.tools.length > 0 && <span>{sourcesLabel(turn.tools)}</span>}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {pending && (
                  <div className="agent-turn" ref={latestRef}>
                    <Question text={pending.question} spoken={pending.spoken} />
                    <div className="agent-reply">
                      <span className="agent-mark">
                        <VoiceOrb state={phase} size={70} />
                      </span>
                      <p className="agent-wait" role="status">
                        <span className="agent-thinking" aria-hidden>
                          <span />
                          <span />
                          <span />
                        </span>
                        <span className="sr-only">L’agent réfléchit</span>
                      </p>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="agent-hello">
                <VoiceOrb state={phase} size={188} />
                <h2>Qu’est-ce qu’on regarde ?</h2>
              </div>
            )}
          </div>
        </div>

        <div className="agent-dock">
          {failure && (
            <p className="alert s-bad" role="alert">
              <b>{failure}</b>
              {failure.includes('réglages') && (
                <Link to="/reglages?onglet=atelier" className="link">
                  Ouvrir les réglages
                </Link>
              )}
            </p>
          )}
          <Composer
            draft={draft}
            onDraft={setDraft}
            onSend={() => send(draft, false)}
            busy={ask.isPending}
            dictation={dictation}
            onListen={listen}
            voiceOn={voiceOn}
            onToggleVoice={toggleVoice}
            speaking={speakingId !== null}
            onSilence={silence}
            onTryVoice={() => read('essai-voix', 'Bonjour, voici la voix qui lira le point du jour.')}
            azure={azure}
            inputRef={inputRef}
          />
        </div>

        {fresh && (
          <ul className="agent-ideas" aria-label="Exemples de questions">
            {briefing.data && (
              <li>
                <button type="button" className="strong" onClick={() => leaveConversation(true)}>
                  <Sun className="size-4" aria-hidden />
                  <span>
                    Point du jour prêt{urgent > 0 && ` · ${urgent} urgence${urgent > 1 ? 's' : ''}`}
                  </span>
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </li>
            )}
            {(isDirection ? SUGGESTIONS : RECEPTION_SUGGESTIONS).map((suggestion) => (
              <li key={suggestion}>
                <button type="button" disabled={ask.isPending} onClick={() => send(suggestion, false)}>
                  <Search className="size-4" aria-hidden />
                  <span>{suggestion}</span>
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Question({ text, spoken }: { text: string; spoken: boolean }) {
  return (
    <p className="agent-question">
      {spoken && <Mic className="size-3.5" aria-label="Posée à la voix" />}
      {text}
    </p>
  );
}
