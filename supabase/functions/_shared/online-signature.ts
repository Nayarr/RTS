// Signature d'un client sur une page publique : le lien et le document affiché sont vérifiés
// en base avant de ranger l'image, retirée si la signature est finalement refusée.
import { signatureKey } from './signature.ts';

export interface SignatureError {
  code?: string;
  message: string;
}

type Result = PromiseLike<{ error: SignatureError | null }>;

/** Partie du client Supabase (clé de service) utilisée ici. */
export interface SignatureDatabase {
  rpc(name: string, args: Record<string, unknown>): Result;
  from(table: string): {
    insert(row: Record<string, unknown>): Result;
    update(row: Record<string, unknown>): { eq(column: string, value: string): Result };
  };
}

export interface SignatureStorage {
  readonly bucket: string;
  put(bucket: string, key: string, body: Uint8Array<ArrayBuffer>, contentType: string): Promise<unknown>;
  delete(bucket: string, key: string): Promise<unknown>;
}

export interface OnlineSignature {
  token: string;
  /** Empreinte du document affiché au client (absente d'une page ouverte avant la mise à jour). */
  fingerprint: string | null | undefined;
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
}

/** Vérifie le lien, range l'image, puis enregistre la signature avec `sign` (appel en base). */
export async function signOnline<T extends { error: SignatureError | null }>(
  database: SignatureDatabase,
  storage: SignatureStorage,
  { token, fingerprint, bytes, fileName }: OnlineSignature,
  sign: (fileId: string) => PromiseLike<T>,
): Promise<T | { data: null; error: SignatureError }> {
  const link = await database.rpc('check_signature_link', {
    p_token: token,
    p_fingerprint: fingerprint ?? null,
  });
  if (link.error) return { data: null, error: link.error };

  const id = crypto.randomUUID();
  const key = signatureKey(new Date(), id);
  await storage.put(storage.bucket, key, bytes, 'image/png');
  const file = await database.from('files').insert({
    id,
    bucket: storage.bucket,
    storage_key: key,
    category: 'signature',
    mime_type: 'image/png',
    size_bytes: bytes.length,
    original_name: fileName,
    uploaded_at: new Date().toISOString(),
  });
  if (file.error) {
    await storage.delete(storage.bucket, key);
    return { data: null, error: file.error };
  }

  const result = await sign(id);
  if (result.error) {
    // Signature refusée (déjà signé, lien expiré…) : l'image n'est pas gardée.
    await storage.delete(storage.bucket, key);
    await database.from('files').update({ deleted_at: new Date().toISOString() }).eq('id', id);
  }
  return result;
}
