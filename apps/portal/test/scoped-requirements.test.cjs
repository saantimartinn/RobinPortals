const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');
const uid = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const admin = { id: uid(1), email: 'advisor@example.test', role: 'admin' };
const student = { id: uid(2), email: 'student@example.test', role: 'client', assigned_to: admin.email };
const otherStudent = { ...student, id: uid(3), email: 'other@example.test', assigned_to: 'another@example.test' };
const careerA = { id: uid(10), name: 'Business', university: 'UM', required_docs: [{ id: 'existing', name: 'Documento particular', no_deadline: true }] };
const careerB = { id: uid(11), name: 'Economics', university: 'Maastricht University', required_docs: [] };
const careerC = { id: uid(12), name: 'Medicine', university: 'Groningen University', required_docs: [] };
const uni = { id: uid(20), name: 'Maastricht University', name_key: 'maastricht university', required_docs: [], updated_at: '2026-12-01T00:00:00Z' };

function load(relative, mocks) {
  const filename = resolve(__dirname, '..', relative);
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console,
    require: name => mocks[name] || localRequire(name) }, { filename });
  return module.exports;
}
function setup({ actor = admin, target = student, origin = true, authenticated = true, seed = {} } = {}) {
  const db = memoryDatabase({ users: [admin, target, otherStudent], university_templates: [uni], career_templates: [careerA, careerB, careerC],
    client_careers: [{ user_id: student.id, career_template_id: careerA.id }, { user_id: student.id, career_template_id: careerB.id },
      { user_id: otherStudent.id, career_template_id: careerB.id }], ...seed });
  const copies = [], removed = [], verified = [];
  const storage = { removeObject: async (_db, path) => removed.push(path),
    pathInsidePrefix: (path, prefix) => path.startsWith(prefix + '/'),
    uploadDescriptor: () => ({ ok: true, contentType: 'application/pdf', size: 12 }),
    verifyUploadedObject: async (_db, path, options) => {
      if (!path.startsWith(options.keyPrefix + '/')) throw new Error('invalid_storage_path');
      verified.push(path);
    },
    copyObject: async (_db, path, options) => {
      const copy = `${options.keyPrefix}/copy-${copies.length}.pdf`; copies.push({ source: path, path: copy }); return { path: copy };
    } };
  const service = load('lib/university-requirement-add.js', { './storage': storage });
  function handler(name, caller = actor, body, method = 'POST', query = {}) {
    return load(`netlify/functions/${name}.js`, {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => authenticated ? { uid: caller.id } : null },
      '../../lib/http': { ...require('../lib/http'), verifyOrigin: () => origin },
      '../../lib/storage': storage,
      '../../lib/university-requirement-add': service,
    }).handler({ httpMethod: method, body: JSON.stringify(body), headers: {}, queryStringParameters: query })
      .then(response => ({ status: response.statusCode, data: JSON.parse(response.body) }));
  }
  return { db, copies, removed, verified,
    add: fields => handler('admin-documents-add', actor, { user_id: target.id, name: 'Nuevo requisito', description: 'Documento necesario para la solicitud.', no_deadline: true, ...fields }),
    list: caller => handler('documents-list', caller, null, 'GET', caller.role === 'client' ? {} : { user_id: target.id }),
    remove: (id, caller = actor) => handler('admin-documents-delete', caller, { id, type: 'event' }),
  };
}

test('independiente solicita un documento solo al alumno abierto sin cambiar universidades ni carreras', async () => {
  const { db, add } = setup();
  const before = structuredClone([db.tables.career_templates, db.tables.university_templates]);
  const response = await add({ scope: 'independent' });
  assert.equal(response.status, 200);
  assert.equal(db.tables.documents.length, 1);
  assert.equal(db.tables.documents[0].user_id, student.id);
  assert.equal(db.tables.documents[0].career_template_id, undefined);
  assert.deepEqual([db.tables.career_templates, db.tables.university_templates], before);
});

