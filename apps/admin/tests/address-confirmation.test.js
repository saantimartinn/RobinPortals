const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const Module = require('node:module');
const { PGlite } = require('@electric-sql/pglite');
const service = require('../lib/address-confirmation');
const content = require('../lib/address-confirmation-content');
const migration = readFileSync(require.resolve('../../portal/supabase/migrations/202612100001_address_confirmation_requests.sql'), 'utf8');
const campaignMigration = readFileSync(require.resolve('../supabase/admin-migrations/202612100001_address_confirmation_campaigns.sql'), 'utf8');
const reminderMigration = readFileSync(require.resolve('../../portal/supabase/migrations/202612100002_address_confirmation_reminders.sql'), 'utf8');
let databases, deps, ids;
const previousSecret = process.env.JWT_SECRET;

function client(db) {
  return {
    rpc(name, args) { return db.query(`select public.${name}(${Object.keys(args).map((_, i) => `$${i + 1}`).join(',')}) as result`, Object.values(args))
      .then(r => ({ data: r.rows[0].result, error: null })).catch(error => ({ data: null, error })); },
    from(table) {
      const where = [], values = []; let columns = '*', insert, update, conflict, singular = false, ordering = '', range = '';
      const q = {
        select(value = '*') { columns = value; return q; },
        eq(key, value) { values.push(value); where.push(`${key}=$${values.length}`); return q; },
        in(key, list) { where.push(`${key} in (${list.map(value => { values.push(value); return `$${values.length}`; }).join(',')})`); return q; },
        order(key) { ordering = ` order by ${key}`; return q; },
        range(start, end) { range = ` limit ${end - start + 1} offset ${start}`; return q; },
        abortSignal() { return q; },
        maybeSingle() { singular = true; return q; }, single() { singular = true; return q; },
        insert(rows) { insert = Array.isArray(rows) ? rows : [rows]; return q; },
        upsert(rows, options) { insert = rows; conflict = options.onConflict; return q; },
        update(patch) { update = patch; return q; },
        async then(resolve) {
          try {
            let sql;
            if (insert) {
              const keys = Object.keys(insert[0]);
              const tuples = insert.map(row => `(${keys.map(key => { values.push(row[key]); return `$${values.length}`; }).join(',')})`);
              sql = `insert into ${table} (${keys.join(',')}) values ${tuples.join(',')}${conflict ? ` on conflict (${conflict}) do nothing` : ''} returning *`;
            } else if (update) {
              const sets = Object.entries(update).map(([key, value]) => { values.push(value); return `${key}=$${values.length}`; });
              sql = `update ${table} set ${sets.join(',')}${where.length ? ` where ${where.join(' and ')}` : ''} returning *`;
            } else sql = `select ${columns} from ${table}${where.length ? ` where ${where.join(' and ')}` : ''}${ordering}${range}`;
            const result = await db.query(sql, values);
            resolve({ data: JSON.parse(JSON.stringify(singular ? result.rows[0] || null : result.rows)), error: null });
          } catch (error) { resolve({ data: null, error }); }
        },
      };
      return q;
    },
  };
}
test.before(async () => {
  process.env.JWT_SECRET = 'address-confirmation-unit-tests-only';
  databases = { crm: new PGlite(), portal: new PGlite(), robinjr: new PGlite() };
  for (const [name, db] of Object.entries(databases)) {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    if (name === 'crm') {
      await db.exec('create table crm_leads(id uuid primary key,is_test boolean,source_payload jsonb);');
      await db.exec(campaignMigration);
    } else {
      await db.exec(`create table users(id uuid primary key,email text,username text,role text,lead_id text,nombre text,apellidos text,direccion text,contract_data jsonb,updated_at timestamptz default now()); grant select,update on users to service_role;`);
      await db.exec(migration);
      await db.exec(reminderMigration);
    }
  }
  deps = { crm: client(databases.crm), dbs: { portal: client(databases.portal), robinjr: client(databases.robinjr) } };
});
test.beforeEach(async () => {
  await databases.crm.exec('truncate address_confirmation_campaigns,crm_leads');
  for (const db of [databases.portal, databases.robinjr]) await db.exec('truncate users cascade');
  ids = { ana: randomUUID(), luis: randomUUID(), junior: randomUUID() };
  await databases.portal.query(`insert into users(id,email,nombre,direccion) values($1,'ana@example.com','Ana','Calle Original 10, Madrid'),($2,'luis@example.com','Luis','')`, [ids.ana, ids.luis]);
  await databases.robinjr.query(`insert into users(id,email,nombre,direccion) values($1,'junior@example.com','Julia','Avenida Ejemplo 22, Sevilla')`, [ids.junior]);
});
test.after(async () => {
  for (const db of Object.values(databases || {})) await db.close();
  if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret;
});
const prepare = () => service.prepareAddressCampaign({ actor: 'manuel@project-robin.com', ...deps });
async function requests(id, portal = 'portal') {
  return (await databases[portal].query('select * from address_confirmation_requests where campaign_id=$1 order by name', [id])).rows;
}

