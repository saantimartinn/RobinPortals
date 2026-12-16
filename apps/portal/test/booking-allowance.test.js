const test = require('node:test');
const assert = require('node:assert/strict');
const { createBookingAllowanceHandler } = require('../netlify/functions/bookings-allowance');
const { bookingAllowance } = require('../lib/booking-policy');

const student = { id: 'student', email: 'student@example.test', role: 'client', application_phase: 2 };
const advisor = { id: 'advisor', email: 'manuel@project-robin.com', role: 'admin' };

function fixture({ actor = student, canManage = true, phase = 2, used = 2, extra = 0, pending = false, rpcError = null } = {}) {
  const allowance = { user_id: student.id, application_phase: phase, extra_calls: extra, request_status: pending ? 'pending' : null };
  const rows = { users: [{ ...student, application_phase: phase }, advisor], booking_call_allowances: [allowance], bookings: Array.from({ length: used }, (_, index) => ({ id: index, user_id: student.id, application_phase: phase, status: 'scheduled' })) };
  const rpcCalls = [];
  const db = {
    from(table) {
      const filters = [];
      const result = () => ({ data: rows[table].filter(row => filters.every(filter => filter(row))), error: null });
      return {
        select() { return this; },
        eq(key, value) { filters.push(row => row[key] === value); return this; },
        neq(key, value) { filters.push(row => row[key] !== value); return this; },
        async single() { return { data: result().data[0] || null, error: null }; },
        async maybeSingle() { return this.single(); },
        then(resolve) { return Promise.resolve(result()).then(resolve); },
      };
    },
    async rpc(name, input) {
      rpcCalls.push({ name, ...input });
      return { data: null, error: rpcError };
    },
  };
  const handler = createBookingAllowanceHandler({ getSupabase: () => db, readSessionFromEvent: () => ({ uid: actor.id }), canManageClient: async () => canManage });
  const send = async input => handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ phase, ...input }) });
  return { send, rpcCalls, db, rows };
}

test('a student requests their own extra call even when another user_id is supplied', async () => {
  const { send, rpcCalls } = fixture();
  assert.equal((await send({ action: 'request', user_id: advisor.id })).statusCode, 200);
  assert.equal(rpcCalls[0].target_user_id, student.id);
  assert.equal(rpcCalls[0].actor_id, student.id);
});

test('a student cannot approve or reject their own allowance', async () => {
  for (const action of ['approve', 'reject']) {
    const { send, rpcCalls } = fixture();
    assert.equal((await send({ action, user_id: student.id })).statusCode, 403);
    assert.equal(rpcCalls.length, 0);
  }
});

test('an advisor must have access to the client before resolving a request', async () => {
  const denied = fixture({ actor: advisor, canManage: false });
  assert.equal((await denied.send({ action: 'approve', user_id: student.id })).statusCode, 403);
  assert.equal(denied.rpcCalls.length, 0);
  for (const action of ['approve', 'reject']) {
    const allowed = fixture({ actor: advisor });
    assert.equal((await allowed.send({ action, user_id: student.id })).statusCode, 200);
    assert.equal(allowed.rpcCalls[0].request_action, action);
    assert.equal(allowed.rpcCalls[0].actor_id, advisor.id);
  }
});

test('request conflicts return a recoverable response without granting a call', async () => {
  for (const message of ['phase_calls_available', 'no_pending_request', 'limited_phase_required', 'booking_phase_changed']) {
    const { send } = fixture({ rpcError: { message } });
    const result = await send({ action: 'request' });
    assert.equal(result.statusCode, 409);
    assert.equal(JSON.parse(result.body).error, message);
  }
});

test('quota counts past career calls but excludes cancelled calls, other phases and other students', async () => {
  const { db, rows } = fixture({ extra: 1 });
  rows.bookings.push({ id: 8, user_id: student.id, application_phase: 2, status: 'cancelled' },
    { id: 9, user_id: student.id, application_phase: 1, status: 'scheduled' },
    { id: 10, user_id: 'other', application_phase: 2, status: 'scheduled' });
  assert.deepEqual(await bookingAllowance(db, student), { phase: 2, used: 2, limit: 3, remaining: 1, request_status: null });
  rows.bookings[0].status = 'cancelled';
  assert.equal((await bookingAllowance(db, student)).remaining, 2);
  assert.equal(await bookingAllowance(db, { ...student, application_phase: 4 }), null);
  assert.equal(await bookingAllowance(db, { ...student, tipo: 'llegada' }), null);
});

test('document-phase calls and extensions are independent of career-choice calls', async () => {
  const { db, rows } = fixture({ used: 2, extra: 3 });
  const documentUser = { ...student, application_phase: 3 };
  assert.deepEqual(await bookingAllowance(db, documentUser), { phase: 3, used: 0, limit: 1, remaining: 1, request_status: null });
  rows.bookings.push({ id: 8, user_id: student.id, application_phase: 3, status: 'scheduled' });
  assert.equal((await bookingAllowance(db, documentUser)).remaining, 0);
  rows.booking_call_allowances.push({ user_id: student.id, application_phase: 3, extra_calls: 1, request_status: 'approved' });
  assert.equal((await bookingAllowance(db, documentUser)).remaining, 1);
  assert.equal((await bookingAllowance(db, student)).limit, 5);
});

test('document-phase requests and approvals explicitly target that phase', async () => {
  for (const actor of [student, advisor]) {
    const { send, rpcCalls } = fixture({ actor, phase: 3, used: 1, pending: actor === advisor });
    const result = await send({ action: actor === advisor ? 'approve' : 'request', user_id: student.id });
    assert.equal(result.statusCode, 200);
    assert.equal(rpcCalls[0].target_phase, 3);
    assert.equal(JSON.parse(result.body).call_allowance.phase, 3);
  }
});
