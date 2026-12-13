const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { memoryDatabase } = require('../../dev/fixtures/collaboration-db.cjs');
const actor = { id: '00000000-0000-4000-8000-000000000001', role: 'admin', email: 'advisor@example.test' };
const student = { id: '00000000-0000-4000-8000-000000000002', role: 'client', email: 'student@example.test', assigned_to: actor.email };
const outsider = { id: '00000000-0000-4000-8000-000000000003', role: 'client', email: 'other@example.test' };
const doc = { id: '00000000-0000-4000-8000-000000000010', user_id: student.id, name: 'CV', status: 'required', file_path: null, student_comment: null };

function setup(app, { row = doc, rejectUpload = false } = {}) {
  const db = memoryDatabase({ users: [actor, student, outsider], documents: [row] });
  let verified = 0;
  const storage = { ...require(`../../apps/${app}/lib/storage`), removeObject: async () => {},
    signedUrl: async () => 'https://example.test/private-file',
    verifyUploadedObject: async () => { verified++; if (rejectUpload) throw new Error('invalid_upload'); },
  };
  async function call(name, body, uid = student.id, method = 'POST', query = {}) {
    const filename = resolve(__dirname, `../../apps/${app}/netlify/functions/${name}.js`);
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const mocks = {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => ({ uid }) },
      '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => true },
      '../../lib/storage': storage,
      '../../lib/email': { sendEmail: async () => ({ sent: false, test: true }) },
      '../../lib/document-drive': { syncStoredDocumentToDrive: async () => ({ skipped: true }) },
    };
    vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console,
      require: name => mocks[name] || localRequire(name) }, { filename });
    const response = await module.exports.handler({ httpMethod: method, body: JSON.stringify(body), headers: {}, queryStringParameters: query });
    return { status: response.statusCode, data: JSON.parse(response.body) };
  }
  return { db, call, verified: () => verified,
    upload: (fields = {}, uid) => call('documents-upload', { id: doc.id, file_path: `${student.id}/${doc.id}/new.pdf`, file_filename: 'new.pdf', file_mime: 'application/pdf', file_size: 12, ...fields }, uid),
  };
}

for (const app of ['portal', 'robinjr', 'admin']) {
  test(`${app}: guarda el comentario con la entrega y lo devuelve al alumno y al asesor`, async () => {
    const { db, upload, call } = setup(app);
    const comment = 'Falta el sello del colegio.\nLo enviaré mañana.';
    assert.equal((await upload({ student_comment: `  ${comment}  ` })).status, 200);
    assert.equal(db.tables.documents[0].student_comment, comment);
    assert.equal(db.tables.documents[0].status, 'pending_review');
    for (const uid of [student.id, actor.id]) {
      const result = await call('documents-list', null, uid, 'GET', uid === actor.id ? { user_id: student.id } : {});
      assert.equal(result.status, 200);
      assert.equal(result.data.documents[0].student_comment, comment);
      assert.equal(result.data.documents[0].has_file, true);
    }
    const detail = await call('documents-get', null, actor.id, 'GET', { id: doc.id });
    assert.equal(detail.data.document.student_comment, comment);
    assert.equal((await upload({ student_comment: 'Reintento: no debe sobrescribir el comentario' })).status, 200);
    assert.equal(db.tables.documents[0].student_comment, comment);
  });
  test(`${app}: una nueva entrega sin comentario elimina el anterior y no altera otros requisitos`, async () => {
    const original = { ...doc, student_comment: 'Entrega anterior', file_path: `${student.id}/${doc.id}/old.pdf`, deadline: '2027-01-15', template_path: 'templates/cv.pdf' };
    for (const comment of [undefined, '', '  \n  ', null]) {
      const { db, upload } = setup(app, { row: original });
      assert.equal((await upload({ student_comment: comment })).status, 200);
      assert.equal(db.tables.documents[0].student_comment, null);
      assert.equal(db.tables.documents[0].deadline, original.deadline);
      assert.equal(db.tables.documents[0].template_path, original.template_path);
    }
  });
  test(`${app}: valida el tipo y el límite del comentario antes de confirmar la subida`, async () => {
    for (const comment of [{ text: 'No válido' }, [], true, 123, 'x'.repeat(2001)]) {
      const { db, upload, verified } = setup(app);
      assert.equal((await upload({ student_comment: comment })).status, 400);
      assert.deepEqual(db.tables.documents, [doc]);
      assert.equal(verified(), 0);
    }
    assert.equal((await setup(app).upload({ student_comment: 'x'.repeat(2000) })).status, 200);
  });
  test(`${app}: no admite comentarios sobre documentos ajenos ni pierde el anterior si falla la subida`, async () => {
    const original = { ...doc, student_comment: 'Comentario anterior' };
    const unauthorized = setup(app, { row: original });
    assert.equal((await unauthorized.upload({ student_comment: 'Ajeno' }, outsider.id)).status, 403);
    assert.deepEqual(unauthorized.db.tables.documents, [original]);
    const failed = setup(app, { row: original, rejectUpload: true });
    assert.equal((await failed.upload({ student_comment: 'Nuevo' })).status, 400);
    assert.deepEqual(failed.db.tables.documents, [original]);
    const adminUpload = setup(app, { row: original });
    assert.equal((await adminUpload.upload({ student_comment: 'No atribuir al alumno' }, actor.id)).status, 200);
    assert.equal(adminUpload.db.tables.documents[0].student_comment, null);
  });
}

test('borrar la entrega también retira su comentario, conservando el requisito', async () => {
  const { db, call } = setup('portal', { row: { ...doc, file_path: 'student/file.pdf', uploaded_at: null, student_comment: 'Comentario de la entrega retirada' } });
  assert.equal((await call('documents-remove-file', { id: doc.id, uploaded_at: null })).status, 200);
  assert.equal(db.tables.documents.length, 1);
  assert.equal(db.tables.documents[0].student_comment, null);
});

for (const app of ['portal', 'robinjr']) test(`${app}: la migración conserva documentos antiguos y limita el comentario sin hacerlo obligatorio`, async t => {
  const { PGlite } = createRequire(resolve(__dirname, '../../apps/admin/package.json'))('@electric-sql/pglite');
  const db = new PGlite(); t.after(() => db.close());
  await db.exec("create table documents(id text primary key,name text);insert into documents values('old','CV');");
  const migration = readFileSync(resolve(__dirname, `../../apps/${app}/supabase/migrations/202612130003_student_document_comments.sql`), 'utf8');
  await db.exec(migration); await db.exec(migration);
  assert.equal((await db.query('select student_comment from documents')).rows[0].student_comment, null);
  await db.query('update documents set student_comment=$1', ['x'.repeat(2000)]);
  await assert.rejects(db.query('update documents set student_comment=$1', ['x'.repeat(2001)]), error => error.code === '23514');
});
