import { useCallback, useRef, useState } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { toast } from 'sonner';

/**
 * Formulaire qui crée un enregistrement : un seul envoi à la fois, verrouillé dès le clic (vérifications
 * comprises), et un identifiant par saisie. La même saisie renvoyée après une coupure garde le même
 * identifiant : la base renvoie l'enregistrement déjà créé.
 */
export function useSubmitOnce() {
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const last = useRef<{ content: string; id: string } | null>(null);

  const requestId = useCallback((entry: unknown) => {
    const content = JSON.stringify(entry);
    if (last.current?.content !== content) last.current = { content, id: crypto.randomUUID() };
    return last.current.id;
  }, []);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    if (!onlineManager.isOnline()) {
      toast.info('Pas de réseau : l’enregistrement partira au retour de la connexion.');
    }
    try {
      await action();
    } catch {
      // Message d'erreur déjà affiché par la mutation : la saisie reste à l'écran
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, run, requestId };
}
