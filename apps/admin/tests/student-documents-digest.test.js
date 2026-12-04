const test = require('node:test');
const assert = require('node:assert/strict');
const { buildStudentMessages, collectStudentMessages, renderDigest, renderDigestParts, isMadridFridayEight, sendStudentDocumentsDigest, RECIPIENTS, FROM } = require('../lib/student-documents-digest');

const user = { id: 'student', nombre: 'Ana', apellidos: 'Pérez', role: 'client', email: 'ana@example.com', assigned_to: 'maria@project-robin.com' };
const careerA = { id: 'a', name: 'Engineering', university: 'Delft', required_docs: [{ name: 'Pasaporte', required: true }, { name: 'CV', required: true }, { name: 'Entrevista', type: 'event' }] };
const careerB = { id: 'b', name: 'Business', university: 'Tilburg', required_docs: [{ name: 'Pasaporte', required: true }, { name: 'CV', required: true }] };
const document = (id, name, extra = {}) => ({ id, name, user_id: 'student', career_template_id: 'a', source: 'career_template', required: true, status: 'required', file_path: null, ...extra });
function input(documents, extra = {}) {
  return { users: [user], documents, assignments: [{ user_id: 'student', career_template_id: 'a' }, { user_id: 'student', career_template_id: 'b' }], templates: [careerA, careerB], ...extra };
}

test('08:00 Madrid Friday is preserved through winter and summer DST', () => {
  for (const timestamp of ['2026-01-09T07:00:00Z', '2026-07-03T06:00:00Z', '2026-03-27T07:00:00Z', '2026-04-03T06:00:00Z', '2026-10-23T06:00:00Z', '2026-10-30T07:00:00Z']) assert(isMadridFridayEight(new Date(timestamp)), timestamp);
  for (const timestamp of ['2026-01-09T06:00:00Z', '2026-07-03T07:00:00Z', '2026-12-03T07:00:00Z']) assert.equal(isMadridFridayEight(new Date(timestamp)), false, timestamp);
});

test('one student message groups shared requests by career and counts physical documents once', async () => {
  const [student] = await buildStudentMessages(input([
    document('passport', 'Pasaporte'),
    document('cv', 'CV', { status: 'validated', file_path: 'file/cv' }),
    document('cv-old', 'Currículum vitae', { status: 'required', career_template_id: 'b' }),
    document('review', 'English exam', { status: 'pending_review', file_path: 'file/english' }),
    document('uploaded', 'Transcript', { file_path: 'file/transcript' }),
    document('optional', 'Optional certificate', { required: false }),
    document('event', 'Entrevista'),
  ]));
  assert.equal(student.groups.length, 2);
  assert.equal(student.pendingCount, 1);
  assert(student.message.startsWith('¡Hola, Ana! 😊 Antes de que empiece el finde, te dejo por aquí los documentos que tenemos pendientes'));
  assert(student.message.includes('*Engineering · Delft*'));
  assert(student.message.includes('*Business · Tilburg*'));
  assert.equal(student.groups.flatMap(g => g.documents).length, 2);
  assert(!student.message.includes('Currículum'));
  assert(!student.message.includes('English exam'));
  assert(!student.message.includes('Transcript'));
  assert(!student.message.includes('Optional certificate'));
  assert(!student.message.includes('Entrevista'));
});

test('rejected uploads and custom unlinked requests are actionable, not shared with unrelated careers', async () => {
  const [student] = await buildStudentMessages(input([
    document('reject', 'Letter', { status: 'rejected', file_path: 'file/rejected', source: 'admin_custom', deadline: '2026-12-05' }),
    document('general', 'Extra certificate', { career_template_id: null, source: 'admin_custom' }),
  ]));
  assert.equal(student.pendingCount, 2);
  assert.equal(student.groups.length, 2);
  assert.equal(student.groups[0].documents[0].resubmit, true);
  assert(student.message.includes('05/12/2026'));
  assert(student.message.includes('corregir y volver a subir'));
  assert(student.message.includes('*Documentación general*'));
  assert(!student.message.includes('*Business · Tilburg*'));
});

