const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const studentId = 'student-1';
const future = new Date(Date.now() + 86400000).toISOString();
const requestedStart = new Date(Date.now() + 2 * 86400000).toISOString();
const pendingBooking = { id: 'booking-1', user_id: studentId, status: 'scheduled', start_at: future, duration_min: 30 };

function load(relativeFile, overrides, transform) {
  const filename = path.resolve(__dirname, '..', relativeFile);
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  let source = fs.readFileSync(filename, 'utf8');
  if (transform) source = require('../portal-source/node_modules/esbuild').transformSync(source,
    { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  vm.runInNewContext(source, { module, exports: module.exports, Date, Intl, console, process,
    require: (id) => id in overrides ? overrides[id] : localRequire(id) }, { filename });
  return module.exports;
}

function fixture({ bookings = [], documents = [], allowance = null, queryError = null, insertError = null, cleanupError = null, userPatch = {} } = {}) {
  const calls = { availability: 0, meetings: 0, meetingArgs: [], notifications: 0, inserted: [], deleted: [] };
  const sb = {
    from(table) {
      assert.ok(['users', 'bookings', 'documents', 'booking_call_allowances'].includes(table));
      return {
        filters: [], row: null,
        select() { return this; },
        order() { return this; },
        eq(key, value) { this.filters.push((row) => row[key] === value); return this; },
        neq(key, value) { this.filters.push((row) => row[key] !== value); return this; },
        gt(key, value) { this.filters.push((row) => row[key] > value); return this; },
        async limit(count) {
          return { data: bookings.filter((row) => this.filters.every((filter) => filter(row))).slice(0, count), error: queryError };
        },
        insert(row) { this.row = row; calls.inserted.push(row); return this; },
        async maybeSingle() {
          const row = allowance && { user_id: studentId, application_phase: 2, ...allowance };
          return { data: row && this.filters.every(filter => filter(row)) ? row : null, error: queryError };
        },
        then(resolve) { return Promise.resolve({ data: (table === 'documents' ? documents : bookings).filter(row => this.filters.every(filter => filter(row))), error: queryError }).then(resolve); },
        async single() {
          if (table === 'users') return { data: { id: studentId, role: 'client', email: 'student@example.com', assigned_to: 'manuel@project-robin.com', ...userPatch } };
          return { data: insertError ? null : { id: 'new-booking', ...this.row }, error: insertError };
        },
      };
    },
  };
  const { handler } = load('netlify/functions/bookings-create.js', {
    '../../lib/supabase': { getSupabase: () => sb },
    '../../lib/auth': { readSessionFromEvent: () => ({ uid: studentId }) },
    '../../lib/observability': { ...require('../lib/observability'),
      createOperationLogger: () => ({ start() {}, warn() {}, success() {}, failure() {} }) },
    '../../lib/google-calendar': {
      async listEvents() {
        calls.availability++;
        return [{ summary: 'LLAMADAS CLIENTES', start: requestedStart,
          end: new Date(Date.parse(requestedStart) + 3600000).toISOString() }];
      },
      async createMeetEvent(args) {
        calls.meetings++;
        calls.meetingArgs.push(args);
        return { eventId: 'new-event', meetUrl: 'https://meet.google.com/abc-defg-hij' };
      },
      async deleteCalendarEvent(...args) { calls.deleted.push(args); if (cleanupError) throw cleanupError; },
    },
    '../../lib/booking-create': { ...require('../lib/booking-create'),
      async sendBookingNotifications() { calls.notifications++; return []; } },
  });
  return { calls, send: (body = {}) => handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ start_at: requestedStart, reason: 'Quiero comparar mis opciones antes de decidir.', ...body }) }) };
}

test('Pack Llegada uses the authenticated student and assigned advisor in the existing booking flow', async () => {
  const { calls, send } = fixture({ userPatch: { tipo: 'llegada', contract_signed: true, pago_completed: true, contract_data: { variant: 'llegada' } } });
  const response = await send({ user_id: 'another-student', advisor_email: 'untrusted@example.test' });
  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).booking.user_id, studentId);
  assert.equal(calls.meetingArgs[0].advisorEmail, 'manuel@project-robin.com');
  assert.deepEqual(Array.from(calls.meetingArgs[0].attendees), ['student@example.com']);
  assert.equal(calls.notifications, 1);
});

