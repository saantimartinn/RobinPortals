const test = require('node:test');
const assert = require('node:assert/strict');
const { FROM, isMadridSevenPm, reminderDateKey, pendingOnboarding, collectOnboardingReminders, renderOnboardingReminder, sendOnboardingReminders } = require('../lib/onboarding-reminders');

const user = { id: 'student', email: 'ana@example.com', nombre: 'Ana', role: 'client', lead_id: 'lead', tipo: 'general', origin: 'espana',
  requires_onboarding: true, dni_completed: true, contract_signed: true, pago_completed: true, profile_completed: false };

test('daily 19:00 Madrid follows CET/CEST, including clock changes and weekends', () => {
  for (const date of ['2026-01-09T18:00:00Z', '2026-07-04T17:00:00Z', '2026-03-28T18:00:00Z', '2026-03-29T17:00:00Z', '2026-10-24T17:00:00Z', '2026-10-25T18:00:00Z']) assert(isMadridSevenPm(new Date(date)), date);
  for (const date of ['2026-01-09T17:00:00Z', '2026-07-04T18:00:00Z']) assert.equal(isMadridSevenPm(new Date(date)), false, date);
  assert.equal(reminderDateKey(new Date('2026-07-04T22:30:00Z')), '2026-07-05');
});

test('a pending client is reminded of the next real onboarding step', async () => {
  const [reminder] = await pendingOnboarding([{ ...user, email: ' ANA@EXAMPLE.COM ' }], 'portal');
  assert.deepEqual(reminder, { userId: 'student', email: 'ana@example.com', name: 'Ana', portal: 'portal', nextStep: 'Perfil académico' });
  const [firstStep] = await pendingOnboarding([{ ...user, origin: null }], 'portal');
  assert.equal(firstStep.nextStep, 'Tu solicitud');
});

test('completed clients and stale onboarding flags never receive reminders', async () => {
  for (const completed of [
    { ...user, requires_onboarding: false },
    { ...user, profile_completed: true },
    { ...user, tipo: 'llegada', profile_completed: false },
  ]) assert.deepEqual(await pendingOnboarding([completed], 'portal'), []);
});

test('admins, simulated accounts, CRM tests and invalid emails are excluded', async () => {
  const excluded = [{ ...user, role: 'admin' }, { ...user, role: 'supervisor' }, { ...user, email: 'manuel@project-robin.com' },
    { ...user, contract_data: { simulated: true } }, { ...user, contract_data: { is_test: true } },
    { ...user, lead_id: 'test-lead' }, { ...user, email: null }, { ...user, email: 'not-an-email' },
    { ...user, lead_id: 'ROBIN_RELEASE_TEST_fixture', email: 'fixture@release-test.invalid' }];
  assert.deepEqual(await pendingOnboarding(excluded, 'portal', ['test-lead']), []);
});

test('both portals use live onboarding fields and exclude CRM test leads', async () => {
  function database(rows) {
    return { from(table) { return { select(columns) {
      if (table === 'users') for (const key of ['requires_onboarding', 'profile_completed', 'pago_completed', 'tipo']) assert(columns.split(',').includes(key));
      return { order() { return this; }, range() { return this; }, abortSignal() { return Promise.resolve({ data: rows[table] || [], error: null }); } };
    } }; } };
  }
  const reminders = await collectOnboardingReminders({ portalDb: database({ users: [user, { ...user, id: 'fixture', lead_id: 'test' }] }),
    juniorDb: database({ users: [{ ...user, id: 'junior', nombre: 'Luis' }] }), crmDb: database({ crm_leads: [{ id: 'test', is_test: true }] }) });
  assert.deepEqual(reminders.map(r => [r.userId, r.portal]), [['student', 'portal'], ['junior', 'robinjr']]);
});

test('email has a mobile button, the right portal and escaped customer data', () => {
  for (const portal of ['portal', 'robinjr']) {
    const reminder = renderOnboardingReminder({ name: '<img src=x onerror=alert(1)>', nextStep: 'Contrato <firmado>', portal });
    assert(!reminder.html.includes('<img'));
    assert(reminder.html.includes('&lt;img'));
    assert(reminder.html.includes('Contrato &lt;firmado&gt;'));
    assert(reminder.html.includes(`href="https://project-robin.com/${portal}/"`));
    assert(reminder.text.includes(`https://project-robin.com/${portal}/`));
    assert(reminder.html.includes('Continuar mi onboarding'));
    assert(reminder.html.includes('padding:16px 12px'));
    assert(!reminder.html.includes('<script'));
    assert(!reminder.subject.includes('[PRUEBA]'));
    assert(reminder.html.includes('Al completarlo, dejarás de recibirlo'));
  }
  const preview = renderOnboardingReminder({ name: 'Manuel' }, { demo: true });
  assert(preview.subject.startsWith('[PRUEBA]'));
  assert(preview.html.includes('sin modificar tu cuenta'));
  assert(renderOnboardingReminder({}).text.includes('¡Hola! 👋'));
});