test('migrations are repeatable, protect addresses from anonymous users and restrict the RPC', async () => {
  assert.equal(migration, readFileSync(require.resolve('../../robinjr/supabase/migrations/202612100001_address_confirmation_requests.sql'), 'utf8'));
  assert.equal(reminderMigration, readFileSync(require.resolve('../../robinjr/supabase/migrations/202612100002_address_confirmation_reminders.sql'), 'utf8'));
  await databases.portal.exec(migration); await databases.crm.exec(campaignMigration);
  await databases.portal.exec(reminderMigration);
  for (const db of [databases.portal, databases.crm]) {
    const table = db === databases.crm ? 'address_confirmation_campaigns' : 'address_confirmation_requests';
    await db.exec('set role anon');
    await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
    await db.exec('reset role');
  }
  await databases.portal.exec('set role authenticated');
  await assert.rejects(databases.portal.query(`select respond_address_confirmation($1,$2,'confirm',null,'')`, [randomUUID(), randomUUID()]), /permission denied/);
  await assert.rejects(databases.portal.query(`select claim_address_confirmation_email($1,$2,now())`, [randomUUID(), randomUUID()]), /permission denied/);
  await assert.rejects(databases.portal.query(`select finish_address_confirmation_email($1,$2,true,'provider',null,now())`, [randomUUID(), randomUUID()]), /permission denied/);
  await databases.portal.exec('reset role');
});

test('preparation enrolls real clients in both portals, includes missing addresses, and never resets responses', async () => {
  await databases.portal.query(`insert into users(id,email,nombre,role,contract_data,lead_id) values($1,'admin@example.com','Admin','admin','{}',null),($2,'fake@example.com','Simulado',null,'{"simulated":true}',null),($3,'crm-test@example.com','Prueba',null,'{}',$4)`, [randomUUID(), randomUUID(), randomUUID(), 'test-lead']);
  await databases.crm.query(`insert into crm_leads values($1,true,'{}')`, ['00000000-0000-4000-8000-000000000001']);
  await databases.portal.exec("update users set lead_id='00000000-0000-4000-8000-000000000001' where nombre='Prueba'");
  const campaign = await prepare(); assert.equal(campaign.total, 3); assert.equal(campaign.missingAddress, 1); assert.equal(campaign.invited, 0); assert.equal(campaign.status, 'draft');
  const [ana] = await requests(campaign.campaignId);
  await service.activateAddressCampaign(campaign.campaignId, deps);
  await service.respondToAddress(service.tokenFor(ana, 'portal'), { action: 'confirm', expected_address: ana.original_address }, deps);
  const again = await prepare(); assert.equal(again.total, 3); assert.equal(again.confirmed, 1); assert.equal(again.campaignId, campaign.campaignId);
});

