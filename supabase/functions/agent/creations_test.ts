import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import type { SupabaseClient } from '@supabase/supabase-js';
import { toolAllowed } from './access.ts';
import { IMMEDIATE_ACTIONS, runAction, validSiret } from './actions.ts';

type Rpc = Record<string, (args: Record<string, unknown>) => { data?: unknown; error?: { message: string } }>;

/** Fausse base : seule l'action proposée s'écrit (agent_actions). */
function fakeDb(data: Record<string, unknown[]>, rpc: Rpc = {}) {
  const inserts: { kind: string; payload: Record<string, unknown>; summary: string }[] = [];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const query = (table: string): unknown =>
    new Proxy({}, {
      get(_, key: string) {
        if (key === 'then') {
          return (resolve: (value: unknown) => void) => resolve({ data: data[table] ?? [], error: null });
        }
        if (key === 'insert') {
          return (row: (typeof inserts)[number]) => {
            if (table !== 'agent_actions') throw new Error(`écriture interdite : ${table}`);
            inserts.push(row);
            const saved = { id: 'a1', kind: row.kind, summary: row.summary };
            return { select: () => ({ single: () => Promise.resolve({ data: saved, error: null }) }) };
          };
        }
        if (['update', 'upsert', 'delete'].includes(key)) throw new Error('écriture interdite');
        return () => query(table);
      },
    });
  const db = {
    from: query,
    rpc: (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return Promise.resolve({ data: null, error: null, ...rpc[name]?.(args) });
    },
  } as unknown as SupabaseClient;
  return { db, inserts, calls };
}

const MOREAU = { id: 'c1', name: 'Transports Moreau', name_key: 'TRANSPORTSMOREAU', email: null };
const TRUCK = { plate: 'FG-218-KL', vehicle_type: 'pl', client_id: 'c1', client_name: 'Transports Moreau' };
const RATE: Rpc = { labor_rate_for: () => ({ data: 90 }) };

Deno.test('SIRET : clé vérifiée, règle de La Poste comprise', () => {
  assert(validSiret('73282932000074'));
  assert(!validSiret('73282932000075'));
  assert(validSiret('35600000000001'));
  assert(!validSiret('7328293200007'));
});

Deno.test('nouveau client : préparé, pas créé, résumé relisible', async () => {
  const { db, inserts } = fakeDb({});
  const result = await runAction(db, 'preparer_client', {
    type: 'entreprise',
    nom: 'Frigo Vasseur',
    email: 'Compta@Vasseur.fr',
    siret: '732 829 320 00074',
  }, null);
  assertEquals(result.is_error, false, result.content);
  assertStringIncludes(result.content, 'pas encore faite');
  assertEquals(inserts[0]?.kind, 'new_client');
  assertEquals(inserts[0]?.payload.email, 'compta@vasseur.fr');
  assertEquals(inserts[0]?.payload.siret, '73282932000074');
  assertEquals(
    inserts[0]?.summary,
    'Nouveau client : Frigo Vasseur, compta@vasseur.fr, SIRET 73282932000074',
  );
});

Deno.test('nouveau client : doublon, nom proche, SIRET ou e-mail faux refusés', async () => {
  const { db, inserts } = fakeDb({ clients: [MOREAU] });
  const ask = (input: Record<string, unknown>) =>
    runAction(db, 'preparer_client', { type: 'entreprise', ...input }, null);
  assertStringIncludes((await ask({ nom: 'transports-moreau' })).content, 'existe déjà');
  assertStringIncludes((await ask({ nom: 'Transports Moreau Lyon' })).content, 'nom proche');
  assertStringIncludes((await ask({ nom: 'Autre', siret: '12345678900001' })).content, 'SIRET invalide');
  assertStringIncludes((await ask({ nom: 'Autre', email: 'pas un mail' })).content, 'invalide');
  assertStringIncludes((await ask({ type: 'particulier', nom: 'Durand' })).content, 'prénom');
  assertEquals(inserts, []);
  assertEquals((await ask({ nom: 'Transports Moreau Lyon', confirme_nouveau: true })).is_error, false);
});

