const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');

const admin = { id: 'admin', email: 'advisor@example.test', role: 'admin' };
const student = { id: '11111111-1111-4111-8111-111111111111', email: 'student@example.test', role: 'client', assigned_to: admin.email };

function setup(actor = admin, client = student, seed = {}) {
  const db = memoryDatabase({ users: [admin, client], documents: [], ...seed });
  function handler(name, uid = actor.id) {
    const filename = resolve(__dirname, `../netlify/functions/${name}.js`);
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const mocks = {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => ({ uid }) },
      '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => true },
      '../../lib/storage': { removeObject: async () => {} },
    };
    vm.runInNewContext(readFileSync(filename, 'utf8'), {
      module, exports: module.exports, console,
      require: name => mocks[name] || localRequire(name),
    }, { filename });
    return module.exports.handler;
  }
  return {
    db,
    add: async fields => {
      const response = await handler('admin-documents-add')({ httpMethod: 'POST', headers: {},
        body: JSON.stringify({ user_id: client.id, name: 'Carta adicional', description: 'Documento adicional de la solicitud.', required: true, ...fields }) });
      return { status: response.statusCode, body: JSON.parse(response.body) };
    },
    list: async uid => {
      const response = await handler('documents-list', uid)({ httpMethod: 'GET', headers: {},
        queryStringParameters: uid === client.id ? {} : { user_id: client.id } });
      assert.equal(response.statusCode, 200);
      return JSON.parse(response.body).documents;
    },
  };
}

for (const choice of [
  { deadline: '2027-04-15', no_deadline: false },
  { deadline: null, no_deadline: true },
]) {
  test(`guarda un documento suelto ${choice.no_deadline ? 'sin deadline' : 'con fecha'} y lo devuelve al alumno y al administrador`, async () => {
    const { add, list } = setup();
    const response = await add(choice);
    assert.equal(response.status, 200);
    for (const uid of [admin.id, student.id]) {
      const documents = await list(uid);
      assert.equal(documents.length, 1);
      assert.equal(documents[0].deadline, choice.deadline);
      assert.equal(documents[0].no_deadline, choice.no_deadline);
      assert.equal(documents[0].source, 'admin_custom');
      assert.equal(documents[0].career_template_id, undefined);
    }
  });
}

test('marcar sin deadline descarta una fecha seleccionada anteriormente', async () => {
  const { add } = setup();
  const response = await add({ deadline: '2027-04-15', no_deadline: true });
  assert.equal(response.status, 200);
  assert.equal(response.body.document.deadline, null);
  assert.equal(response.body.document.no_deadline, true);
});

for (const fields of [{}, { deadline: '2027-02-30' }, { deadline: '15/04/2027' }, { no_deadline: 'true' }, { no_deadline: false }]) {
  test(`rechaza una elección de deadline inválida: ${JSON.stringify(fields)}`, async () => {
    const { db, add } = setup();
    const response = await add(fields);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'invalid_deadline');
    assert.equal(db.tables.documents.length, 0);
  });
}

test('las nuevas fechas no permiten solicitar documentos de otro responsable', async () => {
  const { db, add } = setup(admin, { ...student, assigned_to: 'another@example.test' });
  const response = await add({ deadline: '2027-04-15' });
  assert.equal(response.status, 403);
  assert.equal(response.body.error, 'client_not_assigned');
  assert.equal(db.tables.documents.length, 0);
});

test('solo permite solicitar documentos para carreras asignadas al alumno y normaliza su nombre', async () => {
  const careerId = '22222222-2222-4222-8222-222222222222';
  const { db, add } = setup(admin, student, {
    client_careers: [{ user_id: student.id, career_template_id: careerId }],
    career_templates: [{ id: careerId, name: 'Business', university: 'Groningen University' }],
  });
  const saved = await add({ career_template_id: careerId, name: 'Notas de 1º de bachillerato', no_deadline: true });
  assert.equal(saved.status,200);
  assert.equal(saved.body.document.career_template_id,careerId);
  assert.equal(saved.body.document.name,'Notas de 1º de bachillerato o equivalentes');
  const rejected = await add({ career_template_id: '33333333-3333-4333-8333-333333333333', no_deadline: true });
  assert.equal(rejected.status,403);
  assert.equal(db.tables.documents.length,1);
});

test('la migración conserva documentos antiguos y rechaza fechas contradictorias', async () => {
  const adminRequire = createRequire(resolve(__dirname, '../../admin/package.json'));
  const { PGlite } = adminRequire('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec("create table public.documents(id text primary key,name text); insert into public.documents values('legacy','Documento existente');");
    await db.exec(readFileSync(resolve(__dirname, '../supabase/migrations/202612010001_document_deadlines.sql'), 'utf8'));
    const legacy = (await db.query("select deadline,no_deadline from public.documents where id='legacy'")).rows[0];
    assert.equal(legacy.deadline, null);
    assert.equal(legacy.no_deadline, false);
    await db.exec("insert into public.documents(id,deadline,no_deadline) values('dated','2027-04-15',false),('undated',null,true);");
    await assert.rejects(db.exec("insert into public.documents(id,deadline,no_deadline) values('contradictory','2027-04-15',true);"));
    await assert.rejects(db.exec("insert into public.documents(id,deadline) values('invalid','2027-02-30');"));
    assert.equal((await db.query('select count(*)::int as total from public.documents')).rows[0].total, 3);
  } finally { await db.close(); }
});