test('signed links are deterministic, scoped to one request, expiring and revocable', async () => {
  const c = await prepare(); const [r] = await requests(c.campaignId);
  const token = service.tokenFor(r, 'portal'); assert.equal(token, service.tokenFor(r, 'portal'));
  assert(!JSON.stringify(service.readToken(token)).includes(r.original_address));
  await assert.rejects(service.confirmationState(token, deps), /invalid_confirmation_link/); // Draft campaigns cannot collect real responses.
  await service.activateAddressCampaign(c.campaignId, deps);
  assert.equal((await service.confirmationState(token, deps)).request.user_id, ids.ana);
  assert.throws(() => service.readToken(token.slice(0, -6) + 'forged'));
  assert.throws(() => service.readToken(service.tokenFor({ ...r, expires_at: '2000-01-01T00:00:00Z' }, 'portal')), /expired/);
  await databases.portal.query('update address_confirmation_requests set token_nonce=$1 where id=$2', [randomUUID(), r.id]);
  await assert.rejects(service.confirmationState(token, deps), /invalid_confirmation_link/);
});

test('confirmation and correction are atomic, idempotent and only update the intended profile', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps); const [ana] = await requests(c.campaignId); const token = service.tokenFor(ana, 'portal');
  const first = await service.respondToAddress(token, { action: 'confirm', expected_address: ana.original_address }, deps); assert.equal(first.request.status, 'confirmed');
  const update = { action: 'update', expected_address: ana.original_address, address: 'Calle Nueva 20, 28001 Madrid, España' };
  const changed = await service.respondToAddress(token, update, deps); assert.equal(changed.request.status, 'updated');
  const retry = await service.respondToAddress(token, update, deps); assert.equal(retry.request.responded_at, changed.request.responded_at);
  const user = (await databases.portal.query('select direccion from users where id=$1', [ids.ana])).rows[0]; assert.equal(user.direccion, update.address);
  assert.equal((await databases.portal.query('select direccion from users where id=$1', [ids.luis])).rows[0].direccion, '');
  assert.equal(changed.request.original_address, ana.original_address);
});

test('stale forms cannot overwrite a newer address and database failures cannot record a false confirmation', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps); const [r] = await requests(c.campaignId); const token = service.tokenFor(r, 'portal');
  await databases.portal.query('update users set direccion=$1 where id=$2', ['Calle cambiada por el asesor, Madrid', r.user_id]);
  await assert.rejects(service.respondToAddress(token, { action: 'update', expected_address: r.original_address, address: 'Dirección del formulario antiguo' }, deps), /address_changed/);
  assert.equal((await requests(c.campaignId))[0].status, 'pending');
  await databases.portal.exec(`create function fail_address_update() returns trigger language plpgsql as $$begin raise exception 'test_write_failure';end;$$; create trigger fail_address before update on users for each row execute function fail_address_update();`);
  try { await assert.rejects(service.respondToAddress(token, { action: 'update', expected_address: 'Calle cambiada por el asesor, Madrid', address: 'Nueva dirección completa, Sevilla' }, deps), /test_write_failure/); }
  finally { await databases.portal.exec('drop trigger fail_address on users; drop function fail_address_update()'); }
  assert.equal((await requests(c.campaignId))[0].status, 'pending');
});

test('the xxx demo stores responses separately and cannot change Manuel or any real profile', async () => {
  const before = (await databases.portal.query('select id,direccion from users order by id')).rows;
  const demo = await service.createAddressDemo({ actor: 'manuel@project-robin.com', ...deps });
  assert(demo.html.includes('>xxx<')); assert(demo.subject.startsWith('[PRUEBA]'));
  const token = new URL(demo.html.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&')).searchParams.get('token');
  const response = await service.respondToAddress(token, { action: 'update', address: 'Otra dirección de ejemplo, Madrid', expected_address: 'xxx' }, deps);
  assert.equal(response.request.is_test, true); assert.equal(response.request.status, 'updated');
  assert.deepEqual((await databases.portal.query('select id,direccion from users order by id')).rows, before);
  await assert.rejects(service.activateAddressCampaign(demo.campaignId, deps), /invalid_campaign/);
});

test('real invitations use no-reply, individual recipients and stable retry keys without resending successes', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps); const calls = [];
  const options = { ...deps, pause: async () => {}, mailer: async args => { calls.push(args); return { sent: calls.length > 1, id: 'provider-id' }; } };
  const first = await service.sendAddressInvitations(c.campaignId, options); assert.deepEqual(first, { sent: 2, failed: 1, skipped: 0 });
  const retryCalls = []; const retry = await service.sendAddressInvitations(c.campaignId, { ...options, mailer: async args => { retryCalls.push(args); return { sent: true, id: 'retry' }; } });
  assert.deepEqual(retry, { sent: 1, failed: 0, skipped: 2 }); assert.deepEqual(retryCalls[0], calls[0]);
  assert(calls.every(call => call.to.length === 1 && call.from === service.FROM && !call.cc && !call.bcc));
  assert.equal(new Set(calls.map(call => call.idempotencyKey)).size, 3);
});