Deno.test('nouvel OR : client et type repris du véhicule, OR déjà ouvert signalé', async () => {
  const { db, inserts } = fakeDb({
    v_vehicles_overview: [TRUCK],
    v_repair_orders_overview: [{ number: 'OR00490' }],
    technicians: [{ id: 't1', display_name: 'Karim' }],
  });
  const result = await runAction(db, 'preparer_or', {
    immatriculation: 'fg 218 kl',
    travaux: ['Vidange', 'Bruit à l’avant'],
    technicien: 'karim',
    date: '2099-12-14',
    heure: '08:00',
    duree_minutes: 90,
  }, null);
  assertEquals(result.is_error, false, result.content);
  assertEquals(inserts[0]?.payload, {
    client_name: 'Transports Moreau',
    plate: 'FG-218-KL',
    vehicle_type: 'pl',
    requested_work: 'Vidange\nBruit à l’avant',
    mileage: null,
    technician_id: 't1',
    date: '2099-12-14',
    start_time: '08:00',
    end_time: '09:30',
  });
  assertStringIncludes(inserts[0]!.summary, 'déjà en cours : OR00490');
});

Deno.test('nouvel OR : véhicule inconnu, autre client ou client inconnu : question, rien de préparé', async () => {
  const order = (db: SupabaseClient, input: Record<string, unknown>) =>
    runAction(db, 'preparer_or', { immatriculation: 'XX-999-YY', travaux: ['Vidange'], ...input }, null);
  const empty = fakeDb({});
  assertStringIncludes((await order(empty.db, {})).content, 'à quel client');
  assertStringIncludes((await order(empty.db, { client: 'Vasseur' })).content, 'preparer_client');
  const known = fakeDb({ clients: [MOREAU] });
  assertStringIncludes((await order(known.db, { client: 'Transports Moreau' })).content, 'PL, un VUL');
  const other = fakeDb({ clients: [{ ...MOREAU, id: 'c2' }], v_vehicles_overview: [TRUCK] });
  assertStringIncludes((await order(other.db, { client: 'Transports Moreau' })).content, 'est à');
  assertEquals([...empty.inserts, ...known.inserts, ...other.inserts], []);
});

Deno.test('nouvel OR : client dont la création vient d’être préparée', async () => {
  const { db, inserts } = fakeDb({ agent_actions: [{ payload: { client_name: 'Frigo Vasseur' } }] });
  const result = await runAction(db, 'preparer_or', {
    client: 'frigo vasseur',
    immatriculation: 'xx-999-yy',
    type_vehicule: 'vul',
    travaux: ['Vidange'],
  }, null);
  assertEquals(result.is_error, false, result.content);
  assertEquals(inserts[0]?.summary, 'Nouvel OR pour XX-999-YY (nouveau véhicule), Frigo Vasseur : Vidange');
});

Deno.test('devis : main-d’œuvre au taux du client, prix inconnu laissé vide et annoncé', async () => {
  const { db, inserts } = fakeDb({ v_vehicles_overview: [TRUCK] }, RATE);
  const result = await runAction(db, 'preparer_devis', {
    immatriculation: 'FG-218-KL',
    lignes: [
      { type: 'main_oeuvre', description: 'Alternateur', quantite: 1.5 },
      { type: 'piece', description: 'Alternateur', quantite: 1, prix_ht: 420 },
      { type: 'piece', description: 'Courroie', quantite: 1 },
    ],
  }, null);
  assertEquals(result.is_error, false, result.content);
  assertEquals(inserts[0]?.payload.lines, [
    { type: 'labor', description: 'Alternateur', quantity: 1.5 },
    { type: 'part', description: 'Alternateur', quantity: 1, unit_price: 420 },
    { type: 'part', description: 'Courroie', quantity: 1, unit_price: null },
  ]);
  assertStringIncludes(inserts[0]!.summary, 'au moins 555 € HT avant remise');
  assertStringIncludes(inserts[0]!.summary, 'Courroie (prix à compléter)');
});