test('completed students, admins, fixtures and CRM test leads never receive prepared messages', async () => {
  const docs = [document('missing', 'Pasaporte')];
  for (const candidate of [{ ...user, role: 'admin' }, { ...user, contract_data: { simulated: true } }, { ...user, lead_id: 'test-lead' }]) {
    const result = await buildStudentMessages(input(docs, { users: [candidate], excludedLeadIds: ['test-lead'] }));
    assert.deepEqual(result, []);
  }
  assert.deepEqual(await buildStudentMessages(input([document('done', 'Pasaporte', { status: 'pending_review' })])), []);
  await assert.rejects(buildStudentMessages(input(docs, { templates: [] })), /Assigned career template/);
});

test('no-deadline requests do not introduce a made-up university deadline', async () => {
  const [student] = await buildStudentMessages(input([document('free-date', 'Pasaporte', { no_deadline: true, deadline: '2026-12-01', source: 'admin_custom' })]));
  assert(!student.message.includes('01/12/2026'));
  assert(student.message.includes('domingo por la noche'));
});

test('email escapes student data, contains no JavaScript and attaches a separate working copy view', () => {
  const digest = renderDigest([{ name: '<img src=x onerror=alert(1)>', portal: 'portal', pendingCount: 1, message: '¡Hola!\n<script>alert(1)</script>' }], { demo: true, now: new Date('2026-12-03T10:00:00Z') });
  assert(digest.subject.startsWith('[PRUEBA]'));
  assert(!digest.html.includes('<script>'));
  assert(digest.html.includes('&lt;img'));
  assert(digest.html.includes('HTML adjunto'));
  assert(digest.copyHtml.includes('data-copy="mensaje-0"'));
  assert(digest.copyHtml.indexOf('data-copy="mensaje-0"') < digest.copyHtml.indexOf('id="mensaje-0"'));
  assert(digest.copyHtml.includes('navigator.clipboard.writeText(message)'));
  assert(digest.copyHtml.includes('https://api.whatsapp.com/send/?text='));
  assert.equal(renderDigest([]).studentCount, 0);
  assert(renderDigest([]).html.includes('¡Todo al día!'));
});

test('iPhone email exposes a real WhatsApp link and preserves the complete message without JavaScript', async () => {
  const { students, digest } = await (async () => {
    const students = await buildStudentMessages(input([document('passport', 'Pasaporte')]));
    students[0].message += '\n50% + & # ? <tag> 😊';
    return { students, digest: renderDigest(students) };
  })();
  const href = digest.html.match(/href="(https:\/\/api\.whatsapp\.com\/send\/[^\"]+)"/)[1].replace(/&amp;/g, '&');
  assert.equal(new URL(href).searchParams.get('text'), students[0].message);
  assert(digest.html.includes('>Abrir en WhatsApp</a>'));
  assert(!digest.html.includes('<button'));
  assert(!digest.html.includes('<script>'));
  assert(digest.html.includes('padding:14px'));
  assert(digest.copyHtml.includes('mantén pulsado el mensaje'));
});

test('email previews the exact documents by career before WhatsApp without repeating the message introduction', async () => {
  const students = await buildStudentMessages(input([
    document('passport', 'Pasaporte'),
    document('letter', 'Carta <de> motivación', { source: 'admin_custom', rejection_reason: 'Corregir', deadline: '2026-12-05' }),
    document('cv', 'CV', { status: 'pending_review', file_path: 'file/cv' }),
  ]));
  const digest = renderDigest(students);
  assert(digest.html.includes('<h3>Engineering · Delft</h3>'));
  assert(digest.html.includes('<h3>Business · Tilburg</h3>'));
  assert(digest.html.includes('<li>Pasaporte</li>'));
  assert(digest.html.includes('Carta &lt;de&gt; motivación (volver a subir) [05/12/2026]'));
  assert(!digest.html.includes('<li>CV'));
  assert(!digest.html.includes('¡Hola, Ana!'));
  assert(digest.copyHtml.includes('¡Hola, Ana!'));
  assert(digest.html.indexOf('data-document-preview') < digest.html.indexOf('>Abrir en WhatsApp</a>'));
  const href = digest.html.match(/href="(https:\/\/api\.whatsapp\.com\/send\/[^\"]+)"/)[1].replace(/&amp;/g, '&');
  assert.equal(new URL(href).searchParams.get('text'), students[0].message);
});