test('reminders wait a full 48 hours after each successful send and stop separately after confirmation or correction', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps);
  let now = new Date('2026-12-10T15:00:00Z'); const calls = [];
  const options = { ...deps, clock: () => now, pause: async () => {}, mailer: async args => { calls.push(args); return { sent: true, id: `provider-${calls.length}` }; } };
  assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 3);
  now = new Date('2026-12-12T14:59:59Z'); assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 0);
  now = new Date('2026-12-12T15:00:00Z'); assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 3);
  assert(calls.slice(3).every(call => call.subject.startsWith('Recordatorio:') && call.from === service.FROM && call.html.includes('Dejarás de recibir recordatorios')));
  assert.notEqual(calls[0].idempotencyKey, calls[3].idempotencyKey);
  const [ana, luis] = await requests(c.campaignId);
  await service.respondToAddress(service.tokenFor(ana, 'portal'), { action: 'confirm', expected_address: ana.original_address }, deps);
  await service.respondToAddress(service.tokenFor(luis, 'portal'), { action: 'update', expected_address: '', address: 'Calle Nueva 44, Madrid, España' }, deps);
  now = new Date('2026-12-14T15:00:00Z'); assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 1);
  assert.equal(calls.at(-1).to[0], 'junior@example.com');
  const summary = await service.addressCampaignSummary(c.campaignId, deps); assert.equal(summary.remindersSent, 4); assert.equal(summary.pending, 1);
  now = new Date('2026-12-16T14:59:59Z'); assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 0);
  const [jr] = await requests(c.campaignId, 'robinjr');
  await service.respondToAddress(service.tokenFor(jr, 'robinjr'), { action: 'confirm', expected_address: jr.original_address }, deps);
  now = new Date('2026-12-16T15:00:00Z'); assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 0);
  assert.equal((await service.addressCampaignSummary(c.campaignId, deps)).nextReminderAt, null);
});

test('concurrent workers claim each delivery once, retries keep their key, and leased emails recover after worker failure', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps);
  const calls = []; let now = new Date('2026-12-10T15:00:00Z');
  const options = { ...deps, clock: () => now, pause: async () => {}, mailer: async args => { calls.push(args); return { sent: true, id: 'provider' }; } };
  await Promise.all([service.sendAddressInvitations(c.campaignId, options), service.sendAddressInvitations(c.campaignId, options)]);
  assert.equal(calls.length, 3); assert.equal(new Set(calls.map(c => c.idempotencyKey)).size, 3);
  now = new Date('2026-12-12T15:00:00Z');
  const retryCalls = []; let failed = false;
  const retryOptions = { ...options, mailer: async args => { retryCalls.push(args); if (!failed) { failed = true; return { sent: false }; } return { sent: true, id: 'provider' }; } };
  assert.equal((await service.sendAddressInvitations(c.campaignId, retryOptions)).failed, 1);
  assert.equal((await service.sendAddressInvitations(c.campaignId, retryOptions)).sent, 1);
  assert.deepEqual(retryCalls[0], retryCalls.at(-1));
  now = new Date('2026-12-14T15:00:00Z'); const [r] = await requests(c.campaignId);
  const lease = await deps.dbs.portal.rpc('claim_address_confirmation_email', { p_request_id: r.id, p_claim_id: randomUUID(), p_now: now.toISOString() }); assert(lease.data);
  assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 2);
  now = new Date('2026-12-14T15:02:01Z'); assert.equal((await service.sendAddressInvitations(c.campaignId, options)).sent, 1);
});

