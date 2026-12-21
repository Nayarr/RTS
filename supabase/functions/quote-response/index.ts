// =============================================================================
// Edge Function « quote-response » : réponse du client à un devis envoyé en ligne.
//
// Appelée depuis la page publique du devis (sans compte, clé publique de l'appli) :
//   - accepter : nom + signature dessinée (PNG), rangée dans R2 puis rattachée au devis ;
//   - refuser  : nom facultatif.
// Le jeton du lien identifie le devis ; les règles (devis envoyé, une seule réponse)
// sont vérifiées en base par public_respond_quote().
// =============================================================================
import '@supabase/functions-js/edge-runtime.d.ts';
import { withSupabase } from '@supabase/server';
import { z } from 'zod';
import { ObjectStorage, storageConfigFromEnv } from '../_shared/storage.ts';
import { signOnline } from '../_shared/online-signature.ts';
import { decodeSignature } from '../_shared/signature.ts';

z.config(z.locales.fr());

const requestSchema = z.object({
  token: z.string().regex(/^[0-9a-f]{64}$/),
  accept: z.boolean(),
  signer_name: z.string().trim().max(120).default(''),
  signature: z.string().max(1_500_000).nullish(),
  // Empreinte du document affiché au client (absente d'une page ouverte avant la mise à jour)
  fingerprint: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullish(),
});

const json = (status: number, body: unknown) => Response.json(body, { status });
const fail = (status: number, error: string) => json(status, { error });

function sqlFailure(error: { code?: string; message: string }): Response {
  if (error.code === 'P0002') return fail(404, 'Devis introuvable ou lien expiré');
  if (error.code === 'P0001') return fail(409, error.message);
  if (error.code === '22023') return fail(400, error.message);
  console.error(error);
  return fail(500, 'Erreur inattendue');
}

const storageConfig = storageConfigFromEnv((name) => Deno.env.get(name));
const storage = storageConfig ? new ObjectStorage(storageConfig) : null;

export default {
  fetch: withSupabase({ auth: 'publishable' }, async (req, ctx) => {
    if (req.method !== 'POST') return fail(405, 'Méthode non autorisée');

    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail(400, 'Requête invalide');
    const { token, accept, signer_name: signerName, signature, fingerprint } = parsed.data;
    const admin = ctx.supabaseAdmin;

    const respond = (fileId?: string) =>
      admin.rpc('public_respond_quote', {
        p_token: token,
        p_accept: accept,
        p_signer_name: signerName,
        p_signature_file_id: fileId,
        p_fingerprint: fingerprint ?? undefined,
      });

    if (!accept) {
      const { data, error } = await respond();
      return error ? sqlFailure(error) : json(200, data);
    }

    if (!signerName) return fail(400, 'Indiquez votre nom');
    const bytes = signature ? decodeSignature(signature) : null;
    if (!bytes) return fail(400, 'Signez le devis dans le cadre prévu');
    if (!storage) return fail(503, 'Signature en ligne indisponible : contactez l’atelier');
    const { data, error } = await signOnline(
      admin,
      storage,
      { token, fingerprint, bytes, fileName: 'signature-devis.png' },
      respond,
    );
    if (error) return sqlFailure(error);
    return json(200, data);
  }),
};
