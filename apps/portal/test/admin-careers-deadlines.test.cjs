const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');

const admin = { id: 'admin', email: 'advisor@example.test', role: 'admin' };
const filename = resolve(__dirname, '../netlify/functions/admin-careers-create.js');
const localRequire = createRequire(filename);

function setup(seed = {}) {
  const db = memoryDatabase({ users: [admin], ...seed });
  const module = { exports: {} };
  const mocks = {
    '../../lib/supabase': { getSupabase: () => db },
    '../../lib/auth': { readSessionFromEvent: () => ({ uid: admin.id }) },
    '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => true },
    '../../lib/storage': { removeObject: async () => {}, copyObject: async () => { throw new Error('Unexpected storage copy'); } },
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    module, exports: module.exports, console,
    require: name => mocks[name] || localRequire(name),
  }, { filename });
  return {
    db,
    save: async payload => {
      const response = await module.exports.handler({
        httpMethod: 'POST', headers: {},
        body: JSON.stringify({ name: 'Business', university: 'Universidad de ejemplo', ...payload,
          required_docs: payload.required_docs?.map(item => ({ description: 'Documento de la solicitud.', ...item })) }),
      });
      return { status: response.statusCode, body: JSON.parse(response.body) };
    },
  };
}

test('crea una carrera con documentos sin deadline y conserva las fechas de otros requisitos', async () => {
  const { db, save } = setup();
  const response = await save({ required_docs: [
    { id: 'cv', name: 'CV', no_deadline: true, deadline: '2027-01-15' },
    { id: 'passport', name: 'Pasaporte', deadline: '2027-02-01' },
    { id: 'closing', name: 'Cierre de solicitud', type: 'event', deadline: '2027-03-01' },
  ] });
  assert.equal(response.status, 200);
  const requirements = db.tables.career_templates[0].required_docs;
  assert.equal(requirements[0].no_deadline, true);
  assert.equal(requirements[0].deadline, null);
  assert.equal(requirements[0].required, true);
  assert.equal(requirements[1].deadline, '2027-02-01');
  assert.equal(requirements[2].deadline, '2027-03-01');
  assert.equal(requirements[2].type, 'event');
});

for (const requirement of [
  { name: 'Sin marcar', deadline: null },
  { name: 'Casilla desmarcada', no_deadline: false },
  { name: 'Casilla inválida', no_deadline: 'true' },
  { name: 'Fecha imposible', deadline: '2027-02-30' },
  { name: '', no_deadline: true },
  { name: 'Evento sin fecha', type: 'event', no_deadline: true },
  { name: 'Evento con fecha imposible', type: 'event', no_deadline: true, deadline: '2027-02-30' },
]) {
  test(`rechaza requisitos incompletos: ${requirement.name || 'nombre vacío'}`, async () => {
    const { db, save } = setup();
    const response = await save({ required_docs: [requirement] });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'invalid_requirement');
    assert.equal(db.tables.career_templates?.length || 0, 0);
  });
}

test('editar un documento permite quitar y reponer su deadline sin perder el archivo validado', async () => {
  const document = { id: 'doc', user_id: 'student', career_template_id: 'career', name: 'CV', required: true,
    status: 'validated', source: 'career_template', uploaded_at: '2026-11-20T12:00:00Z', file_path: 'student/cv.pdf' };
  const { db, save } = setup({
    career_templates: [{ id: 'career', name: 'Business', required_docs: [{ id: 'cv', name: 'CV', deadline: '2027-01-15' }] }],
    client_careers: [{ user_id: 'student', career_template_id: 'career' }],
    documents: [document],
  });
  const response = await save({ id: 'career', required_docs: [{ id: 'cv', name: 'CV', no_deadline: true }] });
  assert.equal(response.status, 200);
  assert.equal(response.body.documents_created, 0);
  assert.equal(response.body.documents_removed, 0);
  assert.deepEqual(db.tables.documents, [document]);
  const stored = db.tables.career_templates[0].required_docs[0];
  assert.equal(stored.no_deadline, true);
  assert.equal(stored.deadline, null);

  const restored = await save({ id: 'career', required_docs: [{ ...stored, no_deadline: false, deadline: '2027-04-01' }] });
  assert.equal(restored.status, 200);
  assert.equal(db.tables.career_templates[0].required_docs[0].deadline, '2027-04-01');
  assert.equal(db.tables.career_templates[0].required_docs[0].no_deadline, undefined);
  assert.deepEqual(db.tables.documents, [document]);
});

test('reutiliza una plantilla registrada en la biblioteca, pero rechaza rutas ajenas', async () => {
  const { db, save } = setup({ career_templates: [{ id: 'existing', required_docs: [{ name: 'CV', template_path: 'career-templates/known/cv.pdf' }] }] });
  const valid = await save({ required_docs: [{ name: 'CV', no_deadline: true, template_path: 'career-templates/known/cv.pdf' }] });
  assert.equal(valid.status,200);
  assert.equal(valid.body.template.required_docs[0].template_path,'career-templates/known/cv.pdf');
  const invalid = await save({ required_docs: [{ name: 'CV', no_deadline: true, template_path: 'private/another-student.pdf' }] });
  assert.equal(invalid.status,400);
  assert.equal(invalid.body.error,'invalid_storage_path');
  assert.equal(db.tables.career_templates.length,2);
});

test('permite reutilizar las plantillas adjuntas de los requisitos de universidad', async () => {
  const path = 'career-templates/known/university.pdf';
  const { save } = setup({ university_templates: [{ name: 'Universidad de ejemplo', required_docs: [{ name: 'Formulario', template_path: path }] }] });
  const response = await save({ required_docs: [{ name: 'Formulario', no_deadline: true, template_path: path }] });
  assert.equal(response.status, 200);
  assert.equal(response.body.template.required_docs[0].template_path, path);
});
