const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { transformSync } = require('../portal-source/node_modules/esbuild');

function client({ failAt = 0 } = {}) {
  const uploaded = [], cancelled = [], confirmed = [];
  const module = { exports: {} };
  const source = transformSync(readFileSync(resolve(__dirname, '../portal-source/src/api/documents.js'), 'utf8'), { format: 'cjs' }).code;
  const mocks = {
    './core.js': { api: { post: async (url, body) => { confirmed.push({ url, body }); return { ok: true }; } } },
    '../preview-api.js': { getLocalPreviewResponse: async () => null },
    './uploads.js': {
      uploadFileDirect: async file => {
        if (uploaded.length + 1 === failAt) throw new Error('test_upload_failed');
        const upload = { path: `user/doc/${file.name}`, filename: file.name, size: file.size, mime: 'application/pdf' };
        uploaded.push(upload); return upload;
      },
      cancelDirectUpload: async upload => cancelled.push(upload.path),
    },
  };
  vm.runInNewContext(source, { module, exports: module.exports, require: name => mocks[name] }, { filename: 'documents.js' });
  return { upload: module.exports.documentsUpload, uploaded, cancelled, confirmed };
}
const file = name => ({ name, size: 12 });

test('confirma todos los archivos del lote juntos y conserva el modo añadir y el comentario', async () => {
  const { upload, uploaded, confirmed } = client();
  await upload('document-id', [file('anverso.pdf'), file('reverso.pdf')], 'Ambas caras', { append: true });
  assert.equal(uploaded.length, 2);
  assert.equal(confirmed.length, 1);
  assert.equal(confirmed[0].body.append, true);
  assert.equal(confirmed[0].body.student_comment, 'Ambas caras');
  assert.deepEqual(Array.from(confirmed[0].body.files, item => item.file_filename), ['anverso.pdf', 'reverso.pdf']);
});

test('si falla la segunda subida, descarta el archivo temporal anterior sin cambiar la entrega', async () => {
  const { upload, cancelled, confirmed } = client({ failAt: 2 });
  await assert.rejects(upload('document-id', [file('anverso.pdf'), file('reverso.pdf')]), /test_upload_failed/);
  assert.deepEqual(cancelled, ['user/doc/anverso.pdf']);
  assert.deepEqual(confirmed, []);
});

test('valida todo el lote antes de subir y conserva la llamada con un solo archivo', async () => {
  const { upload, uploaded, confirmed } = client();
  await assert.rejects(upload('doc', [file('valido.pdf'), { name: 'vacio.pdf', size: 0 }]), /vacío/);
  await assert.rejects(upload('doc', [file('valido.pdf'), { name: 'grande.pdf', size: 21 * 1024 * 1024 }]), /20 MB/);
  await assert.rejects(upload('doc', []), /10 archivos/);
  assert.equal(uploaded.length, 0);
  await upload('doc', file('unico.pdf'));
  assert.equal(confirmed[0].body.files.length, 1);
  assert.equal(confirmed[0].body.append, false);
});

test('la migración local conserva documentos antiguos y limita los adjuntos del mismo requisito', async () => {
  const { PGlite } = createRequire(resolve(__dirname, '../../admin/package.json'))('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec("create table documents (id int primary key, file_path text); insert into documents values (1,'original.pdf');");
    const sql = readFileSync(resolve(__dirname, '../supabase/migrations/20261231091703_document_multiple_files.sql'), 'utf8');
    await db.exec(sql); await db.exec(sql);
    const row = (await db.query('select * from documents')).rows[0];
    assert.equal(row.file_path, 'original.pdf');
    assert.deepEqual(row.additional_files, []);
    await db.query('update documents set additional_files=$1::jsonb', [JSON.stringify([{ file_path: 'segundo.pdf' }])]);
    await assert.rejects(db.exec("update documents set additional_files='{}'::jsonb"));
    await assert.rejects(db.query('update documents set additional_files=$1::jsonb', [JSON.stringify(Array.from({ length: 10 }, () => ({ file_path: 'extra.pdf' })))]));
    assert.equal((await db.query('select additional_files from documents')).rows[0].additional_files.length, 1);
  } finally { await db.close(); }
});
