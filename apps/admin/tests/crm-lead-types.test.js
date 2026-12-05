const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { PGlite } = require('@electric-sql/pglite');
const { buildSync } = require('esbuild');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');

function setup() {
  const db = memoryDatabase({ crm_leads: [] });
  const filename = require.resolve('../netlify/functions/admin-crm-leads.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const mocks = {
    '../../lib/supabase': { getSupabase: () => ({}) },
    '../../lib/admin-supabase': { getAdminSupabase: () => db },
    '../../lib/auth': { readSessionFromEvent: () => ({ uid: 'actor' }) },
    '../../lib/admin-auth': { findAdminForSession: async () => ({ id: 'actor' }) },
    '../../lib/crm-identity': { syncCrmIdentity: async () => ({ available: false }) },
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), { module, exports: module.exports, console, process: { env: {} }, require: id => mocks[id] || localRequire(id) }, { filename });
  const call = (httpMethod, body) => module.exports.handler({ httpMethod, headers: {}, body: JSON.stringify(body) });
  return { db, call };
}

test('creates Robin JR leads singly or in a group and preserves the category when edited', async () => {
  const { call, db } = setup();
  for (const body of [
    { name: 'Lead junior', leadType: 'Robin JR' },
    { leads: [{ name: 'Lead junior de grupo', leadType: 'Robin JR' }, { name: 'Lead general', leadType: 'General' }] },
  ]) assert.equal((await call('POST', body)).statusCode, 201);
  assert.deepEqual(db.tables.crm_leads.map(lead => lead.lead_type), ['Robin JR', 'Robin JR', 'General']);
  const lead = db.tables.crm_leads[2];
  assert.equal((await call('PATCH', { id: lead.id, patch: { lead_type: 'Robin JR' } })).statusCode, 200);
  const reread = JSON.parse((await call('GET')).body).leads;
  assert.equal(reread.find(row => row.id === lead.id).lead_type, 'Robin JR');
  assert.equal((await call('POST', { name: 'Invalid category', leadType: 'Unknown' })).statusCode, 400);
  assert.equal(db.tables.crm_leads.length, 3);
});

test('the CRM enum migration is repeatable and accepts Robin JR without losing existing categories', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create type public.crm_lead_type as enum ('General','Delft','Llegada','Mentoría','LATAM','ESPECIAL');");
  const sql = readFileSync(path.resolve(__dirname, '../supabase/admin-migrations/202612040001_add_robin_jr_lead_type.sql'), 'utf8');
  await db.exec(sql);
  await db.exec(sql);
  const { rows } = await db.query('select unnest(enum_range(null::public.crm_lead_type))::text as category');
  assert.deepEqual(rows.map(row => row.category), ['General', 'Delft', 'Llegada', 'Mentoría', 'LATAM', 'ESPECIAL', 'Robin JR']);
});

test('the browser API saves and rereads Robin JR as a CRM category', async t => {
  const code = buildSync({ entryPoints: [path.resolve(__dirname, '../src/services/admin-data.ts')], alias: { '@': path.resolve(__dirname, '../src') }, bundle: true, write: false, platform: 'node', format: 'esm' }).outputFiles[0].text;
  const { adminDataClient } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  const { call, db } = setup();
  t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
    const response = await call(options.method || 'GET', options.body ? JSON.parse(options.body) : undefined);
    return new Response(response.body, { status: response.statusCode, headers: { 'Content-Type': 'application/json' } });
  });
  await adminDataClient.createLeads([{ name: 'Alumno junior', leadType: 'Robin JR' }]);
  assert.equal(db.tables.crm_leads[0].lead_type, 'Robin JR');
  const lead = (await adminDataClient.listLeads())[0];
  assert.equal(lead.category, 'Robin JR');
  await adminDataClient.updateLead(lead.id, { category: 'General' });
  await adminDataClient.updateLead(lead.id, { category: 'Robin JR' });
  assert.equal((await adminDataClient.listLeads())[0].category, 'Robin JR');
});