test('a response during a batch prevents a stale pending snapshot from sending another email', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps); const [ana, luis] = await requests(c.campaignId); const calls = [];
  await service.sendAddressInvitations(c.campaignId, { ...deps, pause: async () => {}, mailer: async args => {
    calls.push(args);
    if (args.to[0] === ana.email) await service.respondToAddress(service.tokenFor(luis, 'portal'), { action: 'update', expected_address: '', address: 'Calle del Fin de Semana 25, Madrid' }, deps);
    return { sent: true, id: 'provider' };
  } });
  assert.equal(calls.length, 2); assert(!calls.some(call => call.to[0] === luis.email));
});

test('a response immediately after claiming a delivery cancels that email before calling the provider', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps); const [ana] = await requests(c.campaignId); const calls = [];
  const portal = { ...deps.dbs.portal, rpc: async (name, args) => {
    const result = await deps.dbs.portal.rpc(name, args);
    if (name === 'claim_address_confirmation_email' && args.p_request_id === ana.id && result.data) {
      await service.respondToAddress(service.tokenFor(ana, 'portal'), { action: 'confirm', expected_address: ana.original_address }, deps);
    }
    return result;
  } };
  await service.sendAddressInvitations(c.campaignId, { ...deps, dbs: { ...deps.dbs, portal }, pause: async () => {}, mailer: async args => { calls.push(args); return { sent: true, id: 'provider' }; } });
  assert.equal(calls.length, 2); assert(!calls.some(call => call.to[0] === ana.email));
  const saved = (await requests(c.campaignId))[0]; assert.equal(saved.email_send_count, 0); assert.equal(saved.email_claim_id, null);
});

test('the scheduler only dispatches due real active campaigns, and long-running campaigns renew expired links', async () => {
  const c = await prepare(); const demo = await service.createAddressDemo({ actor: 'manuel@project-robin.com', ...deps }); const queued = [];
  let now = new Date('2026-12-10T15:00:00Z'); const dispatch = async (url, input) => { queued.push(input); assert.equal(service.readWorkerToken(input.headers.authorization.slice(7)), c.campaignId); return { status: 202 }; };
  assert.deepEqual(await service.queueAddressReminders({ ...deps, now, dispatch }), []);
  await service.activateAddressCampaign(c.campaignId, deps);
  assert.deepEqual(await service.queueAddressReminders({ ...deps, now, dispatch }), [c.campaignId]);
  const options = { ...deps, pause: async () => {}, clock: () => now, mailer: async () => ({ sent: true, id: 'provider' }) };
  await service.sendAddressInvitations(c.campaignId, options);
  now = new Date('2026-12-11T15:00:00Z'); assert.deepEqual(await service.queueAddressReminders({ ...deps, now, dispatch }), []);
  now = new Date('2027-04-10T15:00:00Z'); const sent = [];
  await service.sendAddressInvitations(c.campaignId, { ...options, mailer: async email => { sent.push(email); return { sent: true, id: 'provider' }; } });
  assert.equal(sent.length, 3);
  for (const portal of ['portal', 'robinjr']) for (const r of await requests(c.campaignId, portal)) {
    assert(Date.parse(r.expires_at) > now.getTime()); assert(service.readToken(service.tokenFor(r, portal)));
  }
  assert.equal((await requests(demo.campaignId))[0].invited_at, null);
  await deps.crm.from('address_confirmation_campaigns').update({ status: 'completed' }).eq('id', c.campaignId);
  assert.deepEqual(await service.queueAddressReminders({ ...deps, now: new Date('2027-04-20T15:00:00Z'), dispatch }), []);
  assert.equal(queued.length, 1);
});

