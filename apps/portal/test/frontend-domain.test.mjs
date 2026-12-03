// Automated checks for frontend domain test; external services should remain outside this test boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dniExtract } from '../portal-source/src/api.js';
import { buildDefaultDocs, countRequiredDocumentsToUpload, groupStudentDocumentsByCareer, statusLabel } from '../portal-source/src/application/documents/document-utils.js';
import { isAdminUser } from '../portal-source/src/session.js';

test('los documentos por defecto conservan grado y máster separados', () => {
  const degree = buildDefaultDocs('grado');
  const master = buildDefaultDocs('maestria');
  assert.equal(degree.length, 14);
  assert.ok(degree.some(document => document.name === 'DNI (parte frontal)'));
  assert.ok(degree.some(document => document.name === 'Foto tipo retrato'));
  assert.equal(master.length, 5);
  assert.equal(master.find((document) => document.name.startsWith('Examen')).required, false);
  assert.deepEqual(statusLabel('validated'), { tone: 'green', label: 'Validado' });
});

test('agrupa documentos por todas las carreras que los requieren sin duplicar la solicitud', () => {
  const careers = [
    { id: 'career-a', name: 'Psicología', university: 'Universidad A', required_docs: [{ name: 'CV' }, { name: 'Carta de motivación' }] },
    { id: 'career-b', name: 'Psicología', university: 'Universidad B', required_docs: [{ name: '  cv  ' }, { type: 'event', name: 'Entrevista' }] },
  ];
  const documents = [
    { id: 'cv', name: 'C.V.', career_template_id: 'career-a', status: 'validated' },
    { id: 'shared', name: 'CV', career_template_id: 'career-a', status: 'required' },
    { id: 'letter', name: 'Carta de motivación', career_template_id: 'career-a', status: 'pending_review' },
    { id: 'event-name', name: 'Entrevista', status: 'required' },
    { id: 'manual', name: 'Pasaporte', status: 'validated' },
  ];

  const result = groupStudentDocumentsByCareer(documents, careers);
  assert.deepEqual(result.groups.map((group) => group.documents.map((entry) => entry.document.id)), [
    ['shared', 'letter', 'cv'],
    ['shared', 'cv'],
  ]);
  assert.deepEqual(result.groups[0].documents[0].careerNames, [
    'Psicología · Universidad A',
    'Psicología · Universidad B',
  ]);
  assert.deepEqual(result.ungrouped.map((entry) => entry.document.id), ['event-name', 'manual']);
});

test('el resumen solo cuenta documentos obligatorios que todavía requieren un archivo', () => {
  const documents = [
    { required: true, status: 'required', has_file: false },
    { required: true, status: 'rejected', has_file: false },
    { required: false, status: 'required', has_file: false },
    { required: true, status: 'pending_review', has_file: true },
    { required: true, status: 'required', has_file: true },
  ];
  assert.equal(countRequiredDocumentsToUpload(documents), 2);
});

test('el frontend dirige admin y supervisor al mismo portal', () => {
  assert.equal(isAdminUser({ role: 'admin' }), true);
  assert.equal(isAdminUser({ role: ' Supervisor ' }), true);
  assert.equal(isAdminUser({ role: 'alumno' }), false);
});

test('el OCR sube las imágenes a Storage y envía a Netlify únicamente sus rutas', async () => {
  const previousFetch = globalThis.fetch;
  const previousWindow = globalThis.window;
  globalThis.window = { location: { hostname: 'robinportals.netlify.app' } };
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.startsWith('https://storage.example/')) return { ok: true, status: 200, json: async () => ({}) };
    const body = JSON.parse(options.body);
    if (body.action === 'upload_ticket') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          upload: {
            path: `user-1/${body.side}/signed.jpg`,
            signed_url: `https://storage.example/${body.side}`,
          },
        }),
      };
    }
    assert.equal(body.action, 'extract');
    assert.equal(body.anverso.path, 'user-1/anverso/signed.jpg');
    assert.equal(body.reverso.path, 'user-1/reverso/signed.jpg');
    return { ok: true, status: 200, json: async () => ({ ok: true, fields: { nombre: 'Robin' } }) };
  };

  try {
    const image = (name) => ({ name, type: 'image/jpeg', size: 1024 });
    const result = await dniExtract(image('anverso.jpg'), image('reverso.jpg'), 'dni');
    assert.equal(result.fields.nombre, 'Robin');
    assert.deepEqual(calls.map((call) => call.options.method), ['POST', 'PUT', 'POST', 'PUT', 'POST']);
    assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
    assert.equal(calls[1].options.headers['cache-control'], 'no-store');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
