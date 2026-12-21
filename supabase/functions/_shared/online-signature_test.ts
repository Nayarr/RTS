import { assertEquals } from '@std/assert';
import { type SignatureDatabase, type SignatureError, signOnline } from './online-signature.ts';

const TOKEN = 'a'.repeat(64);

/** Base et stockage factices : notent les appels dans l'ordre. */
function fakes(linkError: SignatureError | null) {
  const calls: string[] = [];
  const done = (call: string, error: SignatureError | null = null) => {
    calls.push(call);
    return Promise.resolve({ error });
  };
  const database: SignatureDatabase = {
    rpc: (name, args) => done(`${name} ${args.p_token === TOKEN} ${args.p_fingerprint}`, linkError),
    from: (table) => ({
      insert: () => done(`insert ${table}`),
      update: (row) => ({ eq: () => done(`update ${table} ${Object.keys(row)}`) }),
    }),
  };
  const storage = {
    bucket: 'rts',
    put: () => done('put'),
    delete: () => done('delete'),
  };
  const signature = {
    token: TOKEN,
    fingerprint: 'vue',
    bytes: new Uint8Array([1]),
    fileName: 'signature-client.png',
  };
  return { calls, database, storage, signature, done };
}

Deno.test('signature en ligne : lien refusé, aucune image rangée', async () => {
  const refused = { code: 'P0002', message: 'Lien de signature inconnu' };
  const { calls, database, storage, signature, done } = fakes(refused);
  const result = await signOnline(database, storage, signature, () => done('sign'));
  assertEquals(result.error, refused);
  assertEquals(calls, ['check_signature_link true vue']);
});

Deno.test('signature en ligne : lien vérifié, image rangée, puis signature', async () => {
  const { calls, database, storage, signature, done } = fakes(null);
  const result = await signOnline(database, storage, signature, () => done('sign'));
  assertEquals(result.error, null);
  assertEquals(calls, ['check_signature_link true vue', 'put', 'insert files', 'sign']);
});

Deno.test('signature en ligne : refusée en base, image retirée', async () => {
  const refused = { code: 'P0001', message: 'Ce devis a déjà reçu une réponse' };
  const { calls, database, storage, signature, done } = fakes(null);
  const result = await signOnline(database, storage, signature, () => done('sign', refused));
  assertEquals(result.error, refused);
  assertEquals(calls.slice(3), ['sign', 'delete', 'update files deleted_at']);
});
