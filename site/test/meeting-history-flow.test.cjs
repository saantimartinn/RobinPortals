const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { memoryDatabase } = require('../../dev/fixtures/collaboration-db.cjs');
const { matchStudent } = require('../../packages/meeting-history/service.cjs');

const advisor = { id: '00000000-0000-4000-8000-000000000001', email: 'advisor@example.test', role: 'admin', nombre: 'Asesor' };
const student = { id: '00000000-0000-4000-8000-000000000002', nombre: 'Ana', apellidos: 'García', lead_id: '2026', assigned_to: advisor.email, role: 'client' };
const transcriptId = '00000000-0000-4000-8000-000000000003';
const lease = '00000000-0000-4000-8000-000000000004';

function load(file, mocks) {
  const filename = resolve(__dirname, '../..', file), localRequire = createRequire(filename), module = { exports: {} };
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    module, exports: module.exports, require: id => mocks[id] || localRequire(id), console, process, Date, Map, Set,
  }, { filename });
  return module.exports;
}

for (const portal of ['portal', 'robinjr']) test(`${portal}: una transcripción completa se conserva una vez y llega al historial y al Copilot`, async t => {
  const { PGlite } = createRequire(resolve(__dirname, '../../apps/admin/package.json'))('@electric-sql/pglite');
  const sql = new PGlite(); t.after(() => sql.close());
  await sql.exec(`
    create role anon; create role authenticated; create role service_role;
    create table users(id uuid primary key,nombre text,apellidos text,lead_id text,assigned_to text,role text,historial text,historial_updated_at timestamptz);
    create table bookings(id uuid primary key);
    create table processed_meet_docs(file_id text primary key,user_id uuid references users(id));
  `);
  for (const suffix of ['meeting_transcript_history.sql', 'meeting_history_source_time.sql']) {
    const dir = resolve(__dirname, `../../apps/${portal}/supabase/migrations`);
    const { readdirSync } = require('node:fs');
    await sql.exec(readFileSync(resolve(dir, readdirSync(dir).find(name => name.endsWith(suffix))), 'utf8'));
  }
  await sql.query('insert into users(id,nombre,apellidos,lead_id,assigned_to,role,historial) values($1,$2,$3,$4,$5,$6,$7)',
    [student.id, student.nombre, student.apellidos, student.lead_id, student.assigned_to, student.role, 'Nota previa conservada.']);
  const title = 'Ana García · 2026 - 2026/11/30 13:01 CET - Transcript';
  assert.equal(matchStudent(title, [student], advisor.email).id, student.id);
  assert.equal(matchStudent('sesion - 2026/11/30 13:01 CET - Transcript', [student], advisor.email), null);
  await sql.query(`insert into meeting_transcripts(id,external_id,source,advisor_email,title,meeting_at,status,lease_token,lease_until)
    values($1,'drive:synthetic-document','drive',$2,$3,'2026-11-30T12:01:00Z','processing',$4,now()+interval '12 minutes')`,
  [transcriptId, advisor.email, title, lease]);
  const summary = '- Temas: orientación académica.\n'.repeat(100) + '- Decisión final: solicitar Biología en Utrecht.';
  const complete = text => sql.query('select complete_meeting_transcript($1,$2,$3,$4,$5,$6,$7,$8) as history',
    [transcriptId, lease, student.id, null, text, 'La alumna decide preparar su solicitud de Biología.', title, '2026-11-30T12:01:00Z']);
  const history = (await complete(summary)).rows[0].history;
  assert.equal((await complete('Este reintento no debe sustituir el resumen.')).rows[0].history, history);
  const saved = (await sql.query('select * from users')).rows[0];
  const transcripts = (await sql.query('select * from meeting_transcripts')).rows;
  assert.equal(saved.historial, history);
  assert.ok(history.endsWith('Nota previa conservada.'));
  assert.equal(history.split('Decisión final:').length - 1, 1);
  assert.equal(transcripts[0].status, 'completed');
  assert.equal(transcripts[0].summary, summary);
  assert.equal((await sql.query('select user_id from processed_meet_docs')).rows[0].user_id, student.id);

  const db = memoryDatabase({ users: [advisor, saved], meeting_transcripts: transcripts });
  const historyHandler = load('apps/admin/netlify/functions/admin-client-history.js', {
    '../../lib/supabase': { getSupabase: () => db },
    '../../lib/auth': { readSessionFromEvent: () => ({ uid: advisor.id }) },
    '../../lib/admin-auth': { findAdminForSession: async () => advisor },
    '../../../../packages/admin-collaboration/access.cjs': {
      checked: async query => { const result = await query; if (result.error) throw result.error; return result.data; },
      sourceDatabase: () => db, canManageClient: async () => true,
    },
  }).handler;
  const historyResponse = await historyHandler({ httpMethod: 'GET', queryStringParameters: { portal, user_id: student.id } });
  assert.equal(historyResponse.statusCode, 200, historyResponse.body);
  const displayed = JSON.parse(historyResponse.body);
  assert.equal(displayed.meetings.length, 1);
  assert.equal(displayed.meetings[0].summary, summary);
  assert.equal(displayed.historial, history);

  for (const app of portal === 'portal' ? ['portal', 'admin'] : ['robinjr']) {
    let prompt;
    const assistant = load(`apps/${app}/netlify/functions/admin-assistant.js`, {
      '../../lib/supabase': { getSupabase: () => db },
      '../../lib/auth': { readSessionFromEvent: () => ({ uid: advisor.id }) },
      '../../lib/client-access': { scopeClients: async query => ({ query: query.eq('assigned_to', advisor.email) }) },
      '../../lib/anthropic-chat': { chatCompletion: async input => { prompt = input.system; return { text: 'Quiere solicitar Biología en Utrecht.', raw: {} }; } },
      '../../lib/http': { ...require(`../../apps/${app}/lib/http`), verifyOrigin: () => true },
    }).handler;
    const request = id => ({ httpMethod: 'POST', body: JSON.stringify({ focus_user_id: id, messages: [{ role: 'user', content: '¿Qué decidió en su última reunión?' }] }) });
    const response = await assistant(request(student.id));
    assert.equal(response.statusCode, 200, response.body);
    assert.ok(prompt.includes(JSON.stringify(history)), `${app}: el proveedor recibe el historial completo`);
    assert.ok(prompt.includes('solicitar Biología en Utrecht.'));
    assert.equal(JSON.parse(response.body).used_context.focus, student.id);
    prompt = null;
    assert.equal((await assistant(request('00000000-0000-4000-8000-000000000099'))).statusCode, 403);
    assert.equal(prompt, null, 'una consulta ajena no llega al proveedor');
  }
});
