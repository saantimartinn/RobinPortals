const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');
const realStorage = require('../lib/storage');
const uid = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const advisor = { id: uid(1), role: 'admin', email: 'advisor@example.test' };
const student = { id: uid(2), role: 'client', email: 'student@example.test', assigned_to: advisor.email };
const stranger = { id: uid(3), role: 'client', email: 'other@example.test' };
const document = { id: uid(10), user_id: student.id, career_template_id: uid(20), name: 'CV', required: true,
  source: 'career_template', deadline: '2027-01-15', no_deadline: false, instructions: 'Usa la plantilla',
  template_path: `${student.id}/templates/cv.pdf`, template_filename: 'plantilla.pdf', template_mime: 'application/pdf',
  file_path: `${student.id}/${uid(10)}/original.pdf`, file_filename: 'original.pdf', file_mime: 'application/pdf',
  status: 'validated', uploaded_at: '2026-12-01T10:00:00+00:00', uploaded_by: 'client',
  validated_at: '2026-12-02T10:00:00+00:00', validated_by: advisor.email, rejection_reason: null };

function setup({ actor = student, row = document, session = true, origin = true, beforeUpdate, failWrite = false, rejectUpload = false } = {}) {
  const db = memoryDatabase({ users: [advisor, student, stranger], documents: row ? [row] : [] });
  const removed = [], verified = [], emails = [], drive = [];
  const from = db.from.bind(db);
  db.from = table => {
    const query = from(table);
    if (table === 'documents') {
      const update = query.update;
      query.update = values => {
        if (beforeUpdate) beforeUpdate(db.tables.documents[0]);
        if (failWrite) query.then = (resolve, reject) => Promise.resolve({ data: null, error: new Error('test_write_failed') }).then(resolve, reject);
        return update(values);
      };
    }
    return query;
  };
  const storage = { ...realStorage,
    removeObject: async (_db, path) => removed.push(path),
    signedUrl: async (_db, path) => `https://private.example.test/${path}`,
    verifyUploadedObject: async (_db, path, options) => {
      if (rejectUpload || !realStorage.pathInsidePrefix(path, options.keyPrefix)) throw new Error('invalid_upload');
      verified.push(path);
    },
  };
  async function call(name, body, method = 'POST', query = {}) {
    const filename = resolve(__dirname, `../netlify/functions/${name}.js`);
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const mocks = {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => session ? { uid: actor.id } : null },
      '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => origin },
      '../../lib/storage': storage,
      '../../lib/email': { sendEmail: async message => { emails.push(message); return { sent: true }; } },
      '../../lib/document-drive': { syncStoredDocumentToDrive: async (...args) => { drive.push(args); return { skipped: true }; } },
    };
    vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports,
      console: { error() {}, warn() {} }, require: name => mocks[name] || localRequire(name) }, { filename });
    const response = await module.exports.handler({ httpMethod: method, body: JSON.stringify(body), headers: {}, queryStringParameters: query });
    return { status: response.statusCode, data: JSON.parse(response.body) };
  }
  const newPath = `${student.id}/${document.id}/nuevo.pdf`;
  return { db, removed, verified, emails, drive, newPath, call,
    remove: fields => call('documents-remove-file', { id: document.id, uploaded_at: document.uploaded_at, ...fields }),
    upload: fields => call('documents-upload', { id: document.id, file_path: newPath,
      file_filename: 'nuevo.pdf', file_mime: 'application/pdf', file_size: 12, ...fields }),
  };
}

