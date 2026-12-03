const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const appRequire = createRequire(path.resolve(__dirname, '../portal-source/package.json'));
const React = appRequire('react');
const { renderToStaticMarkup } = appRequire('react-dom/server');
const { buildSync } = appRequire('esbuild');
const result = buildSync({
  stdin: { contents: "export { AdminWorkspace } from './src/application/AdminWorkspace.jsx'; export { AdminPerfil } from './src/application/admin/profile.jsx'; export { AdminArrivalSummary } from './src/application/admin/AdminArrivalSummary.jsx'; export { AdminClientesList } from './src/application/admin/clientManagement.jsx';", resolveDir: path.resolve(__dirname, '../portal-source'), loader: 'jsx' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl' }, logLevel: 'silent',
});
const compiled = { exports: {} };
vm.runInNewContext(result.outputFiles[0].text, { module: compiled, exports: compiled.exports, require: appRequire, console, process, URL, Intl, Date, setTimeout, clearTimeout, sessionStorage: { getItem: () => null } });
const { AdminWorkspace, AdminPerfil, AdminArrivalSummary, AdminClientesList } = compiled.exports;
const user = { id: 'admin', nombre: 'Admin', email: 'admin@example.test' };
const arrival = { id: 'arrival', role: 'client', tipo: 'llegada', nombre: 'Test', email: 'arrival@example.test', origin: 'espana', dni_completed: true, profile_completed: false, contract_signed: true, pago_completed: false, application_phase: 4, contract_data: { variant: 'llegada', arrival_service_end_at: '2099-09-15T00:00:00+02:00' } };
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));

test('Llegada navigation and profile contain no admission, document or student-chat modules', () => {
  const nav = render(AdminWorkspace, { user, client: arrival, clients: [arrival], active: 'perfil' });
  assert.match(nav, /Pack Llegada/);
  for (const label of ['Carreras', 'Documentos', 'Chat del alumno', 'Perfil académico', 'Paso 4', 'Esperando resultados']) assert.ok(!nav.includes(label), label);
  for (const label of ['Perfil', 'Pagos', 'Llamadas']) assert.ok(nav.includes(label), label);
  assert.match(nav, /Último comentario/);
  const profile = render(AdminPerfil, { client: arrival });
  assert.match(profile, /Datos personales/);
  assert.doesNotMatch(profile, /Nuevo comentario interno/);
  for (const label of ['Intereses de carrera', 'Sugerencias de carreras', 'Cuestionario de orientación', 'Tipo de estudios', 'Experiencia internacional']) assert.ok(!profile.includes(label), label);
});

test('the comment shortcut identifies the latest author by date, regardless of stored order', () => {
  const client = { ...arrival, crm_notes: [
    { id: 'latest', authorName: 'Asesor reciente', createdAt: '2026-12-03T11:00:00Z' },
    { id: 'older', authorName: 'Asesor anterior', createdAt: '2026-12-01T10:00:00Z', editedAt: '2026-12-03T12:00:00Z' },
    { id: 'undated', authorName: 'Sin fecha' },
  ] };
  const nav = render(AdminWorkspace, { user, client, clients: [client], active: 'perfil' });
  assert.match(nav, /Último comentario/);
  assert.match(nav, /Por Asesor reciente/);
  assert.doesNotMatch(nav, /Asesor anterior|Sin fecha/);
});

test('the pack summary uses the real four onboarding flags and never waits for the academic questionnaire', () => {
  const pending = render(AdminArrivalSummary, { client: arrival, onNavigate() {} });
  assert.match(pending, /Primer pago pendiente/);
  assert.match(pending, /Solicitud/);
  assert.match(pending, /Identidad/);
  assert.match(pending, /Contrato/);
  assert.ok(!pending.includes('Perfil académico'));
  assert.ok(!pending.includes('Selecciona la fase'));
  const complete = render(AdminArrivalSummary, { client: { ...arrival, pago_completed: true }, onNavigate() {} });
  assert.match(complete, />Activo</);
  assert.ok(!complete.includes('Primer pago pendiente'));
});

test('standard client navigation and academic profile remain available', () => {
  const client = { ...arrival, tipo: 'general' };
  const nav = render(AdminWorkspace, { user, client, clients: [client], active: 'perfil' });
  for (const label of ['Carreras', 'Documentos', 'Chat del alumno', 'Perfil académico', 'Paso 4']) assert.ok(nav.includes(label), label);
  const profile = render(AdminPerfil, { client });
  for (const label of ['Intereses de carrera', 'Sugerencias de carreras', 'Tipo de estudios', 'Experiencia internacional']) assert.ok(profile.includes(label), label);
});

test('students appear once in phase order, default missing phases to one, and keep Llegada separate', () => {
  const clients = [
    { id: 'three', nombre: 'Tercero', application_phase: 3 },
    { id: 'nine', nombre: 'Noveno', application_phase: '9' },
    { id: 'one', nombre: 'Primero', application_phase: 1 },
    { id: 'missing', nombre: 'Sin fase' },
    { id: 'invalid', nombre: 'Fase antigua', application_phase: 99 },
    arrival,
  ];
  const list = render(AdminClientesList, { clients, totalCount: clients.length, searchQ: '' });
  const sections = list.match(/<section\b[\s\S]*?<\/section>/g);
  assert.deepEqual(sections.map((section) => section.match(/aria-labelledby="client-phase-([^"]+)"/)[1]), ['1', '3', '9', 'arrival']);
  assert.match(sections[0], /Primero/);
  assert.match(sections[0], /Sin fase/);
  assert.match(sections[0], /Fase antigua/);
  assert.match(sections[0], /3 alumnos/);
  assert.match(sections[1], /Tercero/);
  assert.match(sections[2], /Noveno/);
  assert.match(sections[3], /Pack Llegada/);
  assert.equal((list.match(/class="admin-client-row-name /g) || []).length, clients.length);
  const empty = render(AdminClientesList, { clients: [], totalCount: 0, searchQ: '' });
  assert.match(empty, /Aún no tienes clientes asignados/);
  assert.doesNotMatch(empty, /<section\b/);
});
