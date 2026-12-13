const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { memoryDatabase } = require('../../dev/fixtures/collaboration-db.cjs');
const { syncAssignedCareerCount } = require('../../packages/payments/assigned-careers.cjs');

const advisor = { id: 'advisor', email: 'advisor@example.test', role: 'admin' };
const student = { id: 'student', email: 'student@example.test', role: 'client', assigned_to: advisor.email,
  tipo: 'general', origin: 'espana', pais: 'España', has_eu_id: true, num_carreras: 1 };
function setup(app, { count = 0, user = {}, payments = [], syncSheets = async () => ({ skipped: true }) } = {}) {
  const db = memoryDatabase({ users: [advisor, { ...student, ...user }, { ...student, id: 'other', num_carreras: 2 }],
    career_templates: Array.from({ length: 8 }, (_, i) => ({ id: `career-${i + 1}`, name: `Carrera ${i + 1}`, required_docs: [] })),
    client_careers: [...Array.from({ length: count }, (_, i) => ({ id: `assigned-${i}`, user_id: student.id, career_template_id: `career-${i + 1}` })),
      { user_id: 'other', career_template_id: 'career-8' }], payments, documents: [],
  });
  async function call(name, body = {}, uid = advisor.id, method = 'POST') {
    const filename = resolve(__dirname, `../../apps/${app}/netlify/functions/${name}.js`);
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const mocks = {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => ({ uid }) },
      '../../lib/http': { ...localRequire('../../lib/http'), verifyOrigin: () => true },
      '../../lib/integration-sync': { syncGoogleSheets: syncSheets },
    };
    vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console,
      require: name => mocks[name] || localRequire(name) }, { filename });
    const response = await module.exports.handler({ httpMethod: method, headers: {},
      body: JSON.stringify(body), queryStringParameters: method === 'GET' ? body : {} });
    return { status: response.statusCode, data: JSON.parse(response.body) };
  }
  return { db, call, user: () => db.tables.users.find(row => row.id === student.id),
    assign: (index, action = 'assign') => call('admin-careers-assign', { user_id: student.id, career_template_id: `career-${index}`, action }),
  };
}