test('el documento universitario llega a todas sus carreras y alumnos asignados, sin duplicar carreras compartidas', async () => {
  const { db, add } = setup();
  const result = await add({ scope: 'university', university: 'UM', deadline: '2027-01-15', no_deadline: false });
  assert.equal(result.status, 200);
  assert.equal(result.data.careers_updated, 2);
  assert.equal(result.data.documents_created, 2);
  assert.equal(result.data.university, 'Maastricht University');
  assert.equal(db.tables.university_templates[0].required_docs[0].name, 'Nuevo requisito');
  assert.equal(db.tables.career_templates[0].required_docs.length, 2);
  assert.equal(db.tables.career_templates[1].required_docs.length, 1);
  assert.deepEqual(db.tables.career_templates[2], careerC);
  assert.deepEqual(db.tables.documents.map(doc => doc.user_id).sort(), [student.id, otherStudent.id].sort());
  assert.ok(db.tables.documents.every(doc => doc.deadline === '2027-01-15' && doc.no_deadline === false && doc.source === 'career_template'));
  const repeated = await add({ scope: 'university', university: 'Maastricht University', no_deadline: true });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.data.careers_updated, 0);
  assert.equal(repeated.data.documents_created, 0);
  assert.equal(db.tables.university_templates[0].required_docs.length, 1);
  assert.equal(db.tables.university_templates[0].required_docs[0].deadline, '2027-01-15');
});

test('conserva archivos validados, estados y fechas de requisitos ya existentes', async () => {
  const uploaded = { id: uid(30), user_id: student.id, name: 'CV', status: 'validated', file_path: 'student/cv.pdf', deadline: '2027-02-01' };
  const existingRequirement = { id: 'cv', name: 'CV', deadline: '2027-02-01' };
  const { db, add } = setup({ seed: { documents: [uploaded], career_templates: [{ ...careerA, required_docs: [existingRequirement] }, careerB, careerC] } });
  assert.equal((await add({ scope: 'university', university: 'UM', name: 'CV', no_deadline: true })).status, 200);
  assert.deepEqual(db.tables.documents.find(doc => doc.id === uploaded.id), uploaded);
  assert.deepEqual(db.tables.career_templates[0].required_docs, [existingRequirement]);
  assert.equal(db.tables.documents.length, 2);
});

test('un evento universitario se guarda en la plantilla y en todas las carreras, sin crear documentos', async () => {
  const { db, add } = setup();
  const response = await add({ scope: 'university', university: 'UM', type: 'event', name: 'Entrevista', deadline: '2027-03-20', no_deadline: false });
  assert.equal(response.status, 200);
  assert.equal(response.data.careers_updated, 2);
  assert.equal(response.data.documents_created, 0);
  const event = db.tables.university_templates[0].required_docs[0];
  assert.equal(event.type, 'event');
  assert.equal(event.deadline, '2027-03-20');
  assert.equal(db.tables.career_templates[0].required_docs[1].id, event.id);
  assert.equal(db.tables.documents?.length || 0, 0);
  assert.equal(db.tables.student_events?.length || 0, 0);
});

test('una universidad sin carreras conserva el requisito para carreras futuras sin asignarlo al alumno abierto', async () => {
  const { db, add } = setup();
  const response = await add({ scope: 'university', university: 'Universidad nueva' });
  assert.equal(response.status, 200);
  assert.equal(response.data.careers_updated, 0);
  assert.equal(response.data.documents_created, 0);
  assert.ok(db.tables.university_templates.find(row => row.name === 'Universidad nueva').required_docs.some(row => row.name === 'Nuevo requisito'));
});