for (const status of ['pending_review', 'validated']) {
  test(`el alumno puede borrar su archivo ${status}, conservando el requisito, carrera, fechas y plantilla`, async () => {
    const { db, remove, removed } = setup({ row: { ...document, status, rejection_reason: 'Comentario anterior' } });
    assert.equal((await remove()).status, 200);
    assert.equal(db.tables.documents.length, 1);
    const stored = db.tables.documents[0];
    for (const key of ['id', 'user_id', 'career_template_id', 'name', 'required', 'source', 'deadline', 'no_deadline', 'instructions', 'template_path', 'template_filename', 'template_mime']) {
      assert.equal(stored[key], document[key], key);
    }
    for (const key of ['file_path', 'file_filename', 'file_mime', 'uploaded_at', 'uploaded_by', 'validated_at', 'validated_by', 'rejection_reason']) assert.equal(stored[key], null, key);
    assert.equal(stored.status, 'required');
    assert.deepEqual(removed, [document.file_path]);
    const repeated = await remove();
    assert.equal(repeated.status, 200);
    assert.equal(repeated.data.already_removed, true);
    assert.deepEqual(removed, [document.file_path]);
  });
}

test('después de borrar permite subir otro archivo al mismo requisito y volver a entregarlo para revisión', async () => {
  const { db, remove, upload, newPath, removed, call } = setup();
  assert.equal((await remove()).status, 200);
  const empty = await call('documents-list', null, 'GET');
  assert.equal(empty.data.documents[0].has_file, false);
  assert.equal(empty.data.documents[0].has_template, true);
  assert.equal((await upload()).status, 200);
  const row = db.tables.documents[0];
  assert.equal(row.id, document.id);
  assert.equal(row.file_path, newPath);
  assert.equal(row.file_filename, 'nuevo.pdf');
  assert.equal(row.status, 'pending_review');
  assert.equal(row.validated_at, null);
  assert.equal(row.validated_by, null);
  assert.deepEqual(removed, [document.file_path]);
  const listed = await call('documents-list', null, 'GET');
  assert.equal(listed.data.documents[0].has_file, true);
  assert.equal(listed.data.documents[0].file_filename, 'nuevo.pdf');
  const download = await call('documents-get', null, 'GET', { id: document.id });
  assert.ok(download.data.document.file_url.endsWith('/nuevo.pdf'));
  assert.ok(download.data.document.template_url.endsWith('/cv.pdf'));
});

test('sustituir directamente un archivo validado reinicia la revisión y limpia el anterior solo después de guardar', async () => {
  const { db, upload, removed, emails, drive, newPath } = setup();
  assert.equal((await upload()).status, 200);
  const row = db.tables.documents[0];
  assert.equal(row.status, 'pending_review');
  assert.equal(row.file_path, newPath);
  assert.equal(row.validated_at, null);
  assert.equal(row.validated_by, null);
  assert.equal(row.template_path, document.template_path);
  assert.equal(row.deadline, document.deadline);
  assert.equal(row.uploaded_by, 'client');
  assert.deepEqual(removed, [document.file_path]);
  assert.equal(emails.length, 1);
  assert.equal(drive.length, 1);
  assert.equal((await upload()).data.already_confirmed, true);
  assert.deepEqual(removed, [document.file_path]);
  assert.equal(emails.length, 1);
});

test('no permite borrar ni sustituir documentos ajenos; los asesores necesitan gestionar al alumno', async () => {
  for (const action of ['remove', 'upload']) {
    const outsider = setup({ actor: stranger });
    assert.equal((await outsider[action]()).status, 403);
    assert.deepEqual(outsider.db.tables.documents, [document]);
    assert.deepEqual(outsider.removed, []);
    const unassigned = setup({ actor: advisor });
    unassigned.db.tables.users.find(row => row.id === student.id).assigned_to = 'another@example.test';
    assert.equal((await unassigned[action]()).status, 403);
    assert.deepEqual(unassigned.removed, []);
    assert.equal((await setup({ actor: advisor })[action]()).status, 200);
  }
});

test('borrar requiere sesión, origen válido, documento existente y metadatos de la entrega vista por el alumno', async () => {
  assert.equal((await setup({ session: false }).remove()).status, 401);
  assert.equal((await setup({ origin: false }).remove()).status, 403);
  assert.equal((await setup({ actor: { id: uid(99) } }).remove()).status, 401);
  assert.equal((await setup({ row: null }).remove()).status, 404);
  for (const fields of [{ id: 'invalid' }, { uploaded_at: undefined }, { uploaded_at: 'invalid' }, { uploaded_at: [] }]) {
    const { remove, db, removed } = setup();
    assert.equal((await remove(fields)).status, 400);
    assert.deepEqual(db.tables.documents, [document]);
    assert.deepEqual(removed, []);
  }
  assert.equal((await setup().call('documents-remove-file', {}, 'GET')).status, 405);
});