test('each advisor receives only their assigned students in the email, text and attachment', async () => {
  const student = (await buildStudentMessages(input([document('passport', 'Pasaporte')])))[0];
  const manualStudent = { ...student, name: 'Alumno Manuel', message: 'Mensaje exclusivo Manuel', assignedTo: 'manuel@project-robin.com' };
  const mariaStudent = { ...student, name: 'Alumna María', message: 'Mensaje exclusivo María' };
  const calls = [];
  const result = await sendStudentDocumentsDigest({ now: new Date('2026-12-04T07:00:00Z'),
    collect: async () => [mariaStudent, manualStudent,
      { ...student, name: 'Sin asesor', message: 'No asignado', assignedTo: '' },
      { ...student, name: 'Otro asesor', message: 'Mensaje de otro asesor', assignedTo: 'otro@project-robin.com' }],
    mailer: async args => { calls.push(args); return { sent: true, id: `mail-${calls.length}` }; } });
  assert.equal(calls.length, 2);
  assert.equal(result.studentCount, 2);
  assert.equal(result.documentCount, 2);
  for (const [index, sent] of calls.entries()) {
    assert.deepEqual(sent.to, [RECIPIENTS[index]]);
    assert.equal(sent.cc, undefined);
    assert.equal(sent.bcc, undefined);
    assert.equal(sent.from, FROM);
    assert.equal(sent.idempotencyKey, `student-documents-weekly/2026-12-04/${RECIPIENTS[index]}`);
    assert.equal(sent.attachments.length, 1);
    const own = index === 0 ? mariaStudent : manualStudent;
    const other = index === 0 ? manualStudent : mariaStudent;
    const attachment = Buffer.from(sent.attachments[0].content, 'base64').toString('utf8');
    assert(attachment.includes('Copiar mensaje'));
    for (const content of [sent.html, sent.text, attachment]) {
      assert(content.includes(own.name));
      assert(!content.includes(other.name));
      assert(!content.includes(other.message));
      assert(!content.includes('Sin asesor'));
      assert(!content.includes('Otro asesor'));
    }
    const href = sent.html.match(/href="(https:\/\/api\.whatsapp\.com\/send\/[^\"]+)"/)[1].replace(/&amp;/g, '&');
    assert.equal(new URL(href).searchParams.get('text'), own.message);
  }
  assert.deepEqual(result.messageIds, ['mail-1', 'mail-2']);
  await assert.rejects(sendStudentDocumentsDigest({ collect: async () => [], mailer: async () => ({ sent: false, reason: 'no_provider' }) }), /no_provider/);
});

test('both portals read the current advisor assignment and normalize its email', async () => {
  function database(assignedTo) {
    const rows = { users: [{ ...user, assigned_to: assignedTo }], documents: [document('passport', 'Pasaporte')], client_careers: [], career_templates: [] };
    return { from(table) { return { select(columns) {
      if (table === 'users') assert(columns.split(',').includes('assigned_to'));
      return { order() { return this; }, range() { return this; }, abortSignal() { return Promise.resolve({ data: rows[table] || [], error: null }); } };
    } }; } };
  }
  const students = await collectStudentMessages({ portalDb: database(' MARIA@project-robin.com '), juniorDb: database('MANUEL@project-robin.com'), crmDb: database(null) });
  assert.deepEqual(students.map(student => [student.portal, student.assignedTo]).sort(), [
    ['portal', 'maria@project-robin.com'], ['robinjr', 'manuel@project-robin.com'],
  ]);
});

test('an advisor without pending students gets an empty report instead of another advisor’s students', async () => {
  const student = (await buildStudentMessages(input([document('passport', 'Pasaporte')])))[0];
  const calls = [];
  await sendStudentDocumentsDigest({ collect: async () => [student], mailer: async args => { calls.push(args); return { sent: true, id: 'mail' }; } });
  const manuel = calls.find(call => call.to[0] === 'manuel@project-robin.com');
  assert(manuel.subject.includes('0 alumnos'));
  assert(manuel.html.includes('¡Todo al día!'));
  assert(!manuel.html.includes(student.name));
  assert(!manuel.text.includes(student.message));
});

