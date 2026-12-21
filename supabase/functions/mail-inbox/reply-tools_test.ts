import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from '@std/assert';
import type { SupabaseClient } from '@supabase/supabase-js';
import { openDays, replyTools, runReplyTool, scopedDb } from './reply-tools.ts';

const CLIENT = 'c1000000-0000-0000-0000-000000000001';
type Call = { table: string; filters: [string, unknown][] };

/** Base simulée : garde chaque lecture et ses filtres, rend les lignes données par table. */
function fakeDb(rows: Record<string, unknown[]> = {}) {
  const calls: Call[] = [];
  const query = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const builder: Record<string, unknown> = {
      then: (done: (value: unknown) => unknown) =>
        Promise.resolve({ data: rows[table] ?? [], error: null, count: 0 }).then(done),
    };
    for (
      const name of [
        'select',
        'ilike',
        'order',
        'limit',
        'gt',
        'gte',
        'lt',
        'lte',
        'in',
        'is',
        'or',
        'neq',
        'contains',
      ]
    ) {
      builder[name] = () => builder;
    }
    builder.eq = (column: string, value: unknown) => {
      call.filters.push([column, value]);
      return builder;
    };
    return builder;
  };
  const db = { from: query, rpc: (name: string) => query(`rpc:${name}`) } as unknown as SupabaseClient;
  return { db, calls };
}

const INPUTS: Record<string, unknown> = {
  client: {},
  vehicule: { plaque: 'AB-123-CD' },
  ordres_reparation: { client: 'Un autre' },
  ordre_reparation: { numero: '488' },
  rendez_vous: { du: '2026-10-09', au: '2026-10-19' },
  factures: { du: '2026-01-01', au: '2026-10-19', client: 'Un autre' },
  facture: { numero: 'F1' },
  factures_impayees: { en_retard_seulement: false },
  devis: { statut: 'tous', client: 'Un autre' },
  devis_detail: { numero: '6' },
  contrats_entretien: {},
  echeances_vehicules: { dans_les_jours: 60 },
  locations: {},
  flotte: {},
  catalogue: { texte: 'filtre' },
  reglages_atelier: {},
  disponibilites: { du: '2026-10-09', au: '2026-10-19' },
  locations_reservees: {},
};
/** Lectures sans donnée de client. */
const SHARED = [
  'flotte',
  'catalogue',
  'reglages_atelier',
  'disponibilites',
  'locations_reservees',
];

Deno.test('client reconnu : chaque lecture est filtrée sur sa fiche, quel que soit le nom demandé', async () => {
  const names = replyTools(CLIENT).map((tool) => tool.name);
  assertEquals([...names].sort(), Object.keys(INPUTS).sort());
  for (const name of names.filter((item) => !SHARED.includes(item))) {
    const { db, calls } = fakeDb();
    const result = await runReplyTool(db, CLIENT, name, INPUTS[name]);
    assertFalse(result.is_error, `${name} : ${result.content}`);
    assert(calls.length > 0, name);
    for (const call of calls) {
      assert(
        call.filters.some(([column, value]) => ['client_id', 'id'].includes(column) && value === CLIENT),
        `${name} lit ${call.table} sans filtre sur le client`,
      );
    }
  }
});

Deno.test('expéditeur inconnu : aucun outil de client, même demandé par son nom', async () => {
  assertEquals(replyTools(null).map((tool) => tool.name).sort(), [...SHARED].sort());
  for (const name of Object.keys(INPUTS).filter((item) => !SHARED.includes(item))) {
    const { db, calls } = fakeDb();
    assertEquals((await runReplyTool(db, null, name, INPUTS[name])).is_error, true, name);
    assertEquals(calls, [], name);
  }
  for (const name of SHARED) {
    const { db } = fakeDb();
    assertFalse((await runReplyTool(db, null, name, INPUTS[name])).is_error, name);
  }
});

Deno.test('outils de la direction jamais proposés : congés, pilotage, mails, requête libre', async () => {
  for (const name of ['conges', 'techniciens', 'recherche', 'mails', 'mail', 'requete_sql', 'pointages']) {
    const { db, calls } = fakeDb();
    assertEquals((await runReplyTool(db, CLIENT, name, {})).is_error, true, name);
    assertEquals(calls, []);
  }
});

Deno.test('base limitée : table inconnue, fonction ou écriture refusées', () => {
  const { db } = fakeDb();
  assertThrows(() => scopedDb(db, null).from('v_invoices_overview'), Error, 'non permise');
  assertThrows(() => scopedDb(db, null).from('payments'), Error, 'non permise');
  assertThrows(() => scopedDb(db, CLIENT).from('leave_requests'), Error, 'non permise');
  assertThrows(() => scopedDb(db, CLIENT).rpc('agent_sql', {}), Error, 'non permise');
  assertFalse('update' in scopedDb(db, CLIENT).from('vehicles'));
});

Deno.test('informations internes retirées : prix d’achat, fournisseur, notes, CA, heures passées', async () => {
  const { db } = fakeDb({
    'rpc:search_parts': [{
      designation: 'Filtre',
      purchase_price: 7.5,
      sale_price: 18.5,
      suppliers: { name: 'Fournisseur X' },
    }],
    v_clients_overview: [{ id: CLIENT, name: 'Moreau (SARL)', notes: 'mauvais payeur', revenue_ht: 9000 }],
    v_repair_orders_overview: [{ number: 'OR00488', status: 'work_done', worked_seconds: 7200 }],
  });
  const catalogue = (await runReplyTool(db, null, 'catalogue', { texte: 'filtre' })).content;
  assertStringIncludes(catalogue, '18.5');
  assertFalse(/purchase_price|7\.5|Fournisseur X/.test(catalogue));
  const client = (await runReplyTool(db, CLIENT, 'client', {})).content;
  assertStringIncludes(client, 'Moreau (SARL)');
  assertStringIncludes(client, 'terminé atelier');
  assertFalse(/mauvais payeur|9000|heures_travaillees/.test(client));
});

Deno.test('disponibilités : créneaux libres et présents par jour, sans nom ; jour sans personne retiré', () => {
  assertEquals(
    openDays(
      [
        { slot_date: '2026-10-12', slot_time: '08:00:00' },
        { slot_date: '2026-10-12', slot_time: '14:00:00' },
        { slot_date: '2026-10-13', slot_time: '08:00:00' },
      ],
      [{ id: 'a' }, { id: 'b' }],
      [
        { technician_id: 'a', starts_on: '2026-10-12', ends_on: '2026-10-13' },
        { technician_id: 'b', starts_on: '2026-10-13', ends_on: '2026-10-13' },
      ],
    ),
    [{ date: '2026-10-12', heures_libres: ['08:00', '14:00'], techniciens_presents: 1 }],
  );
});

Deno.test('disponibilités : période invalide ou trop longue refusée', async () => {
  const { db, calls } = fakeDb();
  for (const input of [{}, { du: '2026-10-19', au: '2026-10-09' }, { du: '2026-01-01', au: '2026-12-31' }]) {
    assertEquals((await runReplyTool(db, CLIENT, 'disponibilites', input)).is_error, true);
  }
  assertEquals(calls, []);
});