test('una pantalla desactualizada no borra una entrega más reciente', async () => {
  const { remove, db, removed } = setup();
  assert.equal((await remove({ uploaded_at: '2026-11-01T10:00:00+00:00' })).status, 409);
  assert.deepEqual(db.tables.documents, [document]);
  assert.deepEqual(removed, []);
});

test('si cambia el archivo durante el borrado, conserva la entrega nueva', async () => {
  const newPath = `${student.id}/${document.id}/otra-entrega.pdf`;
  const { remove, db, removed } = setup({ beforeUpdate: row => { row.file_path = newPath; } });
  assert.equal((await remove()).status, 409);
  assert.equal(db.tables.documents[0].file_path, newPath);
  assert.equal(db.tables.documents[0].status, 'validated');
  assert.deepEqual(removed, []);
});

test('si falla el guardado del borrado, conserva el archivo entregado', async () => {
  const { remove, db, removed } = setup({ failWrite: true });
  assert.equal((await remove()).status, 500);
  assert.deepEqual(db.tables.documents, [document]);
  assert.deepEqual(removed, []);
});

test('una sustitución fallida conserva el archivo anterior y descarta solo la subida nueva', async () => {
  for (const options of [{ failWrite: true }, { rejectUpload: true }]) {
    const { upload, db, removed, newPath } = setup(options);
    assert.ok((await upload()).status >= 400);
    assert.deepEqual(db.tables.documents, [document]);
    assert.deepEqual(removed, [newPath]);
  }
  const { upload, db, removed, newPath } = setup({ beforeUpdate: row => { row.file_path = `${student.id}/${document.id}/entrega-concurrente.pdf`; } });
  assert.equal((await upload()).status, 409);
  assert.ok(db.tables.documents[0].file_path.endsWith('/entrega-concurrente.pdf'));
  assert.deepEqual(removed, [newPath]);
});

const extraFile = number => ({ file_path: `${student.id}/${document.id}/adjunto-${number}.pdf`, file_filename: `adjunto-${number}.pdf`, file_mime: 'application/pdf', file_size: 12 });

test('entrega varios archivos en un solo requisito y permite al asesor abrirlos todos sin revelar rutas en el listado', async () => {
  const { call, db, removed, verified, drive, emails } = setup();
  const files = [extraFile(1), extraFile(2)];
  assert.equal((await call('documents-upload', { id: document.id, files, student_comment: 'Dos páginas' })).status, 200);
  assert.equal(db.tables.documents.length, 1);
  assert.equal(db.tables.documents[0].file_path, files[0].file_path);
  assert.equal(db.tables.documents[0].additional_files[0].file_path, files[1].file_path);
  assert.deepEqual(verified, files.map(file => file.file_path));
  assert.deepEqual(removed, [document.file_path]);
  assert.equal(drive.length, 2);
  assert.equal(emails.length, 1);
  const listed = (await call('documents-list', null, 'GET')).data.documents[0];
  assert.deepEqual(listed.files.map(file => file.filename), files.map(file => file.file_filename));
  assert.equal(listed.additional_files, undefined);
  assert.equal(listed.file_path, undefined);
  const full = (await call('documents-get', null, 'GET', { id: document.id })).data.document;
  assert.equal(full.files.length, 2);
  assert.ok(full.files[1].url.endsWith('adjunto-2.pdf'));
  assert.equal(full.file_url, full.files[0].url);
  assert.equal(full.additional_files, undefined);
});

