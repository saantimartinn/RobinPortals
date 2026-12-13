const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');

const advisor = { id: 'advisor', email: 'advisor@example.test', role: 'admin' };
const student = { id: 'student', email: 'student@example.test', assigned_to: advisor.email };
function setup({ actor = advisor, session = true, origin = true, assignedTo = advisor.email, assignment = true } = {}) {
  const db = memoryDatabase({ users: [advisor, { ...student, assigned_to: assignedTo }],
    client_careers: [
      ...(assignment ? [{ id: 'assignment', user_id: student.id, career_template_id: 'career', is_applied: false }] : []),
      { id: 'other-student', user_id: 'other', career_template_id: 'career', is_applied: false },
      { id: 'other-career', user_id: student.id, career_template_id: 'second-career', is_applied: false },
    ], documents: [{ id: 'doc', user_id: student.id, name: 'CV', status: 'validated' }],
  });
  const filename = resolve(__dirname, '../netlify/functions/admin-careers-assign.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const mocks = {
    '../../lib/supabase': { getSupabase: () => db },
    '../../lib/auth': { readSessionFromEvent: () => session ? { uid: actor.id } : null },
    '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => origin },
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console,
    require: name => mocks[name] || localRequire(name) }, { filename });
  return { db, save: async (is_applied, fields = {}) => {
    const response = await module.exports.handler({ httpMethod: 'POST', headers: {},
      body: JSON.stringify({ user_id: student.id, career_template_id: 'career', action: 'set_applied', is_applied, ...fields }) });
    return { status: response.statusCode, body: JSON.parse(response.body) };
  } };
}

test('el asesor guarda aplicada y no aplicada por alumno y carrera sin tocar documentos ni otras asignaciones', async () => {
  const { db, save } = setup();
  const original = structuredClone(db.tables);
  const applied = await save(true);
  assert.equal(applied.status, 200);
  assert.equal(applied.body.assignment.is_applied, true);
  assert.equal((await save(true)).body.assignment.is_applied, true, 'repetir el estado no lo alterna');
  assert.equal(db.tables.client_careers[0].is_applied, true);
  assert.deepEqual(db.tables.client_careers.slice(1), original.client_careers.slice(1));
  assert.deepEqual(db.tables.documents, original.documents);
  assert.equal((await save(false)).body.assignment.is_applied, false);
  assert.deepEqual(db.tables.client_careers, original.client_careers);
});

test('solo permite modificar carreras ya asignadas y nunca crea otra asignación', async () => {
  const { db, save } = setup({ assignment: false });
  assert.equal((await save(true)).status, 404);
  assert.equal(db.tables.client_careers.length, 2);
});

test('requiere sesión, origen válido, asesor y permiso sobre el alumno', async () => {
  for (const [options, expected] of [
    [{ session: false }, 401], [{ origin: false }, 403], [{ actor: student }, 403], [{ assignedTo: 'someone@example.test' }, 403],
  ]) {
    const { db, save } = setup(options);
    assert.equal((await save(true)).status, expected);
    assert.equal(db.tables.client_careers[0].is_applied, false);
  }
});

test('rechaza valores no booleanos y acciones desconocidas sin crear ni modificar asignaciones', async () => {
  const { db, save } = setup();
  for (const value of [undefined, null, 'true', 'false', 0, 1]) assert.equal((await save(value)).status, 400);
  assert.equal((await save(true, { action: 'applied' })).status, 400);
  assert.equal(db.tables.client_careers.length, 3);
  assert.equal(db.tables.client_careers[0].is_applied, false);
});

test('la migración inicia las asignaciones existentes y nuevas en no aplicada, sin borrar estados guardados', async t => {
  const { PGlite } = createRequire(resolve(__dirname, '../../admin/package.json'))('@electric-sql/pglite');
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create table client_careers(id integer primary key); insert into client_careers(id) values(1)');
  const migration = readFileSync(resolve(__dirname, '../supabase/migrations/202612130002_client_career_application_status.sql'), 'utf8');
  await db.exec(migration);
  await db.exec('insert into client_careers(id) values(2)');
  assert.deepEqual((await db.query('select is_applied from client_careers order by id')).rows, [{ is_applied: false }, { is_applied: false }]);
  await db.exec('update client_careers set is_applied=true where id=1');
  await db.exec(migration);
  assert.equal((await db.query('select is_applied from client_careers where id=1')).rows[0].is_applied, true);
  await assert.rejects(db.exec('update client_careers set is_applied=null where id=1'), error => error.code === '23502');
});
