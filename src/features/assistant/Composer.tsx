import type { FormEvent, KeyboardEvent, Ref } from 'react';
import { ArrowUp, Mic, MicOff, Square, Volume2, VolumeX, X } from 'lucide-react';
import type { useDictation } from '@/lib/use-dictation';
import { cn } from '@/lib/utils';
import { speechSupported } from './speech';
import { VoicePicker } from './VoicePicker';

interface ComposerProps {
  draft: string;
  onDraft: (text: string) => void;
  onSend: () => void;
  /** Question en cours de traitement : rien d'autre ne part en attendant la réponse. */
  busy: boolean;
  dictation: ReturnType<typeof useDictation>;
  onListen: () => void;
  voiceOn: boolean;
  onToggleVoice: () => void;
  speaking: boolean;
  onSilence: () => void;
  onTryVoice: () => void;
  /** Voix Azure réglée par la direction : pas de voix du navigateur à choisir. */
  azure: boolean;
  inputRef: Ref<HTMLTextAreaElement>;
}

/** Zone de saisie de l'Agent Direction : question au clavier ou à la voix, réponses lues ou non. */
export function Composer({
  draft,
  onDraft,
  onSend,
  busy,
  dictation,
  onListen,
  voiceOn,
  onToggleVoice,
  speaking,
  onSilence,
  onTryVoice,
  azure,
  inputRef,
}: ComposerProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSend();
  };
  // Entrée envoie, Maj + Entrée va à la ligne (Entrée valide aussi un mot en cours de composition)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onSend();
  };
  const written = Boolean(draft.trim());

  return (
    <form className={cn('composer', dictation.listening && 'listening')} onSubmit={submit}>
      {dictation.listening ? (
        <div className="composer-live">
          <p className="agent-status" role="status">
            <span className="dot" aria-hidden /> J’écoute
          </p>
          <p className="grow">
            {dictation.interim || 'Parle normalement : la question part dès que tu fais une pause.'}
          </p>
        </div>
      ) : dictation.transcribing ? (
        <p className="composer-live" role="status">
          Je transcris ta question…
        </p>
      ) : (
        <textarea
          ref={inputRef}
          className="composer-input"
          rows={1}
          value={draft}
          maxLength={2000}
          placeholder="Pose ta question…"
          aria-label="Question à l’agent"
          disabled={busy}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
      <div className="composer-bar">
        {speechSupported() && (
          <button
            type="button"
            className={cn('agent-voice', voiceOn && 'on')}
            aria-pressed={voiceOn}
            onClick={onToggleVoice}
          >
            {voiceOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            Réponses lues
          </button>
        )}
        {voiceOn && !azure && <VoicePicker onPick={onTryVoice} />}
        <span className="grow" />
        {speaking && (
          <button type="button" className="rbtn" aria-label="Arrêter la lecture" onClick={onSilence}>
            <Square className="size-3.5" />
          </button>
        )}
        {dictation.listening ? (
          <>
            <button
              type="button"
              className="rbtn"
              aria-label="Annuler la question"
              onClick={dictation.cancel}
            >
              <X className="size-[18px]" />
            </button>
            <button
              type="button"
              className="talk stop"
              aria-label="Arrêter l’écoute"
              onClick={() => dictation.stop()}
            >
              <Square className="size-4" /> Terminé
            </button>
          </>
        ) : dictation.supported ? (
          <button
            type="button"
            className={cn('talk', written && 'quiet')}
            aria-label="Poser la question à la voix"
            disabled={busy || dictation.transcribing}
            onClick={onListen}
          >
            <Mic className="size-[18px]" /> {!written && 'Parler'}
          </button>
        ) : (
          <span
            className="rbtn off"
            title="Dictée indisponible sur ce navigateur : utilise Chrome, Edge ou Safari"
          >
            <MicOff className="size-[18px]" aria-label="Dictée indisponible sur ce navigateur" />
          </span>
        )}
        {!dictation.listening && (written || !dictation.supported) && (
          <button
            type="submit"
            className="rbtn send"
            aria-label="Envoyer la question"
            disabled={!written || busy}
          >
            <ArrowUp className="size-[18px]" />
          </button>
        )}
      </div>
    </form>
  );
}