test('every client receives their own message, with one daily key per portal and client', async () => {
  const reminders = await pendingOnboarding([user, { ...user, id: 'other', email: 'luis@example.com', nombre: 'Luis' }], 'portal');
  reminders.push({ ...reminders[0], portal: 'robinjr' });
  const calls = [];
  const now = new Date('2026-12-04T18:00:00Z');
  const result = await sendOnboardingReminders({ now, collect: async () => reminders, mailer: async args => { calls.push(args); return { sent: true, id: 'mail' }; } });
  assert.deepEqual(result, { eligible: 3, sent: 3, failed: 0 });
  assert(calls.every(call => call.to.length === 1 && !call.cc && !call.bcc && call.from === FROM));
  assert(calls[0].html.includes('¡Hola, Ana!'));
  assert(!calls[0].html.includes('¡Hola, Luis!'));
  assert.deepEqual(calls.map(call => call.idempotencyKey), ['onboarding-reminder/2026-12-04/portal/student', 'onboarding-reminder/2026-12-04/portal/other', 'onboarding-reminder/2026-12-04/robinjr/student']);
  const retry = [];
  await sendOnboardingReminders({ now, collect: async () => reminders, mailer: async args => { retry.push(args.idempotencyKey); return { sent: true }; } });
  assert.deepEqual(retry, calls.map(call => call.idempotencyKey));
  const nextDay = [];
  await sendOnboardingReminders({ now: new Date('2026-12-05T18:00:00Z'), collect: async () => reminders, mailer: async args => { nextDay.push(args.idempotencyKey); return { sent: true }; } });
  assert(nextDay.every(key => key.includes('/2026-12-05/')));
});

test('provider failures are reported without blocking the remaining clients', async () => {
  const reminders = Array.from({ length: 3 }, (_, index) => ({ userId: String(index), email: `client${index}@example.com`, portal: 'portal' }));
  let attempts = 0;
  const result = await sendOnboardingReminders({ collect: async () => reminders, mailer: async () => { attempts++; if (attempts === 1) throw new Error('timeout'); return { sent: attempts === 3 }; } });
  assert.deepEqual(result, { eligible: 3, sent: 1, failed: 2 });
  await sendOnboardingReminders({ collect: async () => [], mailer: async () => { assert.fail('No email when there are no pending clients'); } });
  await assert.rejects(sendOnboardingReminders({ collect: async () => { throw new Error('unavailable'); } }), /unavailable/);
});

test('a client who completes onboarding drops out of the following daily run', async () => {
  const record = { ...user };
  const collect = () => pendingOnboarding([record], 'portal');
  let sent = 0;
  const mailer = async () => { sent++; return { sent: true }; };
  await sendOnboardingReminders({ collect, mailer });
  record.profile_completed = true;
  await sendOnboardingReminders({ collect, mailer });
  assert.equal(sent, 1);
});

test('scheduled handler is protected from HTTP calls and requires production activation', async t => {
  const { handler } = require('../netlify/functions/onboarding-daily-reminders');
  assert.equal((await handler({ httpMethod: 'POST', body: JSON.stringify({ next_run: 'later' }) })).statusCode, 404);
  assert.equal((await handler({})).statusCode, 404);
  const saved = { CONTEXT: process.env.CONTEXT, ONBOARDING_REMINDERS_ENABLED: process.env.ONBOARDING_REMINDERS_ENABLED };
  try {
    delete process.env.ONBOARDING_REMINDERS_ENABLED;
    assert.equal(JSON.parse((await handler({ netlifyScheduled: true })).body).skipped, 'disabled');
    process.env.ONBOARDING_REMINDERS_ENABLED = 'true';
    process.env.CONTEXT = 'deploy-preview';
    assert.equal(JSON.parse((await handler({ netlifyScheduled: true })).body).skipped, 'disabled');
    process.env.CONTEXT = 'production';
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T12:00:00Z') });
    assert.equal(JSON.parse((await handler({ netlifyScheduled: true })).body).skipped, 'outside_madrid_nineteen');
  } finally {
    t.mock.timers.reset();
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
