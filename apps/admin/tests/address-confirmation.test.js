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
  await databases.portal.exec(migration); await databases.crm.exec(campaignMigration);
  for (const db of [databases.portal, databases.crm]) {
    const table = db === databases.crm ? 'address_confirmation_campaigns' : 'address_confirmation_requests';
    await db.exec('set role anon');
    await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
    await db.exec('reset role');
  }
  await databases.portal.exec('set role authenticated');
  await assert.rejects(databases.portal.query(`select respond_address_confirmation($1,$2,'confirm',null,'')`, [randomUUID(), randomUUID()]), /permission denied/);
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
