const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');
const filename = resolve(__dirname, '../netlify/functions/admin-universities.js');
const localRequire = createRequire(filename);
const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'advisor@example.test', role: 'admin' };

function setup({ user = actor, authenticated = true, origin = true, seed = {} } = {}) {
  const db = memoryDatabase({ users: [user], ...seed });
  const verified = [];
  const module = { exports: {} };
  const mocks = {
    '../../lib/supabase': { getSupabase: () => db },
    '../../lib/auth': { readSessionFromEvent: () => authenticated ? { uid: user.id } : null },
    '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => origin },
    '../../lib/storage': { pathInsidePrefix: (path, prefix) => path.startsWith(prefix + '/'), uploadDescriptor: () => ({ ok: true, contentType: 'application/pdf', size: 12 }), verifyUploadedObject: async (_db, path) => verified.push(path) },
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console, require: name => mocks[name] || localRequire(name) }, { filename });
  const call = async (body, method = 'POST') => {
    const described = body && Array.isArray(body.required_docs) ? { ...body, required_docs: body.required_docs.map(item =>
      item && typeof item === 'object' && !Array.isArray(item) ? { description: 'Documento necesario para esta universidad.', ...item } : item) } : body;
    const response = await module.exports.handler({ httpMethod: method, body: JSON.stringify(described), headers: {} });
    return { status: response.statusCode, data: JSON.parse(response.body) };
  };
  return { db, verified, call };
}
const requirements = [
  { name: 'Formulario universitario', type: 'document', required: true, no_deadline: true },
  { name: 'Entrevista universitaria', type: 'event', deadline: '2027-03-01' },
];

test('guarda universidades y requisitos propios sin crear carreras y los recupera después', async () => {
  const { db, call } = setup();
  const created = await call({ name: '  Universidad nueva  ', required_docs: requirements });
  assert.equal(created.status, 200);
  const university = created.data.university;
  assert.equal(university.name, 'Universidad nueva');
  assert.equal(university.created_by, actor.email);
  assert.ok(university.required_docs.every(item => item.id));
  assert.equal(university.required_docs[0].no_deadline, true);
  assert.equal(university.required_docs[1].type, 'event');
  assert.equal(university.required_docs[1].deadline, '2027-03-01');
  assert.equal(db.tables.career_templates?.length || 0, 0);
  assert.deepEqual((await call(null, 'GET')).data.universities, [university]);
});

test('edita requisitos guardados con control de concurrencia y conserva sus IDs', async () => {
  const { call } = setup();
  const university = (await call({ name: 'UM', required_docs: requirements })).data.university;
  assert.equal(university.name, 'Maastricht University');
  const patch = { id: university.id, name: university.name, expected_updated_at: university.updated_at,
    required_docs: university.required_docs.map((item, index) => index ? { ...item, deadline: '2027-04-02' } : { ...item, name: 'Formulario actualizado' }) };
  const changed = await call(patch);
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.data.university.required_docs.map(item => item.id), university.required_docs.map(item => item.id));
  assert.equal(changed.data.university.required_docs[1].deadline, '2027-04-02');
  assert.equal((await call(patch)).status, 409);
  assert.deepEqual((await call(null, 'GET')).data.universities, [changed.data.university]);
});

test('cambiar los requisitos de universidad no altera carreras existentes ni documentos de alumnos', async () => {
  const career = { id: 'existing-career', university: 'Universidad nueva', required_docs: requirements };
  const document = { id: 'uploaded', name: 'Formulario universitario', status: 'validated', file_path: 'student/form.pdf' };
  const { call, db } = setup({ seed: { career_templates: [career], documents: [document] } });
  const university = (await call({ name: 'Universidad nueva', required_docs: requirements })).data.university;
  const response = await call({ id: university.id, name: university.name, expected_updated_at: university.updated_at, required_docs: [{ name: 'Nuevo requisito', no_deadline: true }] });
  assert.equal(response.status, 200);
  assert.deepEqual(db.tables.career_templates, [career]);
  assert.deepEqual(db.tables.documents, [document]);
});

test('valida fechas, nombres y tipos antes de escribir', async () => {
  for (const required_docs of [null, {}, [null], [[]], [{ name: '', no_deadline: true }], [{ name: 'Sin fecha' }], [{ name: 'Fecha imposible', deadline: '2027-02-30' }], [{ name: 'Evento', type: 'event', no_deadline: true }]]) {
    const { call, db } = setup();
    assert.equal((await call({ name: 'Universidad', required_docs })).status, 400);
    assert.equal(db.tables.university_templates?.length || 0, 0);
  }
});

test('solo permite plantillas registradas o una nueva subida verificada del asesor', async () => {
  const known = 'career-templates/known/form.pdf';
  const { call, verified } = setup({ seed: { career_templates: [{ required_docs: [{ template_path: known }] }] } });
  assert.equal((await call({ name: 'Con plantilla', required_docs: [{ ...requirements[0], template_path: known }] })).status, 200);
  assert.equal((await call({ name: 'Ajena', required_docs: [{ ...requirements[0], template_path: 'student/private.pdf' }] })).status, 400);
  const uploaded = `career-templates/${actor.id}/form.pdf`;
  assert.equal((await call({ name: 'Nueva subida', required_docs: [{ ...requirements[0], template_path: uploaded, template_filename: 'form.pdf', template_mime: 'application/pdf', template_size: 12 }] })).status, 200);
  assert.deepEqual(verified, [uploaded]);
  assert.equal((await call({ name: 'Subida ajena', required_docs: [{ ...requirements[0], template_path: known, template_size: 12 }] })).status, 400);
});

test('requiere sesión administrativa y origen permitido', async () => {
  const payload = { name: 'Universidad', required_docs: requirements };
  assert.equal((await setup({ authenticated: false }).call(payload)).status, 401);
  assert.equal((await setup({ origin: false }).call(payload)).status, 403);
  const { call, db } = setup({ user: { ...actor, role: 'client' } });
  assert.equal((await call(null, 'GET')).status, 403);
  assert.equal((await call(payload)).status, 403);
  assert.equal(db.tables.university_templates?.length || 0, 0);
});

test('la migración protege los requisitos universitarios y evita nombres duplicados', async t => {
  const { PGlite } = createRequire(resolve(__dirname, '../../admin/package.json'))('@electric-sql/pglite');
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  const sql = readFileSync(resolve(__dirname, '../supabase/migrations/202612040002_create_university_templates.sql'), 'utf8');
  await db.exec(sql); await db.exec(sql);
  await db.query('insert into university_templates(name,name_key,created_by) values($1,$2,$3)', ['Universidad nueva', 'universidad nueva', actor.email]);
  await assert.rejects(db.query('insert into university_templates(name,name_key,created_by) values($1,$2,$3)', ['UNIVERSIDAD NUEVA', 'universidad nueva', actor.email]), error => error.code === '23505');
  const { rows } = await db.query("select has_table_privilege('anon','university_templates','select') as anon,has_table_privilege('authenticated','university_templates','update') as authenticated,has_table_privilege('service_role','university_templates','insert') as service");
  assert.deepEqual(rows[0], { anon: false, authenticated: false, service: true });
});