test('long document previews split at student boundaries without losing names, documents or message text', () => {
  const students = Array.from({ length: 6 }, (_, index) => ({ name: `Alumno ${index}`, portal: 'portal', pendingCount: 1,
    groups: [{ label: 'Engineering · Delft', documents: [{ name: `Documento ${index}` }] }],
    message: `¡Hola, alumno ${index}! 😊\n${'Documento pendiente '.repeat(300)}` }));
  const parts = renderDigestParts(students, { now: new Date('2026-12-04T07:00:00Z'), maxEmailBytes: 18000 });
  assert(parts.length > 1);
  assert(parts.every(part => Buffer.byteLength(part.html) <= 18000));
  assert.equal(parts.reduce((n, p) => n + p.studentCount, 0), students.length);
  assert.equal(parts.reduce((n, p) => n + p.documentCount, 0), students.length);
  for (const student of students) {
    assert.equal(parts.filter(p => p.html.includes(`<h2>${student.name}</h2>`)).length, 1);
    const ownPart = parts.find(p => p.html.includes(`<h2>${student.name}</h2>`));
    assert(ownPart.html.includes(student.groups[0].documents[0].name));
    const links = [...ownPart.html.matchAll(/href="(https:\/\/api\.whatsapp\.com\/send\/[^\"]+)"/g)].map(m => new URL(m[1].replace(/&amp;/g, '&')).searchParams.get('text'));
    assert(links.includes(student.message));
  }
  assert(parts.every((part, index) => part.subject.includes(`parte ${index + 1}/${parts.length}`)));
  assert.throws(() => renderDigestParts(students, { maxEmailBytes: 1000 }), /no documents were truncated/);
});

test('multipart delivery numbers the emails and gives every part its own deduplication key', async () => {
  const students = Array.from({ length: 16 }, (_, index) => ({ name: `Alumno ${index}`, portal: index % 2 ? 'robinjr' : 'portal', assignedTo: RECIPIENTS[index % 2], pendingCount: 1,
    groups: [{ label: 'Engineering', documents: [{ name: 'Pasaporte' }] }], message: 'Pendiente '.repeat(1800) }));
  const calls = [];
  const result = await sendStudentDocumentsDigest({ now: new Date('2026-12-04T07:00:00Z'), collect: async () => students,
    mailer: async args => { calls.push(args); return { sent: true, id: `mail-${calls.length}` }; } });
  assert(calls.length > 1);
  assert.equal(result.studentCount, students.length);
  assert.equal(result.parts, calls.length);
  assert.equal(result.messageIds.length, calls.length);
  assert.equal(new Set(calls.map(c => c.idempotencyKey)).size, calls.length);
  for (const recipient of RECIPIENTS) {
    const parts = calls.filter(call => call.to[0] === recipient);
    assert(parts.length > 1);
    assert(parts.every((call, index) => call.idempotencyKey.endsWith(`${recipient}-parte-${index + 1}`)));
    for (const student of students) {
      const appearances = parts.filter(call => call.html.includes(`<h2>${student.name}</h2>`)).length;
      assert.equal(appearances, student.assignedTo === recipient ? 1 : 0);
    }
  }
  assert(calls.every(c => Buffer.byteLength(c.html) <= 90000));
  assert(calls.every(c => c.to.length === 1 && RECIPIENTS.includes(c.to[0]) && c.from === FROM));
});

test('scheduled handler cannot be invoked through an ordinary HTTP request and is disabled by default', async () => {
  const { handler } = require('../netlify/functions/student-documents-weekly-digest');
  assert.equal((await handler({ httpMethod: 'POST', body: JSON.stringify({ next_run: 'later' }) })).statusCode, 404);
  const previous = process.env.STUDENT_DOCUMENTS_DIGEST_ENABLED;
  delete process.env.STUDENT_DOCUMENTS_DIGEST_ENABLED;
  try { assert.equal(JSON.parse((await handler({ netlifyScheduled: true })).body).skipped, 'disabled'); }
  finally { if (previous !== undefined) process.env.STUDENT_DOCUMENTS_DIGEST_ENABLED = previous; }
});
