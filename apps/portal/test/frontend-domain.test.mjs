// Automated checks for frontend domain test; external services should remain outside this test boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dniExtract } from '../portal-source/src/api.js';
import { buildDefaultDocs, countRequiredDocumentsToUpload, groupStudentDocumentsByCareer, statusLabel, universityKey } from '../portal-source/src/application/documents/document-utils.js';
import { isAdminUser } from '../portal-source/src/session.js';
import { careerRequirementsForUniversity, groupCareersByUniversity, mergeCareerRequirements, universityName, universityOptions, universityRequirements } from '../portal-source/src/application/careers/universities.js';

test('el selector reúne universidades del catálogo y la biblioteca, sin duplicar variantes', () => {
  const options = universityOptions([
    { university: 'TU/e' }, { university: 'Delft Univeristy' }, { university: 'Groningen University' },
    { university: 'Universidad nueva' }, { university: ' universidad NUEVA ' },
  ], 'Universidad añadida');
  assert.ok(options.includes('Eindhoven University of Technology'));
  assert.ok(options.includes('Delft University of Technology'));
  assert.ok(options.includes('Leiden University'));
  assert.ok(options.includes('Universidad añadida'));
  assert.equal(options.filter(name => /universidad nueva/i.test(name)).length, 1);
  assert.equal(options.includes('TU/e'), false);
  assert.equal(universityName('UM'), 'Maastricht University');
  assert.ok(universityOptions([{ university: 'Universidad nueva' }], 'UNIVERSIDAD NUEVA').includes('UNIVERSIDAD NUEVA'));
  assert.notEqual(universityKey('Vrije Universiteit Amsterdam'), universityKey('University of Amsterdam'));
  assert.equal(buildDefaultDocs('grado', 'Vrije Universiteit Amsterdam').some(doc => doc.name === 'Certificado PAU del colegio'), false);
});

test('agrupa carreras con variantes de universidad sin confundir UvA y Vrije ni perder carreras', () => {
  const careers = [
    { id: 'b', name: 'Business', university: 'Erasmus Rotterdam' },
    { id: 'a', name: 'Analytics', university: 'Erasmus University' },
    { id: 'uva', name: 'Economics', university: 'University of Amsterdam' },
    { id: 'vu', name: 'Economics', university: 'Vrije University' },
    { id: 'empty', name: 'Pendiente', university: '' },
  ];
  const original = structuredClone(careers);
  const groups = groupCareersByUniversity(careers);
  assert.deepEqual(groups.map(([name, rows]) => [name, rows.map(row => row.id)]), [
    ['Erasmus University Rotterdam', ['a', 'b']], ['University of Amsterdam', ['uva']],
    ['Vrije Universiteit Amsterdam', ['vu']], ['', ['empty']],
  ]);
  assert.deepEqual(careers, original);
});

test('carga documentos y eventos propios guardados con los comunes, respetando cambios particulares de carreras existentes', () => {
  const templates = [{ name: 'Universidad nueva', required_docs: [
    { id: 'uni-doc', name: 'Formulario propio', type: 'document', no_deadline: true },
    { id: 'uni-event', name: 'Entrevista', type: 'event', deadline: '2027-03-01' },
    { id: 'uni-cv', name: 'CV', type: 'document', no_deadline: true },
  ] }];
  const docs = careerRequirementsForUniversity('grado', 'Universidad nueva', [], templates);
  assert.equal(docs.filter(item => item.name === 'CV').length, 1);
  assert.ok(docs.some(item => item.name === 'DNI (parte frontal)'));
  assert.equal(docs.find(item => item.name === 'Entrevista').deadline, '2027-03-01');
  assert.equal(docs.find(item => item.name === 'Formulario propio').no_deadline, true);
  const existing = [{ id: 'career-doc', name: 'Formulario propio', type: 'document', deadline: '2027-05-01', no_deadline: false }, { id: 'specific', name: 'Requisito de esta carrera', no_deadline: true }];
  const merged = mergeCareerRequirements(existing, universityRequirements('Universidad nueva', [], templates));
  assert.equal(merged.find(item => item.name === 'Formulario propio').id, 'career-doc');
  assert.equal(merged.find(item => item.name === 'Formulario propio').deadline, '2027-05-01');
  assert.ok(merged.some(item => item.name === 'Requisito de esta carrera'));
  assert.equal(merged.filter(item => item.name === 'Formulario propio').length, 1);
});

test('una plantilla universitaria guardada sustituye los predeterminados propios y conserva los comunes', () => {
  const templates = [{ name: 'University of Amsterdam', required_docs: [{ name: 'Requisito actualizado', no_deadline: true }] }];
  const docs = careerRequirementsForUniversity('grado', 'UvA', [], templates);
  assert.ok(docs.some(item => item.name === 'DNI (parte frontal)'));
  assert.ok(docs.some(item => item.name === 'Requisito actualizado'));
  assert.equal(docs.some(item => item.name === 'Certificado PAU del colegio'), false);
});

test('una carrera nueva hereda también la fecha y plantilla de un documento común configurado para esa universidad', () => {
  const templates = [{ name: 'Universidad nueva', required_docs: [
    { id: 'uni-cv', type: 'document', name: 'CV', deadline: '2027-01-15', template_path: 'career-templates/cv.pdf' },
  ] }];
  const docs = careerRequirementsForUniversity('grado', 'Universidad nueva', [], templates);
  const cv = docs.find(item => item.name === 'CV');
  assert.equal(docs.filter(item => item.name === 'CV').length, 1);
  assert.equal(cv.deadline, '2027-01-15');
  assert.equal(cv.template_path, 'career-templates/cv.pdf');
  assert.equal(cv.no_deadline, false);
});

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