test('una llamada futura bloquea otra reserva antes de consultar Calendar', async () => {
  for (const extra of [{}, { cancellation_requested_at: future }, { admin_email: 'otro-asesor@example.com' }]) {
    const { calls, send } = fixture({ bookings: [{ ...pendingBooking, ...extra }] });
    const response = await send();
    assert.equal(response.statusCode, 409);
    assert.equal(JSON.parse(response.body).error, 'booking_pending');
    assert.equal(calls.availability, 0);
    assert.equal(calls.meetings, 0);
    assert.equal(calls.notifications, 0);
    assert.equal(calls.inserted.length, 0);
  }
});

test('permite reservar sin llamadas, con llamadas pasadas o canceladas y con reservas de otro alumno', async () => {
  for (const bookings of [[], [{ ...pendingBooking, start_at: new Date(Date.now() - 86400000).toISOString() }],
    [{ ...pendingBooking, status: 'cancelled' }], [{ ...pendingBooking, user_id: 'student-2' }]]) {
    const { calls, send } = fixture({ bookings });
    const response = await send();
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).booking.user_id, studentId);
    assert.equal(calls.meetings, 1);
    assert.equal(calls.notifications, 1);
    assert.equal(calls.deleted.length, 0);
  }
});

test('si no puede comprobar las reservas no crea un evento', async () => {
  const { calls, send } = fixture({ queryError: new Error('database_unavailable') });
  assert.equal((await send()).statusCode, 500);
  assert.equal(calls.availability, 0);
  assert.equal(calls.meetings, 0);
});

const pastCareerCall = { ...pendingBooking, application_phase: 2, start_at: new Date(Date.now() - 86400000).toISOString() };

test('career choice blocks a third call before contacting Calendar, even with client-supplied overrides', async () => {
  const { calls, send } = fixture({ userPatch: { application_phase: 2 }, bookings: [pastCareerCall, { ...pastCareerCall, id: 'booking-2' }] });
  const response = await send({ acknowledge_last_call: true, extra_calls: 100, application_phase: 3 });
  assert.equal(response.statusCode, 409);
  assert.equal(JSON.parse(response.body).error, 'phase_call_limit');
  assert.equal(calls.availability, 0);
  assert.equal(calls.meetings, 0);
});

test('the last available career-choice call requires explicit acknowledgement before creating a meeting', async () => {
  const { calls, send } = fixture({ userPatch: { application_phase: 2 }, bookings: [pastCareerCall] });
  assert.equal(JSON.parse((await send()).body).error, 'last_phase_call');
  assert.equal(calls.meetings, 0);
  assert.equal((await send({ acknowledge_last_call: true })).statusCode, 200);
  assert.equal(calls.inserted[0].application_phase, 2);
});

test('cancelled calls, other phases and other students do not consume the career-choice allowance', async () => {
  const { send } = fixture({ userPatch: { application_phase: 2 }, bookings: [
    { ...pastCareerCall, status: 'cancelled' }, { ...pastCareerCall, application_phase: 1 }, { ...pastCareerCall, user_id: 'other-student' },
  ] });
  assert.equal((await send()).statusCode, 200);
});

test('an approved extra call increases the allowance; a pending request does not', async () => {
  const bookings = [pastCareerCall, { ...pastCareerCall, id: 'booking-2' }];
  for (const [extra_calls, request_status, status] of [[0, 'pending', 409], [1, 'approved', 200]]) {
    const { send } = fixture({ userPatch: { application_phase: 2 }, bookings, allowance: { extra_calls, request_status } });
    assert.equal((await send({ acknowledge_last_call: true })).statusCode, status);
  }
});

test('other phases retain their existing booking rules', async () => {
  const { send } = fixture({ userPatch: { application_phase: 4 }, bookings: [pastCareerCall, { ...pastCareerCall, id: 'booking-2' }] });
  assert.equal((await send()).statusCode, 200);
});

const ownDocuments = [{ id: 'document-1', user_id: studentId, name: 'Certificado académico' }, { id: 'document-2', user_id: studentId, name: 'Carta de motivación' }];

test('only phase one can book without a reason; later phases reject empty or invalid comments before contacting Calendar', async () => {
  assert.equal((await fixture({ userPatch: { application_phase: 1 } }).send({ reason: undefined })).statusCode, 200);
  for (const phase of [2, 3, 4, 5, 6, 7, 8, 9]) {
    for (const reason of [undefined, '', '  \n ', null, 123, { text: 'motivo' }]) {
      const { calls, send } = fixture({ userPatch: { application_phase: phase } });
      assert.equal((await send({ reason })).statusCode, 400);
      assert.equal(calls.availability, 0);
      assert.equal(calls.meetings, 0);
    }
  }
});