Deno.test('devis sans véhicule : type repris s’il est le même partout, sinon demandé', async () => {
  const quote = (types: string[]) => {
    const fake = fakeDb(
      { clients: [MOREAU], vehicles: types.map((vehicle_type) => ({ vehicle_type })) },
      RATE,
    );
    const input = {
      client: 'Transports Moreau',
      lignes: [{ type: 'main_oeuvre', description: 'Vidange', quantite: 1 }],
    };
    return runAction(fake.db, 'preparer_devis', input, null).then((result) => ({ ...fake, result }));
  };
  const vans = await quote(['vul', 'vul']);
  assertEquals(vans.inserts[0]?.payload.vehicle_type, 'vul');
  assertEquals(vans.calls[0]?.args.p_vehicle_type, 'vul');
  for (const types of [['pl', 'vul'], []]) {
    const mixed = await quote(types);
    assertStringIncludes(mixed.result.content, 'quel véhicule');
    assertEquals(mixed.inserts, []);
  }
});

Deno.test('devis : d’un OR, forfait ambigu, lignes en trop', async () => {
  const order = fakeDb({
    v_repair_orders_overview: [{ id: 'ro1', number: 'OR00488', plate: null, status: 'in_progress' }],
  });
  await runAction(order.db, 'preparer_devis', { numero_or: '488' }, null);
  assertEquals(order.inserts[0]?.payload, { repair_order_id: 'ro1' });
  const lines = [{ type: 'forfait', description: 'Vidange', quantite: 1 }];
  const both = await runAction(order.db, 'preparer_devis', { numero_or: '488', lignes: lines }, null);
  assertStringIncludes(both.content, 'reprises');
  const packages = ['Vidange PL', 'Vidange complète'].map((name, id) => ({
    id: String(id),
    name,
    category: null,
    price: 200,
  }));
  const vague = fakeDb({ v_vehicles_overview: [TRUCK], service_packages: packages }, RATE);
  const result = await runAction(vague.db, 'preparer_devis', {
    immatriculation: 'FG-218-KL',
    lignes: lines,
  }, null);
  assertStringIncludes(result.content, 'plusieurs forfaits');
});

Deno.test('statut d’une pièce : seule action faite tout de suite, échec signalé', async () => {
  assertEquals([...IMMEDIATE_ACTIONS], ['changer_statut_piece']);
  const data = {
    v_repair_orders_overview: [{ id: 'ro1', number: 'OR00488', plate: null, status: 'in_progress' }],
    ro_lines: [{
      id: 'l1',
      description: 'Filtre',
      manufacturer_ref: null,
      oem_ref: null,
      order_status: 'ordered',
    }],
  };
  const input = { numero_or: '488', piece: 'filtre' };
  const ok = fakeDb(data, { execute_agent_action: () => ({ data: { status: 'done' } }) });
  const done = await runAction(ok.db, 'changer_statut_piece', input, null);
  assertEquals(ok.calls, [{ name: 'execute_agent_action', args: { p_action_id: 'a1' } }]);
  assertStringIncludes(done.content, 'C’est fait');
  assertEquals(done.actions, []);
  const refused = fakeDb(data, {
    execute_agent_action: () => ({ data: { status: 'failed', error: 'OR déjà facturé' } }),
  });
  const failed = await runAction(refused.db, 'changer_statut_piece', input, null);
  assert(failed.is_error);
  assertStringIncludes(failed.content, 'OR déjà facturé');
  // Les créations attendent toujours la validation
  const prepared = fakeDb({ v_vehicles_overview: [TRUCK] });
  await runAction(prepared.db, 'preparer_or', { immatriculation: 'FG-218-KL', travaux: ['Vidange'] }, null);
  assertEquals(prepared.calls, []);
});

Deno.test('réception : aucune création', () => {
  for (const name of ['preparer_client', 'preparer_or', 'preparer_devis', 'changer_statut_piece']) {
    assert(!toolAllowed(name, false), name);
  }
});
