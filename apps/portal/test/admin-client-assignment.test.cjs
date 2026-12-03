const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { previewState, uid } = require('../../../dev/fixtures/collaboration-state.cjs');

function handler(relative, db, actor, { session = true, origin = true, sync = async () => {} } = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const prefix = relative.startsWith('lib/') ? './' : '../../lib/';
  const mocks = {
    [prefix + 'supabase']: { getSupabase: () => db },
    [prefix + 'auth']: { readSessionFromEvent: () => session ? { uid: actor.id } : null },
    [prefix + 'http']: { ...require('../lib/http'), verifyOrigin: () => origin },
    [prefix + 'integration-sync']: { syncGoogleSheets: sync },
    [prefix + 'storage']: { signedUrl: async () => null },
    [prefix + 'student-phone']: { attachStudentPhones: async (_db, rows) => rows },
    [prefix + 'client-access']: {
      scopeClients: async (query, user) => ({ query: query.eq('assigned_to', user.email) }),
      canManageClient: async (_db, user, id) => db.tables.users.some((row) => row.id === id && row.assigned_to === user.email),
    },
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console, Date, require: (id) => mocks[id] || localRequire(id) }, { filename });
  return module.exports.handler;
}
function fixture() {
  const { db } = previewState();
  const actor = db.tables.users.find((row) => row.id === uid(3));
  const advisor = db.tables.users.find((row) => row.id === uid(4));
  const client = db.tables.users.find((row) => row.id === uid(13));
  return { db, actor, advisor, client };
}
const post = (body) => ({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) });

test('lists only advisors with student portal access, without returning student details', async () => {
  const { db, actor } = fixture();
  db.tables.users.push({ id: uid(99), role: 'admin', email: 'hidden@example.test', visible_tabs: ['home.students'] });
  const response = await handler('netlify/functions/admin-client-assign.js', db, actor)({ httpMethod: 'GET' });
  assert.equal(response.statusCode, 200);
  const { advisors } = JSON.parse(response.body);
  assert.equal(advisors.length, 4);
  assert.ok(advisors.some((row) => row.email === 'bruno@example.test'));
  assert.ok(advisors.every((row) => Object.keys(row).sort().join(',') === 'email,id,name'));
});

test('an advisor can transfer an owned student and preserve the whole student record', async () => {
  const { db, actor, advisor, client } = fixture();
  const previous = structuredClone(client);
  const synced = [];
  const response = await handler('netlify/functions/admin-client-assign.js', db, actor, { sync: async (_db, id) => synced.push(id) })(post({ user_id: client.id, assigned_to: ' BRUNO@example.test ' }));
  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).assigned_to, advisor.email);
  assert.equal(client.assigned_to, advisor.email);
  assert.deepEqual({ ...client, assigned_to: previous.assigned_to, updated_at: previous.updated_at }, previous);
  assert.deepEqual(synced, [client.id]);
});

test('keeps self-assignment of unassigned students and PRO reassignment working', async () => {
  for (const usePro of [false, true]) {
    const { db, actor, client } = fixture();
    client.assigned_to = usePro ? 'someone@example.test' : null;
    const user = usePro ? db.tables.users.find((row) => row.id === uid(1)) : actor;
    const response = await handler('netlify/functions/admin-client-assign.js', db, user)(post({ user_id: client.id }));
    assert.equal(response.statusCode, 200);
    assert.equal(client.assigned_to, user.email);
  }
});

test('an advisor cannot transfer another owner’s student, even when shared', async () => {
  const { db, actor, advisor } = fixture();
  const client = db.tables.users.find((row) => row.id === uid(10));
  const response = await handler('netlify/functions/admin-client-assign.js', db, actor)(post({ user_id: client.id, assigned_to: advisor.email }));
  assert.equal(response.statusCode, 403);
  assert.equal(client.assigned_to, 'manuel@project-robin.com');
});