test('booking reasons are trimmed and limited to 2000 characters', async () => {
  const { calls, send } = fixture({ userPatch: { application_phase: 2 } });
  assert.equal((await send({ reason: 'a'.repeat(2001) })).statusCode, 400);
  assert.equal(calls.meetings, 0);
  assert.equal((await send({ reason: '  Dudas sobre <b>mis opciones</b>\n  ' })).statusCode, 200);
  assert.equal(calls.inserted[0].reason, 'Dudas sobre <b>mis opciones</b>');
  assert.ok(calls.meetingArgs[0].description.includes('&lt;b&gt;mis opciones&lt;/b&gt;'));
});

test('document delivery requires selecting assigned documents and explicit confirmation of its single call', async () => {
  const { calls, send } = fixture({ userPatch: { application_phase: 3 }, documents: ownDocuments });
  assert.equal(JSON.parse((await send()).body).error, 'booking_documents_required');
  assert.equal(JSON.parse((await send({ document_ids: ['document-1'] })).body).error, 'last_phase_call');
  assert.equal(calls.meetings, 0);
  const response = await send({ application_phase: 3, document_ids: ['document-1', 'document-2'], documents: [{ id: 'document-1', name: 'Inventado' }], acknowledge_last_call: true });
  assert.equal(response.statusCode, 200);
  assert.equal(calls.inserted[0].application_phase, 3);
  assert.deepEqual(Array.from(calls.inserted[0].documents, document => ({ ...document })), ownDocuments.map(({ id, name }) => ({ id, name })));
  assert.ok(calls.meetingArgs[0].description.includes('Certificado académico'));
  assert.ok(calls.meetingArgs[0].description.includes('Carta de motivación'));
});

test('another student’s documents and unknown IDs cannot be attached to a booking', async () => {
  const documents = [...ownDocuments, { id: 'foreign-doc', user_id: 'another-student', name: 'Privado' }];
  for (const document_ids of [[], ['foreign-doc'], ['unknown'], ['document-1', 'foreign-doc'], [123], 'document-1']) {
    const { calls, send } = fixture({ userPatch: { application_phase: 3 }, documents });
    assert.equal((await send({ document_ids, acknowledge_last_call: true })).statusCode, 400);
    assert.equal(calls.meetings, 0);
  }
});

test('the document call is independent of career calls, but a second one requires an approved extension', async () => {
  const documents = ownDocuments;
  const payload = { document_ids: ['document-1'], acknowledge_last_call: true };
  const initial = fixture({ userPatch: { application_phase: 3 }, documents, bookings: [pastCareerCall, { ...pastCareerCall, id: 'career-2' }] });
  assert.equal((await initial.send(payload)).statusCode, 200);
  for (const [extra_calls, request_status, status] of [[0, null, 409], [0, 'pending', 409], [1, 'approved', 200]]) {
    const { send, calls } = fixture({ userPatch: { application_phase: 3 }, documents,
      bookings: [{ ...pastCareerCall, application_phase: 3 }], allowance: { application_phase: 3, extra_calls, request_status } });
    assert.equal((await send(payload)).statusCode, status);
    assert.equal(calls.meetings, status === 200 ? 1 : 0);
  }
});

test('a stale booking phase is rejected before creating Meet and a phase change during persistence rolls it back', async () => {
  const stale = fixture({ userPatch: { application_phase: 3 }, documents: ownDocuments });
  const response = await stale.send({ application_phase: 2 });
  assert.equal(JSON.parse(response.body).error, 'booking_phase_changed');
  assert.equal(stale.calls.meetings, 0);
  const concurrent = fixture({ userPatch: { application_phase: 2 }, insertError: { code: '23P01', message: 'booking_phase_changed' } });
  assert.equal(JSON.parse((await concurrent.send()).body).error, 'booking_phase_changed');
  assert.equal(concurrent.calls.deleted.length, 1);
  assert.equal(concurrent.calls.notifications, 0);
});

test('a concurrent allowance conflict rolls back the new Calendar event without sending confirmations', async () => {
  const { send, calls } = fixture({ userPatch: { application_phase: 2 }, insertError: { code: '23P01', message: 'phase_call_limit' } });
  const result = await send();
  assert.equal(result.statusCode, 409);
  assert.equal(JSON.parse(result.body).error, 'phase_call_limit');
  assert.equal(calls.notifications, 0);
  assert.equal(calls.deleted.length, 1);
});

