const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { randomUUID } = require('node:crypto');
const { runReactivation } = require('../lib/lead-reactivation');
const { CAMPAIGN_ID } = require('../lib/lead-reactivation-content');
const { WEBINAR_ID, campaignExclusion, renderCommercialMessage } = require('../lib/commercial-campaigns');
const { syncWebinarEmailLog } = require('../lib/webinar-email-log');

const migration = readFileSync(require.resolve('../supabase/admin-migrations/202611240001_create_lead_reactivation.sql'), 'utf8');
const campaignsMigration = readFileSync(require.resolve('../supabase/admin-migrations/202612010003_commercial_campaigns.sql'), 'utf8');
const lifecycleMigration = readFileSync(require.resolve('../supabase/admin-migrations/202612010004_fix_commercial_lifecycle_enum.sql'), 'utf8');
async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create type crm_lead_lifecycle as enum ('LOST 25-26','LOST','26-27','INSIDE','28-29','27-28','año que viene','25-26');
    create table crm_leads(id uuid primary key default gen_random_uuid(), name text, email text, source_payload jsonb default '{}', crm_stage text default 'Por contactar', owner_names text[] default '{}', contact_at timestamptz, inside_at timestamptz, lifecycle crm_lead_lifecycle, source_created_at timestamptz default now() - interval '60 days', created_at timestamptz default now(), is_test boolean default false, campaign_notion_urls text[] default '{}');
    create table crm_lead_calls(id uuid default gen_random_uuid(), lead_id uuid);
  `);
  await db.exec(migration);
  await db.exec(campaignsMigration);
  await db.exec(lifecycleMigration);
  await db.exec("update crm_reactivation_settings set starts_on=current_date-365,ends_on=current_date+365");
  return db;
}

// Thin test adapter: production uses the existing Supabase service-role client.
function client(db) {
  return {
    rpc(name, args) {
      const values = Object.values(args);
      return db.query(`select * from public.${name}(${values.map((_, i) => '$' + (i + 1)).join(',')})`, values).then(result => ({ data: ['enroll_lead_reactivation','enroll_commercial_lead'].includes(name) ? result.rows[0][name] : result.rows, error: null }));
    },
    from(table) {
      const where = []; const values = []; let columns = '*'; let updates; let order = ''; let limit = ''; let singular = false;
      const q = {
        select(value) { columns = value; return q; },
        eq(column, value) { values.push(value); where.push(`${column} = $${values.length}`); return q; },
        update(value) { updates = value; return q; },
        order(column) { order = ` order by ${column}`; return q; },
        range(start, end) { limit = ` limit ${end - start + 1} offset ${start}`; return q; },
        limit(value) { limit = ` limit ${value}`; return q; },
        single() { singular = true; return q; }, maybeSingle() { singular = true; return q; },
        async then(resolve, reject) {
          try {
            let sql;
            if (updates) {
              const sets = Object.entries(updates).map(([key, value]) => { values.push(value); return `${key} = $${values.length}`; });
              sql = `update ${table} set ${sets.join(',')} ${where.length ? 'where ' + where.join(' and ') : ''} returning *`;
            } else sql = `select ${columns} from ${table}${where.length ? ' where ' + where.join(' and ') : ''}${order}${limit}`;
            const result = await db.query(sql, values);
            const data = JSON.parse(JSON.stringify(singular ? result.rows[0] || null : result.rows));
            resolve({ data, error: null });
          } catch (error) { if (reject) reject(error); else throw error; }
        },
      };
      return q;
    },
  };
}

async function lead(db, suffix, extra = {}) {
  const id = randomUUID();
  await db.query(`insert into crm_leads(id,name,email,source_payload) values($1,$2,$3,$4)`, [id, 'María ' + suffix, `${suffix}@example.org`, { source: 'meta', campaign_name: 'Campaña continua Candela', ...extra }]);
  return id;
}
async function enable(db) { await db.exec(`update crm_reactivation_settings set enabled = true, activated_at = now()`); }
async function enroll(db, id, email) { return (await db.query(`select enroll_lead_reactivation($1,$2,current_date - 60) as id`, [id, email])).rows[0].id; }

test('SQL migration is repeatable, starts disabled, deduplicates lead/email and protects all tables and RPCs', async () => {
  const db = await database();
  try {
    await db.exec(migration);
    await db.exec(campaignsMigration);
    await db.exec(lifecycleMigration);
    await db.exec("update crm_reactivation_settings set starts_on=current_date-365,ends_on=current_date+365");
    const id = await lead(db, 'one');
    assert.equal(await enroll(db, id, 'one@example.org'), null);
    await enable(db);
    const enrollment = await enroll(db, id, 'one@example.org'); assert.ok(enrollment);
    assert.equal(await enroll(db, id, 'ONE@example.org'), null);
    const duplicate = await lead(db, 'duplicate'); await db.query('update crm_leads set email=$1 where id=$2', ['one@example.org', duplicate]);
    assert.equal(await enroll(db, duplicate, 'one@example.org'), null);
    assert.equal((await db.query('select count(*)::int as n from crm_lead_reactivation_messages')).rows[0].n, 8);
    const pieces = (await db.query(`select message_number, to_char(scheduled_at at time zone 'Europe/Madrid','YYYY-MM-DD"T"HH24:MI:SS') as local from crm_lead_reactivation_messages order by message_number`)).rows;
    const dates = pieces.map(row => new Date(row.local + 'Z').getTime());
    assert.deepEqual(dates.map(date => (date - dates[0]) / 86400000), [0, 14, 30, 51, 75, 99, 124, 150]);
    for (const row of pieces) assert.match(String(row.local), /20:00:00/);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from crm_lead_reactivations'), /permission denied/);
    await assert.rejects(db.query('select stop_lead_reactivation($1,$2)', [enrollment, 'unsafe']), /permission denied/);
    await db.exec('reset role');
  } finally { await db.close(); }
});

test('commercial eligibility accepts null and active enum values while blocking lost and inside leads', async () => {
  const db = await database();
  try {
    const id = await lead(db, 'enum');
    for (const lifecycle of [null, '26-27', 'LOST', 'LOST 25-26', 'INSIDE']) {
      await db.query('update crm_leads set lifecycle=$1 where id=$2', [lifecycle, id]);
      const { rows } = await db.query('select commercial_lead_block($1,$2,$3) as reason', ['enum@example.org', id, CAMPAIGN_ID]);
      assert.equal(rows[0].reason, lifecycle?.match(/^(LOST|INSIDE)/) ? 'closed_or_contacted' : null);
    }
  } finally { await db.close(); }
});

test('explicit dispatch works outside the window without bypassing daily quota or duplicating a send', async () => {
  const db = await database();
  const saved = { RESEND_API_KEY: process.env.RESEND_API_KEY, RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET, JWT_SECRET: process.env.JWT_SECRET };
  Object.assign(process.env, { RESEND_API_KEY: 'fake', RESEND_WEBHOOK_SECRET: 'fake', JWT_SECRET: 'test-secret' });
  try {
    await enable(db);
    await db.query('update crm_reactivation_settings set daily_limit=1 where campaign_id=$1', [CAMPAIGN_ID]);
    await lead(db, 'manual-one'); await lead(db, 'manual-two');
    const now = new Date(Date.now() - 2 * 86400000); now.setUTCHours(22, 30, 0, 0);
    const payloads = [];
    const options = { now, db: client(db), calendar: async () => [], readToken: async () => 'fake', reply: async () => false, mailer: async payload => { payloads.push(payload); return { sent: true, id: 'manual-provider' }; } };
    assert.equal((await runReactivation(options)).enrolled, 0);
    assert.equal((await runReactivation({ ...options, runNow: true })).sent, 1);
    assert.equal((await runReactivation({ ...options, runNow: true })).sent, 0);
    assert.equal(payloads.length, 1);
    assert.equal((await db.query("select count(*)::int as n from crm_lead_reactivation_messages where status='sent'")).rows[0].n, 1);
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.close();
  }
});

test('durable claims permit only one worker, preserve the payload and stop uncertain retries before provider idempotency expires', async () => {
  const db = await database();
  try {
    await enable(db); const id = await lead(db, 'claims'); const enrollment = await enroll(db, id, 'claims@example.org');
    const messages = (await db.query('select * from crm_lead_reactivation_messages where enrollment_id=$1 order by message_number', [enrollment])).rows;
    const claim = payload => db.query('select * from claim_lead_reactivation_message($1,$2)', [messages[0].id, payload]);
    const results = await Promise.all([claim({ html: 'original' }), claim({ html: 'changed' })]);
    assert.equal(results.flatMap(result => result.rows).length, 1);
    assert.equal((await db.query('select * from claim_lead_reactivation_message($1,$2)', [messages[1].id, {}])).rows.length, 0, 'message 2 cannot precede message 1');
    await db.query(`update crm_lead_reactivation_messages set claimed_until=now()-interval '1 minute' where id=$1`, [messages[0].id]);
    const retried = await claim({ html: 'different' }); assert.deepEqual(retried.rows[0].payload, { html: 'original' });
    await db.query(`update crm_lead_reactivation_messages set claimed_until=null, first_attempt_at=now()-interval '24 hours' where id=$1`, [messages[0].id]);
    assert.equal((await claim({})).rows.length, 0);
    assert.equal((await db.query('select status from crm_lead_reactivation_messages where id=$1', [messages[0].id])).rows[0].status, 'review');
    await db.query(`update crm_lead_reactivation_messages set status='sent',delivery_status='delivered',sent_at=now() where id=$1`, [messages[0].id]);
    assert.equal((await db.query('select * from claim_lead_reactivation_message($1,$2)', [messages[1].id, {}])).rows.length, 0, 'downtime must not compress the fourteen-day interval');
    await db.query(`update crm_lead_reactivation_messages set sent_at=now()-interval '15 days' where id=$1`, [messages[0].id]);
    assert.equal((await db.query('select * from claim_lead_reactivation_message($1,$2)', [messages[1].id, {}])).rows.length, 1);
  } finally { await db.close(); }
});

test('bookings move the same record, preserve acquisition and cancel future pieces; opted-out addresses cannot reenrol', async () => {
  const db = await database();
  try {
    await enable(db); const id = await lead(db, 'booking'); const enrollment = await enroll(db, id, 'booking@example.org');
    const original = (await db.query('select * from crm_leads where id=$1', [id])).rows[0];
    await db.query('select reactivate_lead_booking($1,$2)', [enrollment, { event_id: 'calendar-1', received_at: new Date().toISOString() }]);
    const updated = (await db.query('select * from crm_leads where id=$1', [id])).rows[0];
    assert.equal(updated.id, original.id); assert.equal(updated.source_created_at.getTime(), original.source_created_at.getTime());
    assert.equal(updated.source_payload.campaign_name, original.source_payload.campaign_name); assert.equal(updated.source_payload.source, 'meta');
    assert.equal(updated.source_payload.retargeting_reservation.event_id, 'calendar-1');
    assert.equal((await db.query('select count(*)::int as n from crm_leads')).rows[0].n, 1);
    assert.equal((await db.query(`select count(*)::int as n from crm_lead_reactivation_messages where status='cancelled'`)).rows[0].n, 8);
    await db.query('select suppress_reactivation_email($1,$2)', ['booking@example.org', 'unsubscribe']);
    await db.query('select suppress_reactivation_email($1,$2)', ['BOOKING@example.org', 'unsubscribe']);
    assert.equal((await db.query('select count(*)::int as n from crm_email_suppressions')).rows[0].n, 1);
    assert.equal(await enroll(db, id, 'booking@example.org'), null);
  } finally { await db.close(); }
});

test('delivery-before-API-response is recorded by message ID; a late delivered event cannot undo a bounce', async () => {
  const db = await database();
  try {
    await enable(db); const id = await lead(db, 'delivery'); const enrollment = await enroll(db, id, 'delivery@example.org');
    const message = (await db.query('select id from crm_lead_reactivation_messages where enrollment_id=$1 order by message_number limit 1', [enrollment])).rows[0];
    await db.query('select record_reactivation_email_event($1,$2,$3,$4)', [message.id, 'provider-id', 'delivered', 'other@example.org']);
    assert.equal((await db.query('select provider_message_id from crm_lead_reactivation_messages where id=$1', [message.id])).rows[0].provider_message_id, null);
    for (const status of ['delivered', 'bounced', 'delivered']) await db.query('select record_reactivation_email_event($1,$2,$3,$4)', [message.id, 'provider-id', status, 'delivery@example.org']);
    assert.equal((await db.query('select delivery_status from crm_lead_reactivation_messages where id=$1', [message.id])).rows[0].delivery_status, 'bounced');
    assert.equal((await db.query('select stop_reason from crm_lead_reactivations where id=$1', [enrollment])).rows[0].stop_reason, 'bounced');
  } finally { await db.close(); }
});

test('a calendar booking, reply or human contact stops the worker before mail; unavailable Gmail never allows any sends', async () => {
  const db = await database(); const previous = { key: process.env.RESEND_API_KEY, webhook: process.env.RESEND_WEBHOOK_SECRET, jwt: process.env.JWT_SECRET };
  Object.assign(process.env, { RESEND_API_KEY: 'fake-key', RESEND_WEBHOOK_SECRET: 'fake-signing-key', JWT_SECRET: 'test-secret' });
  try {
    await enable(db);
    const booked = await lead(db, 'booked'), answered = await lead(db, 'answered'), contacted = await lead(db, 'contacted'), waiting = await lead(db, 'waiting');
    for (const [id, email] of [[booked, 'booked'], [answered, 'answered'], [contacted, 'contacted'], [waiting, 'waiting']]) await enroll(db, id, email + '@example.org');
    await db.query('insert into crm_lead_calls(lead_id) values($1)', [contacted]);
    const dbClient = client(db);
    const calendar = async () => [{ eventId: 'actual-calendar-booking', start: new Date(Date.now() + 86400000).toISOString(), emails: ['BOOKED@example.org'] }];
    const none = async () => { throw new Error('mailer_must_not_run'); };
    const first = await runReactivation({ db: dbClient, calendar, readToken: async () => { const error = new Error('missing'); error.code = 'gmail_read_scope_missing'; throw error; }, mailer: none });
    assert.equal(first.sent, 0); assert.equal(first.booked, 1); assert.equal(first.blocked, 'gmail_read_scope_missing');
    const outsideTurn = new Date(Date.now() - 2 * 86400000); outsideTurn.setUTCHours(0, 5, 0, 0);
    const result = await runReactivation({ db: dbClient, now: outsideTurn, calendar, readToken: async () => 'fake', reply: async ({ email }) => email === 'answered@example.org', mailer: none });
    assert.equal(result.sent, 0);
    const statuses = (await db.query('select email,status,stop_reason from crm_lead_reactivations order by email')).rows;
    assert.equal(statuses.find(row => row.email === 'answered@example.org').stop_reason, 'email_contact');
    assert.equal(statuses.find(row => row.email === 'contacted@example.org').stop_reason, 'human_contact');
    assert.equal(statuses.find(row => row.email === 'waiting@example.org').status, 'active');
  } finally {
    for (const [key, value] of Object.entries({ RESEND_API_KEY: previous.key, RESEND_WEBHOOK_SECRET: previous.webhook, JWT_SECRET: previous.jwt })) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.close();
  }
});

test('the complete worker sends at most one first piece per canonical email and never increases the CRM lead count', async () => {
  const db = await database(); const saved = { RESEND_API_KEY: process.env.RESEND_API_KEY, RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET, JWT_SECRET: process.env.JWT_SECRET };
  Object.assign(process.env, { RESEND_API_KEY: 'fake', RESEND_WEBHOOK_SECRET: 'fake', JWT_SECRET: 'test-secret' });
  try {
    await enable(db); await lead(db, 'eligible'); const approved = await lead(db, 'ambiguous', { campaign_name: 'Unconfirmed' });
    await db.query('update crm_reactivation_settings set confirmed_holanda_lead_ids=$1', [[approved]]);
    const duplicate = await lead(db, 'duplicate'); await db.query(`update crm_leads set email='eligible@example.org' where id=$1`, [duplicate]);
    const messages = [];
    // The database clock is real; choose a past Madrid 20:00 so SQL due checks
    // remain independent of the timezone/time at which CI runs this test.
    const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    const now = new Date(day + 'T19:00:00Z');
    // Adapt the UTC offset for summer without changing the actual scheduler rule.
    const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }).format(now);
    if (hour === '21') now.setUTCHours(18);
    const options = { now, db: client(db), calendar: async () => [], readToken: async () => 'fake', reply: async () => false, mailer: async payload => { messages.push(payload); return { sent: true, id: 'provider-1' }; } };
    const first = await runReactivation(options); const second = await runReactivation(options);
    assert.equal(first.sent, 2, JSON.stringify(first)); assert.equal(second.sent, 0); assert.equal(messages.length, 2);
    assert.equal(messages[0].from, 'Project Robin <no-reply@project-robin.com>'); assert.equal(messages[0].reply_to, 'hello@project-robin.com');
    assert.match(messages[0].idempotencyKey, new RegExp(`^${CAMPAIGN_ID}/.+/1$`));
    assert.equal(messages[0].tags[0].value, CAMPAIGN_ID);
    assert.equal((await db.query('select count(*)::int as n from crm_leads')).rows[0].n, 3);
    assert.equal((await db.query(`select count(*)::int as n from crm_lead_reactivation_messages where sent_at is not null`)).rows[0].n, 2);
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } await db.close(); }
});

test('the webinar schedules eight pieces per batch, finishes by 14 January and never creates CRM leads', async () => {
  const db = await database();
  try {
    const audience = [0,1,2].map(batch => ({ email: `web-${batch}@example.org`, name: 'Ana', batch, course: '1º de Bachillerato', source_row: batch+3 }));
    await db.query(`update crm_reactivation_settings set enabled=true,activated_at=now(),starts_on='2026-12-01',ends_on='2027-01-14',audience=$1 where campaign_id=$2`, [JSON.stringify(audience),WEBINAR_ID]);
    for (const person of audience) {
      const start = `2026-12-0${person.batch+1}`;
      const result = await db.query('select enroll_commercial_lead($1,null,$2,$3,$4) as id',[WEBINAR_ID,person.email,start,JSON.stringify(person)]);
      assert.ok(result.rows[0].id);
    }
    const history=(await db.query(`select e.email,m.message_number,to_char(m.scheduled_at at time zone 'Europe/Madrid','YYYY-MM-DD HH24:MI') as local from crm_lead_reactivation_messages m join crm_lead_reactivations e on e.id=m.enrollment_id order by e.email,m.message_number`)).rows;
    assert.equal(history.length,24);
    for (let batch=0;batch<3;batch++) {
      const pieces=history.filter(row=>row.email===`web-${batch}@example.org`);
      assert.equal(pieces[0].local,`2026-12-0${batch+1} 20:00`);
      assert.equal(pieces[7].local,`2027-01-${12+batch} 20:00`);
    }
    assert.equal((await db.query('select count(*)::int as n from crm_leads')).rows[0].n,0);
    const preview=renderCommercialMessage({ name:'Ana',email:'lead@example.org',source_payload:{course:'1º de Bachillerato'} },8,{campaignId:WEBINAR_ID,test:true,unsubscribeUrl:'https://example.org/test'});
    assert.equal(preview.to,'manuel.ib.palencia@gmail.com');
    assert.match(preview.html,/robin-junior-retarwebinar21-11/);
    assert.doesNotMatch(preview.html,/Mañana|mañana/);
    assert.doesNotMatch(preview.html,/\{\{/);
  } finally { await db.close(); }
});

test('webinar sheet controls stop sends and logging preserves the count formulas and manual dropdowns', async () => {
  const db = await database();
  const saved = { RESEND_API_KEY: process.env.RESEND_API_KEY, RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET, JWT_SECRET: process.env.JWT_SECRET };
  Object.assign(process.env, { RESEND_API_KEY: 'fake', RESEND_WEBHOOK_SECRET: 'fake', JWT_SECRET: 'test-secret' });
  try {
    const audience = ['baja', 'pausa', 'respondio', 'reservo', 'ready'].map((name, index) => ({ name, email: `${name}@example.org`, batch: 0, source_row: index + 3 }));
    await enable(db);
    await db.query('update crm_reactivation_settings set audience=$1 where campaign_id=$2', [JSON.stringify(audience), WEBINAR_ID]);
    await db.query('select enroll_commercial_lead($1,null,$2,current_date-2,$3)', [WEBINAR_ID, 'pausa@example.org', JSON.stringify(audience[1])]);
    const now = new Date(new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10) + 'T19:00:00Z');
    if (new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }).format(now) === '21') now.setUTCHours(18);
    const sent = [];
    const options = { now, db: client(db), campaignId: WEBINAR_ID, calendar: async () => [], readToken: async () => 'fake', reply: async () => false, mailer: async payload => { sent.push(payload.to); return { sent: true, id: 'provider-sheet-test' }; } };
    const blocked = await runReactivation({ ...options, sheetControls: async () => { throw Error('unavailable'); } });
    assert.equal(blocked.blocked, 'webinar_sheet_unavailable');
    const result = await runReactivation({ ...options, sheetControls: async () => new Map(audience.map(person => [person.email, person.name === 'ready' ? '' : person.name.toUpperCase()])) });
    assert.equal(result.sent, 1);
    assert.deepEqual(sent, ['ready@example.org']);
    assert.equal((await db.query("select stop_reason from crm_lead_reactivations where email='pausa@example.org'")).rows[0].stop_reason, 'sheet_pausa');
    assert.equal((await db.query("select reason from crm_email_suppressions where email='baja@example.org'")).rows[0].reason, 'unsubscribe');
    await db.exec("update crm_lead_reactivation_messages set delivery_status='delivered' where sent_at is not null");
    let update;
    await syncWebinarEmailLog(client(db), { accessToken: 'fake', request: async (_, options) => { update = JSON.parse(options.body); return { ok: true }; } });
    assert.ok(update.data.every(item => item.range.startsWith("'POSTWEBINAR_EMAIL_LOG'!")), 'audience formulas and manual state cells remain untouched');
    const entry = update.data.find(item => item.values[0][1] === 'ready@example.org').values[0];
    assert.equal(entry[5], 'SENT', 'the existing COUNTIFS formula can count accepted sends');
    assert.equal(entry[9], 'delivered');
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.close();
  }
});

test('webinar priority and existing contact history prevent overlap across campaigns and duplicate CRM records', async () => {
  const db=await database();
  try {
    await enable(db);const id=await lead(db,'priority',{campaign_name:'Unknown'});
    const person={email:'priority@example.org',batch:0};
    await db.query('update crm_reactivation_settings set audience=$1 where campaign_id=$2',[JSON.stringify([person]),WEBINAR_ID]);
    assert.equal(await enroll(db,id,person.email),null);
    assert.equal(campaignExclusion({email:person.email},CAMPAIGN_ID,new Date(),new Set([person.email])),'webinar_priority');
    const first=(await db.query('select enroll_commercial_lead($1,$2,$3,current_date-2,$4) as id',[WEBINAR_ID,id,person.email,JSON.stringify(person)])).rows[0].id;
    assert.ok(first);
    await db.query("update crm_lead_reactivations set status='completed' where id=$1",[first]);
    assert.equal(await enroll(db,id,person.email),null);
    const duplicate=await lead(db,'duplicate-priority');await db.query("update crm_leads set email=$1,crm_stage='Contactado' where id=$2",[person.email,duplicate]);
    assert.equal((await db.query('select commercial_lead_block($1,$2,$3) as reason',[person.email,id,WEBINAR_ID])).rows[0].reason,'closed_or_contacted');
  } finally { await db.close(); }
});

test('quota claims enforce each campaign limit and a combined 90-mail daily ceiling', async () => {
  const db=await database();
  try {
    await enable(db);const id=await lead(db,'quota');const enrollment=await enroll(db,id,'quota@example.org');
    const pending=(await db.query('select id from crm_lead_reactivation_messages where enrollment_id=$1 order by message_number limit 1',[enrollment])).rows[0].id;
    for(let n=0;n<90;n++){
      const campaign=n<30?CAMPAIGN_ID:WEBINAR_ID;
      const e=(await db.query('insert into crm_lead_reactivations(campaign_id,email) values($1,$2) returning id',[campaign,`sent-${n}@example.org`])).rows[0].id;
      await db.query("insert into crm_lead_reactivation_messages(enrollment_id,message_number,template,scheduled_at,status,sent_at,delivery_status) values($1,1,'test',now(),'sent',now(),'delivered')",[e]);
    }
    const claim=()=>db.query('select * from claim_lead_reactivation_message($1,$2)',[pending,JSON.stringify({html:'test'})]);
    assert.equal((await claim()).rows.length,0);
    await db.exec('update crm_reactivation_settings set daily_limit=90');
    assert.equal((await claim()).rows.length,0,'combined limit still blocks even with room in the campaign');
    await db.exec("update crm_lead_reactivation_messages set status='scheduled',sent_at=null where id=(select id from crm_lead_reactivation_messages where sent_at is not null limit 1)");
    assert.equal((await claim()).rows.length,1);
  } finally { await db.close(); }
});
