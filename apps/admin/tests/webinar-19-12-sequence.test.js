const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { renderWebinar19, runWebinar19 } = require('../lib/webinar-19-12');
const campaign = 'webinar-20261219-v1';
const start = '2026-12-15T20:00:00Z';
const migration = readFileSync(require.resolve('../supabase/admin-migrations/202612150001_webinar_1912_sequence.sql'), 'utf8');

async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table crm_leads(id uuid primary key default gen_random_uuid(),name text,email text,phone text,comment text,source_payload jsonb default '{}',crm_stage text default 'Por contactar',owner_names text[] default '{}',contact_at timestamptz,inside_at timestamptz,lifecycle text,source_created_at timestamptz default now()-interval '60 days',created_at timestamptz default now(),is_test boolean default false,campaign_notion_urls text[] default '{}');
    create table crm_lead_calls(id uuid default gen_random_uuid(),lead_id uuid);`);
  for (const name of ['202611240001_create_lead_reactivation.sql','202612010003_commercial_campaigns.sql','202612010004_fix_commercial_lifecycle_enum.sql']) await db.exec(readFileSync(require.resolve('../supabase/admin-migrations/' + name), 'utf8'));
  await db.exec(migration);
  return db;
}
async function add(db, email, phone = '+34600111222', payload = { campaign_name: 'Webinar 19-12' }) {
  return (await db.query('insert into crm_leads(name,email,phone,source_payload) values($1,$2,$3,$4) returning id', ['Persona', email, phone, payload])).rows[0].id;
}
async function enable(db, options = {}) {
  await db.query('update crm_reactivation_settings set enabled=true,activated_at=now(),campaign_options=$1 where campaign_id=$2', [{ exclusions_configured: true, excluded_emails: [], excluded_phones: [], excluded_lead_ids: [], ...options }, campaign]);
}
async function enroll(db, id, email, now = start) {
  return (await db.query('select enroll_webinar1912($1,$2,$3) as id', [id, email, now])).rows[0].id;
}

test('all fourteen pieces use no-reply, the correct event time, personal greetings and working generic booking links', () => {
  for (const course of ['1º de Bachillerato','2º de Bachillerato']) for (let n = 1; n <= 14; n++) {
    const m = renderWebinar19({ name: 'María Pérez', email: 'MARIA@example.test', source_payload: { course } }, n, 'https://project-robin.com/baja?test=1');
    assert.equal(m.from, 'Project Robin <no-reply@project-robin.com>');
    assert.equal(m.reply_to, 'hello@project-robin.com');
    assert.equal(m.to, 'maria@example.test');
    assert.match(m.html, /11:00/); assert.match(m.html, /Hola María/);
    assert.doesNotMatch(m.html, /21-11|\{\{/);
    if (n > 6) assert.match(m.html, /https:\/\/project-robin.com\/contacto\/#reserva/);
  }
});

test('SQL enrollment is disabled by default, excludes by phone/email/ID, deduplicates and never enrolls the old webinar', async () => {
  const db = await database();
  try {
    const id = await add(db, 'ok@example.test');
    assert.equal(await enroll(db, id, 'ok@example.test'), null);
    await enable(db, { excluded_phones: ['34600111222'] });
    assert.equal(await enroll(db, id, 'ok@example.test'), null);
    await enable(db, { excluded_emails: ['ok@example.test'] });
    assert.equal(await enroll(db, id, 'ok@example.test'), null);
    await enable(db, { excluded_lead_ids: [id] });
    assert.equal(await enroll(db, id, 'ok@example.test'), null);
    await enable(db);
    assert.ok(await enroll(db, id, 'ok@example.test'));
    assert.equal(await enroll(db, id, 'ok@example.test'), null);
    const copy = await add(db, 'ok@example.test');
    assert.equal(await enroll(db, copy, 'ok@example.test'), null);
    const old = await add(db, 'old@example.test', '', { campaign_name: 'Webinar 21-11' });
    assert.equal(await enroll(db, old, 'old@example.test'), null);
    const plan = (await db.query(`select m.message_number,to_char(m.scheduled_at at time zone 'Europe/Madrid','YYYY-MM-DD HH24:MI') as local from crm_lead_reactivation_messages m order by message_number`)).rows;
    assert.equal(plan.length, 14);
    assert.equal(plan[4].local, '2026-12-19 10:50');
    assert.equal(plan[5].local, '2026-12-19 11:00');
    assert.equal(plan[6].local, '2026-12-21 20:00');
    assert.equal(plan[13].local, '2027-01-14 20:00');
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from webinar1912_candidates()'), /permission denied/);
    await db.exec('reset role');
    await db.exec(migration);
  } finally { await db.close(); }
});

test('late registrations skip elapsed reminders, claims prevent duplicates and expired live reminders are not replayed', async () => {
  const db = await database();
  try {
    await enable(db);
    const id = await add(db, 'late@example.test');
    const enrollment = await enroll(db, id, 'late@example.test', '2026-12-19T09:30:00Z');
    const messages = (await db.query('select * from crm_lead_reactivation_messages where enrollment_id=$1 order by message_number', [enrollment])).rows;
    assert.deepEqual(messages.slice(0,3).map(m => m.message_number), [1,5,6]);
    const message = messages[0];
    const payload = JSON.stringify({ from: 'Project Robin <no-reply@project-robin.com>', to: 'late@example.test', subject: 'Confirmación' });
    assert.equal((await db.query('select * from claim_webinar1912_message($1,$2,$3)', [message.id, payload, '2026-12-19T09:30:00Z'])).rows.length, 1);
    assert.equal((await db.query('select * from claim_webinar1912_message($1,$2,$3)', [message.id, payload, '2026-12-19T09:30:01Z'])).rows.length, 0);
    await db.query("update crm_lead_reactivation_messages set status='scheduled',claimed_until=null where id=$1", [message.id]);
    const due = (await db.query('select * from webinar1912_due($1)', ['2026-12-19T09:51:00Z'])).rows;
    assert.equal(due[0].message_number, 5);
    assert.equal((await db.query('select * from webinar1912_due($1)', ['2026-12-19T10:16:00Z'])).rows.length, 0);
    const other = await add(db, 'after@example.test');
    assert.equal(await enroll(db, other, 'after@example.test', '2026-12-19T10:00:00Z'), null);
  } finally { await db.close(); }
});

test('global opt-outs cancel event mail, assignment permits reminders and blocks commercial follow-up', async () => {
  const db = await database();
  try {
    await enable(db);
    const id = await add(db, 'assigned@example.test');
    await db.query("update crm_leads set owner_names=ARRAY['Asesor'] where id=$1", [id]);
    const enrollment = await enroll(db, id, 'assigned@example.test'); assert.ok(enrollment);
    assert.equal((await db.query('select webinar1912_block($1,$2,1) as reason', ['assigned@example.test', id])).rows[0].reason, null);
    assert.equal((await db.query('select webinar1912_block($1,$2,7) as reason', ['assigned@example.test', id])).rows[0].reason, 'assigned');
    await db.query('select suppress_reactivation_email($1,$2)', ['assigned@example.test','unsubscribe']);
    assert.equal((await db.query('select status from crm_lead_reactivations where id=$1', [enrollment])).rows[0].status, 'stopped');
    assert.equal((await db.query("select count(*)::int as n from crm_lead_reactivation_messages where enrollment_id=$1 and status='scheduled'", [enrollment])).rows[0].n, 0);
  } finally { await db.close(); }
});

test('provider quota rejection keeps the same durable message pending rather than reporting it sent', async t => {
  for (const key of ['RESEND_API_KEY','RESEND_WEBHOOK_SECRET']) { const old = process.env[key]; process.env[key] = 'test'; t.after(() => old === undefined ? delete process.env[key] : process.env[key] = old); }
  const writes = [];
  const item = { id: 'message', enrollment_id: 'enrollment', lead_id: 'lead', email: 'person@example.test', recipient: { name: 'Persona', email: 'person@example.test' }, message_number: 1 };
  const db = {
    from(table) { return { select() { return this; }, eq: async function() { return { data: table === 'crm_reactivation_settings' ? { enabled: true, activated_at: start } : null }; }, maybeSingle: async () => ({ data: { enabled: true, activated_at: start } }), update(value) { writes.push(value); return { eq: async () => ({ data: null }) }; } }; },
    async rpc(name, args) { if (name === 'webinar1912_candidates') return { data: [] }; if (name === 'webinar1912_due') return { data: [item] }; if (name === 'webinar1912_block') return { data: null }; if (name === 'claim_webinar1912_message') return { data: [{ payload: args.p_payload }] }; throw new Error(name); },
  };
  // readSettings uses select().eq().maybeSingle().
  const realFrom = db.from;
  db.from = table => table === 'crm_reactivation_settings' ? { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { enabled: true, activated_at: start } }) } : realFrom(table);
  const old = process.env.JWT_SECRET; process.env.JWT_SECRET = 'test-only'; t.after(() => old === undefined ? delete process.env.JWT_SECRET : process.env.JWT_SECRET = old);
  const result = await runWebinar19({ now: new Date('2026-12-19T09:30:00Z'), db, mailer: async m => { assert.equal(m.from, 'Project Robin <no-reply@project-robin.com>'); return { sent: false, provider_status: 429, provider_code: 'daily_quota_exceeded' }; } });
  assert.equal(result.sent, 0); assert.equal(result.blocked, 'daily_quota_exceeded');
  assert.equal(writes[0].status, 'scheduled'); assert.equal(writes[0].first_attempt_at, null);
});

test('December event sends do not starve the original campaigns collective quota', async () => {
  const db = await database();
  try {
    await enable(db);
    for (let n = 0; n < 8; n++) {
      const email = `event${n}@example.test`, id = await add(db, email);
      const enrollment = await enroll(db, id, email);
      await db.query("update crm_lead_reactivation_messages set status='sent',sent_at=now(),delivery_status='delivered' where enrollment_id=$1", [enrollment]);
    }
    await db.exec("update crm_reactivation_settings set enabled=true,activated_at=now(),starts_on=current_date-365,ends_on=current_date+365 where campaign_id='holanda-inactive-30d-v1'");
    const id = await add(db, 'legacy@example.test', '', { campaign_name: 'General' });
    const enrollment = (await db.query('select enroll_lead_reactivation($1,$2,current_date-60) as id', [id, 'legacy@example.test'])).rows[0].id;
    assert.ok(enrollment);
    const first = (await db.query('select id from crm_lead_reactivation_messages where enrollment_id=$1 and message_number=1', [enrollment])).rows[0].id;
    assert.equal((await db.query('select * from claim_lead_reactivation_message($1,$2)', [first, '{}'])).rows.length, 1);
  } finally { await db.close(); }
});