test('un conflicto concurrente de alumno o de horario elimina el evento nuevo y no envía confirmaciones', async () => {
  for (const error of ['booking_pending', 'booking_slot_unavailable']) {
    const { calls, send } = fixture({ insertError: { code: '23P01', message: error } });
    const response = await send();
    assert.equal(response.statusCode, 409);
    assert.equal(JSON.parse(response.body).error, error === 'booking_pending' ? error : 'slot_unavailable');
    assert.equal(calls.meetings, 1);
    assert.deepEqual(calls.deleted, [['manuel@project-robin.com', 'new-event']]);
    assert.equal(calls.notifications, 0);
  }
});

test('un fallo de limpieza de Calendar conserva la respuesta de error del servidor', async () => {
  const { calls, send } = fixture({ insertError: { code: '23P01', message: 'booking_pending' }, cleanupError: new Error('calendar_unavailable') });
  assert.equal((await send()).statusCode, 500);
  assert.equal(calls.notifications, 0);
});

function renderBookings(bookings, { loading = false, create = async () => ({}), allowance = null, showLastCall = false, context = { phase: 1, reason_required: false, documents_required: false, documents: [] }, reason = '', documentIds = [] } = {}) {
  const updates = [];
  const states = [bookings, loading, '', false, null, 0, null,
    [{ date: future.slice(0, 10), slots: [{ start: future, label: '10:00' }] }], false, 'Asesor', true, 30, future.slice(0, 10), future, '', allowance, false, showLastCall, context, reason, documentIds];
  let stateIndex = 0;
  const elements = new Proxy({}, { get: (_, name) => String(name) });
  const { Reservas } = load('portal-source/src/application/BookingsPortal.jsx', {
    '../../../../../packages/i18n/react.jsx': { t: (text) => text, useLocale() {}, getLocale: () => 'es-ES' },
    react: { useEffect() {}, useState() { const index = stateIndex++; return [states[index], (value) => updates.push({ index, value })]; } },
    'lucide-react': elements,
    '../ui.jsx': elements,
    '../theme.js': { NAVY: '#000' },
    '../client-utils.js': { formatDateTime: (date) => new Date(date).toISOString() },
    '../api.js': { bookingsCreate: create },
  }, true);
  const tree = Reservas();
  const nodes = [];
  function walk(node) {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node && typeof node === 'object') { nodes.push(node); walk(node.props?.children); }
  }
  walk(tree);
  return { updates, button: nodes.find((node) => node.type === 'Btn' && node.props.variant === 'primary'), nodes };
}

test('el portal bloquea el formulario con una llamada futura, incluida una cancelación solicitada', async () => {
  for (const extra of [{}, { cancellation_requested_at: future }]) {
    const { button, nodes } = renderBookings([{ ...pendingBooking, ...extra }], { create: async () => assert.fail('no debe reservar') });
    assert.equal(button.props.disabled, true);
    assert.ok(nodes.some((node) => node.props?.role === 'status' && /Ya tienes una llamada reservada/.test(node.props.children)));
    assert.equal(nodes.some((node) => node.type === 'button' && node.props.children === '10:00'), false);
    await button.props.onClick();
  }
});

test('el portal espera a comprobar reservas y permite reservar con llamadas pasadas o canceladas', () => {
  assert.equal(renderBookings(null, { loading: true }).button.props.disabled, true);
  assert.equal(renderBookings(null).button.props.disabled, true);
  for (const bookings of [[], [{ ...pendingBooking, status: 'cancelled' }],
    [{ ...pendingBooking, start_at: new Date(Date.now() - 86400000).toISOString() }]]) {
    assert.equal(renderBookings(bookings).button.props.disabled, false);
  }
});

test('al reservar actualiza las llamadas locales antes de recargar el listado', async () => {
  const { button, updates } = renderBookings([], { create: async () => ({ booking: pendingBooking }) });
  await button.props.onClick();
  const updateBookings = updates.find((update) => update.index === 0);
  assert.ok(updateBookings);
  assert.equal(updateBookings.value([])[0], pendingBooking);
});