test('rejects invalid destinations, missing portal access, and administrative targets', async () => {
  for (const email of ['', 'bad', 'missing@example.test', 'cliente10@example.test', 'hidden@example.test']) {
    const { db, actor, client } = fixture();
    db.tables.users.push({ id: uid(99), role: 'admin', email: 'hidden@example.test', visible_tabs: [] });
    const response = await handler('netlify/functions/admin-client-assign.js', db, actor)(post({ user_id: client.id, assigned_to: email }));
    assert.equal(response.statusCode, 400, email);
    assert.equal(client.assigned_to, actor.email);
  }
  const { db, actor, advisor } = fixture();
  const response = await handler('netlify/functions/admin-client-assign.js', db, actor)(post({ user_id: advisor.id }));
  assert.equal(response.statusCode, 400);
});

test('does not overwrite a concurrent assignment', async () => {
  const { db, actor, advisor, client } = fixture();
  const from = db.from;
  db.from = (table) => {
    const query = from(table);
    const update = query.update;
    query.update = (patch) => { client.assigned_to = 'new-owner@example.test'; return update(patch); };
    return query;
  };
  const response = await handler('netlify/functions/admin-client-assign.js', db, actor)(post({ user_id: client.id, assigned_to: advisor.email }));
  assert.equal(response.statusCode, 409);
  assert.equal(client.assigned_to, 'new-owner@example.test');
});

test('requires a valid session, advisor permissions, and same-origin mutations', async () => {
  const { db, actor, advisor, client } = fixture();
  const body = post({ user_id: client.id, assigned_to: advisor.email });
  assert.equal((await handler('netlify/functions/admin-client-assign.js', db, actor, { session: false })(body)).statusCode, 401);
  assert.equal((await handler('netlify/functions/admin-client-assign.js', db, actor, { origin: false })(body)).statusCode, 403);
  for (const httpMethod of ['GET', 'POST']) assert.equal((await handler('netlify/functions/admin-client-assign.js', db, client)({ ...body, httpMethod })).statusCode, 403);
  assert.equal(client.assigned_to, actor.email);
});

test('private comments keep their author and remain available to the receiving advisor after transfer', async () => {
  const { db, actor, advisor, client } = fixture();
  db.tables.crm_client_notes = [];
  const response = await handler('lib/admin-client-profile-handler.js', db, actor)(post({ user_id: client.id, action: 'notes', data: { operation: 'add', text: 'Seguimiento privado para el equipo.' } }));
  assert.equal(response.statusCode, 200);
  const note = JSON.parse(response.body).crm_notes[0];
  assert.equal(note.authorName, 'Ana Demo');
  assert.ok(note.createdAt);
  assert.equal((await handler('netlify/functions/admin-client-assign.js', db, actor)(post({ user_id: client.id, assigned_to: advisor.email }))).statusCode, 200);
  const result = await handler('netlify/functions/admin-clients-list.js', db, advisor)({ httpMethod: 'GET' });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body).clients.find((row) => row.id === client.id).crm_notes, [note]);
  assert.equal((await handler('lib/admin-client-profile-handler.js', db, actor)(post({ user_id: client.id, action: 'notes', data: { operation: 'add', text: 'Sin acceso' } }))).statusCode, 403);
});

test('students cannot read or write internal comments, including through their own profile API', async () => {
  const { db, client } = fixture();
  db.tables.crm_client_notes = [{ user_id: client.id, notes: [{ body: 'Comentario privado' }], synced_at: '2026-12-03T10:00:00Z' }];
  const response = await handler('netlify/functions/me.js', db, client)({ httpMethod: 'GET' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.includes('Comentario privado'), false);
  assert.equal('crm_notes' in JSON.parse(response.body), false);
  assert.equal((await handler('netlify/functions/admin-clients-list.js', db, client)({ httpMethod: 'GET' })).statusCode, 403);
  assert.equal((await handler('lib/admin-client-profile-handler.js', db, client)(post({ user_id: client.id, action: 'notes', data: { operation: 'add', text: 'Intento de alumno' } }))).statusCode, 403);
  assert.equal(db.tables.crm_client_notes[0].notes.length, 1);
});