for (const app of ['portal', 'admin']) {
  test(`${app}: asignar y quitar carreras sincroniza el paquete, con un máximo de tres`, async () => {
    const { db, assign, user } = setup(app);
    for (let count = 1; count <= 5; count++) {
      assert.equal((await assign(count)).status, 200);
      assert.equal(user().num_carreras, Math.min(3, count));
    }
    user().num_carreras = 1;
    assert.equal((await assign(5)).data.already_assigned, true);
    assert.equal(user().num_carreras, 3, 'una asignación repetida también corrige un valor antiguo');
    assert.equal(db.tables.client_careers.filter(row => row.user_id === student.id).length, 5);
    for (let count = 5; count >= 1; count--) {
      assert.equal((await assign(count, 'unassign')).status, 200);
      assert.equal(user().num_carreras, Math.max(1, Math.min(3, count - 1)));
    }
    assert.equal(db.tables.users.find(row => row.id === 'other').num_carreras, 2);
  });

  test(`${app}: Pagos del alumno y del asesor corrige asignaciones existentes y calcula sus cuotas`, async () => {
    const totals = app === 'portal' ? { 1: 1999, 2: 2399, 3: 2499 } : { 1: 1700, 2: 2000, 3: 2100 };
    for (const count of [1, 2, 3, 4, 8]) {
      const { call, user } = setup(app, { count, user: { num_carreras: count === 1 ? 3 : 1 } });
      for (const [endpoint, uid, body] of [
        ['admin-payments-list', advisor.id, { user_id: student.id }], ['payments-list', student.id, {}],
      ]) {
        const result = await call(endpoint, body, uid, 'GET');
        assert.equal(result.status, 200);
        assert.equal(result.data.user.num_carreras, Math.min(3, count));
        const cents = result.data.payments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0);
        assert.equal(cents, totals[Math.min(3, count)] * 100);
      }
      assert.equal(user().num_carreras, Math.min(3, count));
    }
  });

  test(`${app}: el recálculo conserva pagos cobrados, importes personalizados y pagos extra`, async () => {
    const payments = [
      { id: 'paid', user_id: student.id, installment: 1, amount: 525, status: 'paid', paid_at: '2026-12-01', invoice_number: 'FIXED-01' },
      { id: 'custom', user_id: student.id, installment: 2, amount: 850, status: 'unlocked', payment_data: { amount_custom: true, amount_custom_by: advisor.email } },
      { id: 'regular', user_id: student.id, installment: 3, amount: 1, status: 'locked' },
      { id: 'extra', user_id: student.id, installment: 4, amount: 33, status: 'unlocked', concept: 'Clase IELTS' },
    ];
    const { db, call } = setup(app, { count: 4, payments });
    assert.equal((await call('admin-payments-list', { user_id: student.id }, advisor.id, 'GET')).status, 200);
    for (const payment of payments.filter(row => row.id !== 'regular')) {
      assert.deepEqual(db.tables.payments.find(row => row.id === payment.id), payment);
    }
    assert.equal(db.tables.payments.find(row => row.id === 'regular').amount, app === 'portal' ? 916.34 : 766.66);
  });

  test(`${app}: el endpoint antiguo de selección manual no puede sobrescribir las carreras asignadas`, async () => {
    const { call, user } = setup(app, { count: 5 });
    const response = await call('admin-payments-set-carreras', { user_id: student.id, num_carreras: 1 });
    assert.equal(response.status, 200);
    assert.equal(response.data.num_carreras, 3);
    assert.equal(user().num_carreras, 3);
  });

  test(`${app}: asignar carreras conserva los importes de los paquetes de precio fijo`, async () => {
    for (const [user, total] of [
      [{ tipo: 'delft' }, 2999], [{ tipo: 'llegada' }, 1700], [{ tipo: 'mentoria' }, 666.33],
      [{ origin: 'otros', has_eu_id: false }, 2700],
    ]) {
      const { call } = setup(app, { count: 5, user });
      const response = await call('admin-payments-list', { user_id: student.id }, advisor.id, 'GET');
      assert.equal(response.status, 200);
      assert.equal(response.data.user.num_carreras, 3);
      assert.equal(response.data.payments.reduce((sum, row) => sum + Math.round(row.amount * 100), 0), Math.round(total * 100));
    }
  });

  test(`${app}: el alumno y un asesor sin acceso no pueden cambiar el paquete ni las asignaciones`, async () => {
    const { db, call } = setup(app, { count: 2, user: { assigned_to: 'someone@example.test' } });
    const original = structuredClone(db.tables);
    for (const uid of [student.id, advisor.id]) {
      assert.equal((await call('admin-careers-assign', { user_id: student.id, career_template_id: 'career-3' }, uid)).status, 403);
      assert.equal((await call('admin-payments-set-carreras', { user_id: student.id, num_carreras: 3 }, uid)).status, 403);
    }
    assert.deepEqual(db.tables.users, original.users);
    assert.deepEqual(db.tables.client_careers, original.client_careers);
    assert.deepEqual(db.tables.payments, original.payments);
  });

  test(`${app}: asignar y quitar carreras exporta las cuotas recalculadas a las dos pestañas de CASH`, async t => {
    const oldFetch = global.fetch;
    const values = { GOOGLE_CLIENT_ID: 'career-cash-test', GOOGLE_CLIENT_SECRET: 'career-cash-test',
      GOOGLE_REFRESH_TOKEN: 'career-cash-test', GOOGLE_SHEETS_SPREADSHEET_ID: 'career-cash-test',
      GOOGLE_SHEETS_GID: '2041257143', GOOGLE_SHEETS_TAB: '', PAYMENT_PROVIDER: '', REVOLUT_API_BASE: '', CONTEXT: 'test' };
    const oldEnv = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
    Object.assign(process.env, values);
    t.after(() => {
      global.fetch = oldFetch;
      for (const [key, value] of Object.entries(oldEnv)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    });
    const writes = [];
    let failWrite = false;
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    global.fetch = async (url, options = {}) => {
      const address = decodeURIComponent(String(url));
      if (address === 'https://oauth2.googleapis.com/token') return reply({ access_token: 'career-cash-test', expires_in: 3600 });
      assert.ok(address.startsWith('https://sheets.googleapis.com/v4/spreadsheets/career-cash-test'), 'Never access a live spreadsheet');
      if (address.includes('?fields=sheets')) return reply({ sheets: [
        { properties: { sheetId: 2041257143, title: 'Reduced' } }, { properties: { sheetId: 288896043, title: 'Complete' } },
      ] });
      if (address.includes('values:batchUpdate')) {
        if (failWrite) { failWrite = false; return reply({ error: { message: 'temporary_sheet_error' } }, 503); }
        writes.push(...JSON.parse(options.body).data);
        return reply({});
      }
      if (address.endsWith(':batchUpdate')) return reply({});
      const header = Array(27).fill(''); header[0] = 'Asesor';
      if (address.includes("'Reduced'")) header[13] = 'Contrato';
      else { header[19] = 'Contrato'; header[22] = 'Canal de captación'; header[23] = 'Campaña'; header[24] = 'Mercado'; }
      return reply({ values: [header, []] });
    };
    const integration = require(`../../apps/${app}/lib/integration-sync`);
    const firstAmount = app === 'portal' ? 666.33 : 566.67;
    const first = { id: 'paid-first', user_id: student.id, installment: 1, amount: firstAmount,
      status: 'paid', paid_at: '2026-12-01T10:00:00Z', payment_data: { holded_invoice_num: 'FIXED-01' } };
    const { db, assign, user } = setup(app, { count: 1, payments: [first], user: { lead_id: 'career-cash-student' },
      syncSheets: integration.syncGoogleSheets });
    function checkExport(num) {
      const expected = app === 'portal'
        ? { 1: [666.33, 666.33, 666.34], 2: [666.33, 866.33, 866.34], 3: [666.33, 916.33, 916.34] }[num]
        : { 1: [566.67, 566.67, 566.66], 2: [566.67, 716.67, 716.66], 3: [566.67, 766.67, 766.66] }[num];
      const get = range => {
        const row = writes.find(write => write.range === range);
        assert.ok(row, `Missing CASH update: ${range}`);
        return row.values[0];
      };
      const reduced = get("'Reduced'!A2:I2");
      assert.deepEqual([reduced[3], reduced[5], reduced[7]], expected);
      assert.deepEqual([reduced[4], reduced[6], reduced[8]], ['Si', 'No', 'No']);
      assert.deepEqual([get("'Complete'!A2:E2")[3], get("'Complete'!H2:I2")[0], get("'Complete'!L2:M2")[0]], expected);
      assert.equal(get("'Reduced'!L2:L2")[0], get("'Complete'!R2:R2")[0]);
      assert.equal(get("'Complete'!G2:G2")[0], 'FIXED-01');
      assert.deepEqual(db.tables.payments.find(row => row.id === first.id), first);
    }
    for (const [index, action, num] of [
      [2, 'assign', 2], [3, 'assign', 3], [4, 'assign', 3],
      [4, 'unassign', 3], [3, 'unassign', 2], [2, 'unassign', 1],
    ]) {
      writes.length = 0;
      assert.equal((await assign(index, action)).status, 200);
      assert.equal(user().num_carreras, num);
      checkExport(num);
    }
    // A provider outage must queue a retry without undoing the assignment.
    writes.length = 0; failWrite = true;
    assert.equal((await assign(2)).status, 200);
    assert.equal(user().num_carreras, 2);
    assert.equal(writes.length, 0);
    const job = db.tables.webhook_log[0];
    assert.equal(job.source, 'integration_retry');
    assert.equal(job.result, 'pending');
    assert.equal(job.payload.integration, 'google_sheets');
    assert.equal(job.payload.user_id, student.id);
    // Retrying an already assigned career resends the current amounts.
    assert.equal((await assign(2)).data.already_assigned, true);
    checkExport(2);
    const second = db.tables.payments.find(row => row.installment === 2);
    Object.assign(second, { amount: 375, payment_data: { amount_custom: true } });
    writes.length = 0;
    assert.equal((await assign(3)).status, 200);
    assert.equal(writes.find(write => write.range === "'Reduced'!A2:I2").values[0][5], 375);
    assert.equal(writes.find(write => write.range === "'Complete'!H2:I2").values[0][0], 375);
    assert.equal(db.tables.payments.find(row => row.installment === 2).payment_data.amount_custom, true);
  });
}