test('crear una plantilla universitaria implícita conserva los requisitos predeterminados de esa universidad', async () => {
  const { db, add } = setup({ seed: { university_templates: [] } });
  const response = await add({ scope: 'university', university: 'UM' });
  assert.equal(response.status, 200);
  const requirements = db.tables.university_templates[0].required_docs;
  assert.ok(requirements.some(row => row.name === 'Permission for document verification'));
  assert.ok(requirements.some(row => row.name === 'Nuevo requisito'));
});

test('el evento independiente se devuelve al alumno y al asesor, y su borrado respeta la asignación', async () => {
  const { db, add, list, remove } = setup();
  const response = await add({ scope: 'independent', type: 'event', name: 'Reunión personal', deadline: '2027-02-20', no_deadline: false });
  assert.equal(response.status, 200);
  const id = response.data.event.id;
  for (const actor of [admin, student]) {
    const result = await list(actor);
    assert.equal(result.status, 200);
    assert.equal(result.data.events[0].id, id);
  }
  assert.equal((await remove(id, student)).status, 403);
  db.tables.users.find(row => row.id === student.id).assigned_to = 'another@example.test';
  assert.equal((await remove(id)).status, 403);
  db.tables.users.find(row => row.id === student.id).assigned_to = admin.email;
  assert.equal((await remove(id)).status, 200);
  assert.equal(db.tables.student_events.length, 0);
  assert.equal(db.tables.documents.length, 0);
  assert.deepEqual(db.tables.career_templates, [careerA, careerB, careerC]);
});

test('las plantillas de universidad se verifican y copian a cada alumno; un fallo no deja cambios parciales', async () => {
  const { db, add, copies, removed, verified } = setup();
  const path = `career-templates/${admin.id}/form.pdf`;
  const fields = { scope: 'university', university: 'UM', template_path: path, template_filename: 'form.pdf', template_mime: 'application/pdf', template_size: 12 };
  assert.equal((await add(fields)).status, 200);
  assert.deepEqual(verified, [path]);
  assert.equal(copies.length, 2);
  assert.ok(db.tables.documents.every(doc => doc.template_path.startsWith(`${doc.user_id}/templates/`)));
  assert.equal(removed.length, 0);
  const before = structuredClone([db.tables.university_templates, db.tables.career_templates, db.tables.documents]);
  db.rpc = async () => ({ data: null, error: { code: '40001' } });
  const failed = await add({ ...fields, name: 'Otro formulario' });
  assert.equal(failed.status, 409);
  assert.deepEqual([db.tables.university_templates, db.tables.career_templates, db.tables.documents], before);
  assert.equal(copies.length, 4);
  assert.deepEqual(removed, copies.slice(2).map(copy => copy.path));
  assert.equal((await add({ ...fields, template_path: 'student/private.pdf' })).status, 400);
});

test('valida ámbito, fechas y sesión antes de añadir o propagar requisitos', async () => {
  for (const fields of [
    { scope: 'university' }, { scope: 'university', university: [] }, { scope: 'university', university: '---' },
    { scope: 'independent', university: 'UM' }, { scope: 'other' }, { type: 'unknown' }, { name: {} },
    { scope: 'university', university: 'UM', career_template_id: careerA.id },
    { type: 'event' }, { type: 'event', deadline: '2027-02-30' },
    { type: 'event', deadline: '2027-02-15', template_path: 'any.pdf' },
  ]) {
    const { db, add } = setup();
    assert.equal((await add(fields)).status, 400, JSON.stringify(fields));
    assert.equal(db.tables.documents?.length || 0, 0);
    assert.deepEqual(db.tables.career_templates, [careerA, careerB, careerC]);
  }
  const fields = { scope: 'university', university: 'UM' };
  assert.equal((await setup({ authenticated: false }).add(fields)).status, 401);
  assert.equal((await setup({ origin: false }).add(fields)).status, 403);
  assert.equal((await setup({ actor: student }).add(fields)).status, 403);
  assert.equal((await setup({ target: { ...student, assigned_to: 'another@example.test' } }).add(fields)).status, 403);
});
