const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');
const { documentTypeKey } = require('../../../packages/student-documents/document-catalogue.cjs');
const { listDocumentCatalogue, registerDocumentType } = require('../../../packages/student-documents/document-descriptions.cjs');
const adminRequire = createRequire(resolve(__dirname, '../../admin/package.json'));
const admin = { id: '00000000-0000-4000-8000-000000000001', email: 'manuel@project-robin.com', role: 'admin' };
const student = { id: '00000000-0000-4000-8000-000000000002', email: 'student@example.test', role: 'alumno', assigned_to: admin.email };
const existingType = { name_key: documentTypeKey('CV'), name: 'CV', description: '', legacy: true };

function setup(app, actor = admin) {
  const db = memoryDatabase({ users: [admin, student], document_catalogue: [existingType], documents: [] });
  async function call(functionName, body, query = {}) {
    const filename = resolve(__dirname, `../../${app}/netlify/functions/${functionName}.js`);
    const localRequire = createRequire(filename), module = { exports: {} };
    const mocks = {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => ({ uid: actor.id }) },
      '../../lib/session-user': { getSessionUser: async () => ({ data: actor }) },
      '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => true },
      '../../lib/storage': { removeObject: async () => {} },
    };
    vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console,
      require: name => mocks[name] || localRequire(name) }, { filename });
    const response = await module.exports.handler({ httpMethod: body ? 'POST' : 'GET', body: JSON.stringify(body), headers: {}, queryStringParameters: query });
    return { status: response.statusCode, data: JSON.parse(response.body) };
  }
  return { db, call, add: fields => call('admin-documents-add', { user_id: student.id, name: 'Informe nuevo', deadline: '2027-01-15', ...fields }) };
}

for (const app of ['portal', 'robinjr', 'admin']) {
  test(`${app}: un documento nuevo necesita descripción, y las altas existentes pueden seguir vacías`, async () => {
    const { db, add } = setup(app);
    for (const description of [undefined, '', ' \n\t ', {}, 'a'.repeat(4001)]) {
      const response = await add({ description });
      assert.equal(response.status, 400); assert.equal(response.data.error, 'document_description_required');
      assert.equal(db.tables.documents.length, 0); assert.equal(db.tables.document_catalogue.length, 1);
    }
    const legacy = await add({ name: 'Currículum' }); assert.equal(legacy.status, 200); assert.equal(legacy.data.document.description, '');
    const created = await add({ description: '  Documento expedido por el centro académico.  ' });
    assert.equal(created.status, 200); assert.equal(created.data.document.description, 'Documento expedido por el centro académico.');
    assert.equal(db.tables.document_catalogue.length, 2);
    const repeat = await add({ name: 'INFORME NUEVO', description: 'Intento de sobrescribir la descripción común' });
    assert.equal(repeat.status, 200); assert.equal(repeat.data.document.description, created.data.document.description);
    assert.equal(db.tables.document_catalogue.length, 2);
  });
  test(`${app}: solo el administrador ve el catálogo; las descripciones actuales llegan a todas las solicitudes`, async () => {
    const { db, call, add } = setup(app);
    await add({ name: 'CV' }); await add({ name: 'Currículum' });
    db.tables.documents[0].instructions = 'Firma cada página';
    db.tables.document_catalogue[0].description = 'Un resumen de tus estudios y experiencia.';
    const listed = await call('documents-list', null, { user_id: student.id });
    assert.equal(listed.status, 200); assert(listed.data.documents.every(doc => doc.description === 'Un resumen de tus estudios y experiencia.'));
    assert.equal(db.tables.documents[0].instructions, 'Firma cada página');
    assert(!JSON.stringify(listed.data).includes('template_path'));
    const catalogue = await call('documents-list', null, { catalogue: '1' }); assert.equal(catalogue.status, 200); assert.equal(catalogue.data.catalogue.length, 1);
    const denied = await setup(app, student).call('documents-list', null, { catalogue: '1' }); assert.equal(denied.status, 403);
    const studentDenied = await setup(app, student).add({ description: 'Un texto' }); assert.equal(studentDenied.status, 403);
  });
}

test('dos altas concurrentes del mismo nombre conservan una única descripción y no la sobrescriben', async () => {
  const db = memoryDatabase({ document_catalogue: [] });
  await Promise.all(['Primera descripción', 'Segunda descripción'].map(description => registerDocumentType(db, { name: 'Certificado nuevo' }, description)));
  assert.equal((await listDocumentCatalogue(db)).length, 1);
  const stored = db.tables.document_catalogue[0].description;
  assert.equal((await registerDocumentType(db, { name: 'CERTIFICADO NUEVO' }, '')).description, stored);
});

test('la migración admite descripciones antiguas vacías, exige las nuevas y protege el catálogo con RLS', async () => {
  const { PGlite } = adminRequire('@electric-sql/pglite'); const db = new PGlite();
  try {
    const sql = readFileSync(resolve(__dirname, '../supabase/migrations/202612130001_document_descriptions.sql'), 'utf8');
    assert.equal(sql, readFileSync(resolve(__dirname, '../../robinjr/supabase/migrations/202612130001_document_descriptions.sql'), 'utf8'));
    await db.exec('create role anon; create role authenticated; create role service_role;'); await db.exec(sql); await db.exec(sql);
    await db.exec("insert into document_catalogue(name_key,name,legacy) values('cv','CV',true)");
    await assert.rejects(db.exec("insert into document_catalogue(name_key,name) values('new','Nuevo')"));
    await db.exec("insert into document_catalogue(name_key,name,description) values('new','Nuevo','Un certificado nuevo')");
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`); await assert.rejects(db.query('select * from document_catalogue'), /permission denied/); await db.exec('reset role');
    }
    assert.equal((await db.query('select count(*)::int as n from document_catalogue')).rows[0].n, 2);
  } finally { await db.close(); }
});