test('añadir conserva la entrega anterior y la plantilla, reinicia la revisión y reintentar no duplica archivos', async () => {
  const { call, db, removed, emails } = setup({ row: { ...document, student_comment: 'Comentario original' } });
  const body = { id: document.id, files: [extraFile(1), extraFile(2)], append: true };
  assert.equal((await call('documents-upload', body)).status, 200);
  const saved = db.tables.documents[0];
  assert.equal(saved.file_path, document.file_path);
  assert.equal(saved.additional_files.length, 2);
  assert.equal(saved.template_path, document.template_path);
  assert.equal(saved.student_comment, 'Comentario original');
  assert.equal(saved.status, 'pending_review');
  assert.equal(saved.validated_at, null);
  assert.deepEqual(removed, []);
  assert.equal((await call('documents-upload', body)).data.already_confirmed, true);
  assert.equal(saved.additional_files.length, 2);
  assert.equal(emails.length, 1);
});

test('sustituir y borrar limpian todos los archivos de la entrega anterior conservando el requisito', async () => {
  const row = { ...document, additional_files: [extraFile(1), extraFile(2)] };
  const replacement = setup({ row });
  assert.equal((await replacement.upload()).status, 200);
  assert.deepEqual(replacement.removed, [document.file_path, extraFile(1).file_path, extraFile(2).file_path]);
  assert.deepEqual(replacement.db.tables.documents[0].additional_files, []);
  const removal = setup({ row });
  assert.equal((await removal.remove()).status, 200);
  assert.equal(removal.db.tables.documents.length, 1);
  assert.equal(removal.db.tables.documents[0].template_path, document.template_path);
  assert.deepEqual(removal.db.tables.documents[0].additional_files, []);
  assert.deepEqual(removal.removed, replacement.removed);
});

test('si falla la verificación o el guardado del lote, descarta los archivos nuevos y conserva toda la entrega anterior', async () => {
  for (const options of [{ failWrite: true }, { rejectUpload: true }]) {
    const row = { ...document, additional_files: [extraFile(1)] };
    const { call, db, removed } = setup({ ...options, row });
    const files = [extraFile(2), extraFile(3)];
    assert.ok((await call('documents-upload', { id: document.id, files, append: true })).status >= 400);
    assert.deepEqual(db.tables.documents, [row]);
    assert.deepEqual(removed, files.map(file => file.file_path));
  }
});

test('dos adiciones simultáneas no sobrescriben los archivos guardados por la primera', async () => {
  const timestamp = '2026-12-31T12:00:00Z';
  const { call, db, removed } = setup({ beforeUpdate: row => { row.uploaded_at = timestamp; row.additional_files = [extraFile(2)]; } });
  assert.equal((await call('documents-upload', { id: document.id, files: [extraFile(1)], append: true })).status, 409);
  assert.equal(db.tables.documents[0].uploaded_at, timestamp);
  assert.equal(db.tables.documents[0].additional_files[0].file_path, extraFile(2).file_path);
  assert.deepEqual(removed, [extraFile(1).file_path]);
});

test('limita el total de archivos y rechaza duplicados o rutas de otro requisito', async () => {
  const { call, db, removed } = setup({ row: { ...document, additional_files: Array.from({ length: 9 }, (_, i) => extraFile(i + 1)) } });
  assert.equal((await call('documents-upload', { id: document.id, files: [extraFile(10)], append: true })).status, 400);
  assert.equal(db.tables.documents[0].additional_files.length, 9);
  assert.deepEqual(removed, [extraFile(10).file_path]);
  assert.equal((await call('documents-upload', { id: document.id, files: [extraFile(1), extraFile(1)] })).status, 400);
  const outsiderFile = { ...extraFile(2), file_path: `${stranger.id}/${document.id}/otro.pdf` };
  assert.equal((await call('documents-upload', { id: document.id, files: [outsiderFile] })).status, 400);
  assert.ok(!removed.includes(outsiderFile.file_path));
});

test('eliminar un requisito desde administración limpia también sus adjuntos', async () => {
  const { call, db, removed } = setup({ actor: advisor, row: { ...document, additional_files: [extraFile(1)] } });
  assert.equal((await call('admin-documents-delete', { id: document.id })).status, 200);
  assert.equal(db.tables.documents.length, 0);
  assert.deepEqual(removed, [document.file_path, extraFile(1).file_path, document.template_path]);
});