test('una reserva creada en otra pestaña muestra el motivo y recarga el listado', async () => {
  const { button, updates } = renderBookings([], { create: async () => {
    throw Object.assign(new Error('booking_pending'), { status: 409, data: { error: 'booking_pending' } });
  } });
  await button.props.onClick();
  assert.ok(updates.some((update) => update.index === 2 && /Ya tienes una llamada reservada/.test(update.value)));
  assert.ok(updates.some((update) => update.index === 5));
});

test('the portal warns before the final call and only books after confirmation', async () => {
  let payload;
  const { button, updates, nodes } = renderBookings([], { allowance: { remaining: 1, limit: 2, used: 1 }, create: async input => { payload = input; return {}; } });
  assert.equal(nodes.some(node => node.props?.title === 'Llamadas para elegir tus carreras'), false);
  assert.equal(nodes.some(node => node.props?.children === 'Te queda una llamada disponible'), false);
  assert.equal(nodes.some(node => node.props?.children === 'Llamadas utilizadas: {0} de {1}'), false);
  await button.props.onClick();
  assert.equal(payload, undefined);
  assert.ok(updates.some(update => update.index === 17 && update.value === true));
  const confirmed = renderBookings([], { allowance: { remaining: 1, limit: 2, used: 1 }, showLastCall: true, create: async input => { payload = input; return {}; } });
  const dialog = confirmed.nodes.find(node => typeof node.type === 'function' && node.type.name === 'LastCallDialog');
  await dialog.props.onConfirm();
  assert.equal(payload.acknowledge_last_call, true);
});

test('the portal blocks exhausted and pending allowances and exposes a request only when not pending', () => {
  for (const request_status of [null, 'pending', 'rejected']) {
    const { button, nodes } = renderBookings([], { allowance: { remaining: 0, used: 2, limit: 2, request_status } });
    assert.equal(button.props.disabled, true);
    assert.equal(nodes.some(node => node.props?.children === 'Solicitar una llamada más'), request_status !== 'pending');
  }
});

test('the booking form requires a reason after phase one and document selection in phase three', async () => {
  const reasonContext = { phase: 2, reason_required: true, documents_required: false, documents: [] };
  assert.equal(renderBookings([], { context: reasonContext }).button.props.disabled, true);
  assert.equal(renderBookings([], { context: reasonContext, reason: '   ' }).button.props.disabled, true);
  assert.equal(renderBookings([], { context: reasonContext, reason: 'Comparar dos carreras' }).button.props.disabled, false);
  const context = { ...reasonContext, phase: 3, documents_required: true, documents: ownDocuments };
  assert.equal(renderBookings([], { context, reason: 'Dudas sobre mis documentos' }).button.props.disabled, true);
  let payload;
  const form = renderBookings([], { context, reason: '  Dudas sobre traducciones  ', documentIds: ['document-1'], allowance: { phase: 3, remaining: 1 }, showLastCall: true, create: async input => { payload = input; return {}; } });
  const dialog = form.nodes.find(node => typeof node.type === 'function' && node.type.name === 'LastCallDialog');
  await dialog.props.onConfirm();
  assert.equal(payload.application_phase, 3);
  assert.equal(payload.reason, 'Dudas sobre traducciones');
  assert.deepEqual(Array.from(payload.document_ids), ['document-1']);
});

test('advisor confirmations include the reason and document names with HTML escaped', async () => {
  const sent = [];
  const { sendBookingNotifications } = load('lib/booking-create.js', {
    './email': { sendEmail: async message => { sent.push(message); return { sent: true }; } },
    './anthropic-chat': { chatCompletion: async () => ({ text: 'Resumen de prueba' }) },
  });
  const sb = { from() { return { select() { return this; }, async eq() { return { data: [] }; }, async insert() { return { error: null }; } }; } };
  await sendBookingNotifications({ sb, user: { id: studentId, email: 'alumno@example.test' }, advisor: 'Asesor', advisorEmail: 'asesor@example.test', joinUrl: 'https://meet.google.com/abc-defg-hij', startAt: future, durationMin: 30, fullName: 'Alumno', booking: { reason: 'Dudas sobre <b>traducciones</b>', documents: [{ id: 'document-1', name: 'Certificado académico' }] } });
  assert.equal(sent[0].to, 'asesor@example.test');
  assert.ok(sent[0].text.includes('Dudas sobre <b>traducciones</b>'));
  assert.ok(sent[0].html.includes('Dudas sobre &lt;b&gt;traducciones&lt;/b&gt;'));
  assert.ok(sent[0].html.includes('Certificado académico'));
});