test('daily summaries show confirmations and pending clients and stop after the final all-complete email', async () => {
  const c = await prepare(); await service.activateAddressCampaign(c.campaignId, deps); const calls = [];
  const mailer = async args => { calls.push(args); return { sent: true, id: 'report' }; };
  const first = await service.sendAddressReports({ ...deps, mailer }); assert.equal(first[0].pending, 3); assert.equal(first[0].complete, false);
  for (const [portal, db] of Object.entries(databases).filter(([name]) => name !== 'crm')) {
    for (const r of await requests(c.campaignId, portal)) await service.respondToAddress(service.tokenFor(r, portal), { action: r.original_address ? 'confirm' : 'update', expected_address: r.original_address, address: 'Calle de Ejemplo 30, Madrid, España' }, deps);
  }
  const final = await service.sendAddressReports({ ...deps, mailer }); assert.equal(final[0].complete, true); assert.equal(final[0].confirmed, 3);
  assert.equal((await service.addressCampaignSummary(c.campaignId, deps)).status, 'completed');
  assert.deepEqual(await service.sendAddressReports({ ...deps, mailer }), []); assert.equal(calls.length, 2);
  assert(calls.every(call => call.to[0] === 'manuel@project-robin.com' && call.from === service.FROM));
  assert(!calls[0].html.includes('Calle Original 10')); assert(calls[0].html.includes('Ana')); assert(calls[1].html.includes('último resumen'));
});

test('email and forms escape addresses, offer both choices, support missing addresses and contain no JavaScript', async () => {
  const demo = await service.createAddressDemo({ actor: 'manuel@project-robin.com', ...deps });
  const token = new URL(demo.html.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&')).searchParams.get('token');
  const state = await service.confirmationState(token, deps);
  const malicious = { ...state.request, original_address: '<img src=x onerror=alert(1)>', name: '<script>bad</script>' };
  const email = content.renderAddressEmail(malicious, token); assert(!email.html.includes('<img')); assert(email.html.includes('&lt;img'));
  assert(email.html.includes('Sí, es mi dirección')); assert(email.html.includes('No, quiero corregirla')); assert(!email.html.includes('<script>'));
  const edit = content.renderAddressPage(state, { choice: 'edit' }); assert(edit.includes('<textarea')); assert(edit.includes('method="POST"')); assert(!edit.includes('<script>'));
  const missing = content.renderAddressEmail({ ...state.request, original_address: '' }, token); assert(missing.html.includes('Añadir mi dirección')); assert(!missing.html.includes('Sí, es mi dirección'));
});

function handlerWithService(overrides) {
  const path = require.resolve('../netlify/functions/address-confirmation'); const original = Module._load;
  try { Module._load = function (request, parent, main) { if (parent?.filename === path && request === '../../lib/address-confirmation') return overrides; return original.call(this, request, parent, main); }; delete require.cache[path]; return require(path).handler; }
  finally { Module._load = original; }
}
test('GET requests from email scanners never write, while explicit POST saves the response', async () => {
  const demo = await service.createAddressDemo({ actor: 'manuel@project-robin.com', ...deps });
  const token = new URL(demo.html.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&')).searchParams.get('token'); let writes = 0;
  const handler = handlerWithService({ confirmationState: t => service.confirmationState(t, deps), respondToAddress: (t, input) => { writes++; return service.respondToAddress(t, input, deps); } });
  const get = await handler({ httpMethod: 'GET', queryStringParameters: { token, choice: 'confirm' } }); assert.equal(get.statusCode, 200); assert.equal(writes, 0); assert.equal(get.headers['cache-control'], 'no-store');
  const body = new URLSearchParams({ token, action: 'confirm', expected_address: 'xxx' }).toString();
  const foreign = await handler({ httpMethod: 'POST', headers: { origin: 'https://unrelated.example', host: 'project-robin.com' }, body });
  assert.equal(foreign.statusCode, 403); assert.equal(writes, 0);
  const post = await handler({ httpMethod: 'POST', headers: { origin: 'https://project-robin.com', host: 'project-robin.com' }, body });
  assert.equal(post.statusCode, 303); assert.equal(writes, 1); assert.equal((await service.confirmationState(token, deps)).request.status, 'confirmed');
});

test('08:00 Madrid keeps the same local time through summer and winter', () => {
  for (const time of ['2026-01-09T07:00:00Z','2026-07-04T06:00:00Z','2026-03-29T06:00:00Z','2026-10-25T07:00:00Z']) assert(service.isMadridEight(new Date(time)), time);
  for (const time of ['2026-01-09T06:00:00Z','2026-07-04T07:00:00Z']) assert.equal(service.isMadridEight(new Date(time)), false);
});
