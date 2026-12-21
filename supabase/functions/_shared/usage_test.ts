import { assertEquals, assertRejects } from '@std/assert';
import { releaseUsage, reserveEmails, reserveUsage } from './usage.ts';

type Admin = Parameters<typeof reserveUsage>[0];
const fake = (result: { data: unknown; error: { message: string } | null }) => {
  const calls: [string, unknown][] = [];
  const admin = {
    rpc: (name: string, args: unknown) => {
      calls.push([name, args]);
      return Promise.resolve(result);
    },
  } as unknown as Admin;
  return { admin, calls };
};

Deno.test('réservation : place accordée, limite atteinte, compteur illisible', async () => {
  const granted = fake({ data: 'r1', error: null });
  assertEquals(await reserveUsage(granted.admin, 'label_read', 'p1', 80), 'r1');
  assertEquals(granted.calls, [['reserve_usage', { p_kind: 'label_read', p_profile_id: 'p1', p_limit: 80 }]]);
  assertEquals(await reserveEmails(fake({ data: null, error: null }).admin, 3, 300), null);
  // Sans réponse de la base, rien n'est accordé
  await assertRejects(() =>
    reserveUsage(fake({ data: null, error: { message: 'x' } }).admin, 'agent', 'p1', 60)
  );
});

Deno.test('réservation rendue', async () => {
  const { admin, calls } = fake({ data: null, error: null });
  await releaseUsage(admin, 'r1');
  assertEquals(calls, [['release_usage', { p_id: 'r1' }]]);
});