test('sin asignaciones se conserva el paquete inicial hasta que el asesor elija carreras', async () => {
  const { db, user } = setup('portal', { user: { num_carreras: 2 } });
  assert.equal(await syncAssignedCareerCount(db, user()), 2);
  assert.equal(user().num_carreras, 2);
});

test('los contratos de General con tarifa histórica conservan esa tarifa al cambiar de carreras', async () => {
  const { call } = setup('portal', { count: 4, user: { contract_signed: true } });
  const response = await call('admin-payments-list', { user_id: student.id }, advisor.id, 'GET');
  assert.equal(response.status, 200);
  assert.equal(response.data.user.num_carreras, 3);
  assert.equal(response.data.payments.reduce((sum, row) => sum + Math.round(row.amount * 100), 0), 210000);
});

test('un fallo al leer las asignaciones no recalcula cuotas con un número incorrecto', async () => {
  const { db, user } = setup('portal', { count: 4 });
  const error = new Error('assignments_unavailable');
  const from = db.from;
  db.from = table => table === 'client_careers'
    ? { select: () => ({ eq: async () => ({ data: null, error }) }) }
    : from(table);
  await assert.rejects(require('../../apps/portal/lib/payments').ensurePayments(db, user()), error);
  assert.equal(user().num_carreras, 1);
  assert.deepEqual(db.tables.payments, []);
});
