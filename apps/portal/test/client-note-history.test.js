const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { memoryDatabase } = require('../../../dev/fixtures/collaboration-db.cjs');
const { loadCrmClientNotes } = require('../../admin/lib/crm-client-notes');
const { editCommercialNotes } = require('../lib/admin-client-profile');

const lead = { id: 'lead-demo', comment: 'Consulta original de la familia', source_created_at: '2026-10-01T10:00:00Z' };
const db = memoryDatabase({
  crm_lead_events: [{ id: 'team-demo', lead_id: lead.id, event_type: 'team_note', metadata: { body: 'Nota comercial del lead', author_name: 'Comercial' }, created_at: '2026-10-02T10:00:00Z' }],
  crm_lead_calls: [
    { id: 'call-demo', lead_id: lead.id, kind: 'call', notes: 'Llamada antes del alta', author_name: 'Comercial', occurred_at: '2026-10-03T10:00:00Z' },
    { id: 'message-demo', lead_id: lead.id, kind: 'message', notes: 'Mensaje antes del alta', author_name: 'Comercial', occurred_at: '2026-10-04T10:00:00Z' },
  ],
});

const frontend = path.resolve(__dirname, '../portal-source');
const localRequire = createRequire(path.join(frontend, 'package.json'));
const React = localRequire('react');
const { renderToStaticMarkup } = localRequire('react-dom/server');
const code = localRequire('esbuild').buildSync({
  stdin: { contents: `export { ClientComments } from './src/application/admin/ClientComments.jsx'; export { MeetingHistory } from '../../../packages/admin-collaboration/MeetingHistory.jsx';`, resolveDir: frontend },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  external: ['react', 'react-dom', 'framer-motion'],
  loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  define: { 'import.meta.env': '{}' }, logLevel: 'silent',
}).outputFiles[0].text;
const mod = { exports: {} };
new Function('require', 'module', 'exports', code)(localRequire, mod, mod.exports);
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));

test('CRM comments, team notes, calls and messages belong in history; a later client comment stays separate', async () => {
  const { isLeadNote } = await import('../../../packages/admin-collaboration/client-notes.mjs');
  const imported = await loadCrmClientNotes(db, lead);
  assert.equal(imported.length, 4);
  assert.ok(imported.every(isLeadNote));
  const all = editCommercialNotes(imported, { operation: 'add', text: 'Comentario del expediente' }, 'Asesor del cliente', '2026-11-01T10:00:00Z');
  assert.equal(all.filter(isLeadNote).length, 4);
  assert.deepEqual(all.filter(note => !isLeadNote(note)).map(note => note.body), ['Comentario del expediente']);
  assert.deepEqual(all.slice(0, 4), imported);
  const comments = render(mod.exports.ClientComments, { client: { id: 'client-demo', nombre: 'Alumna', crm_notes: all } });
  assert.ok(comments.includes('Por Asesor del cliente'));
  assert.ok(!comments.includes('Comercial'));
  const history = render(mod.exports.MeetingHistory, { clientId: 'client-demo', portal: 'portal', notes: all });
  for (const note of imported) assert.ok(history.includes(note.body), note.id);
  assert.ok(history.includes('Antes de ser cliente'));
  assert.ok(history.includes('Llamada del lead'));
  assert.ok(history.includes('Mensaje del lead'));
  assert.ok(history.includes('2026-10-03T10:00:00.000Z'));
  assert.ok(!history.includes('Comentario del expediente'));
});

test('imported notes alone do not count as client comments', async () => {
  const notes = await loadCrmClientNotes(db, lead);
  const html = render(mod.exports.ClientComments, { client: { id: 'client-demo', crm_notes: notes } });
  assert.ok(html.includes('Sin comentarios'));
  assert.ok(!html.includes('Por Comercial'));
});

test('a more recent imported note cannot replace the latest client comment or hide legacy client notes', () => {
  const html = render(mod.exports.ClientComments, { client: { id: 'client-demo', crm_notes: [
    { id: 'event:recent', authorName: 'Comercial reciente', createdAt: '2026-12-01T10:00:00Z', body: 'Dato del lead' },
    { id: 'legacy-client-note', authorName: 'Asesor original', createdAt: '2026-11-01T10:00:00Z', body: 'Nota del expediente' },
  ] } });
  assert.ok(html.includes('Por Asesor original'));
  assert.ok(!html.includes('Comercial reciente'));
});
