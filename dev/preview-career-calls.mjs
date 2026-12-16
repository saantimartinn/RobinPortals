// Local, in-memory preview. No environment files, production databases or providers.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { baseCallLimit, bookingContext, bookingDetails } = require('../apps/portal/lib/booking-policy.js');

const root = resolve(fileURLToPath(new URL('../apps/portal/portal-source/dist/', import.meta.url)));
const port = Number(process.env.ROBIN_CALL_PREVIEW_PORT || 8896);
const student = { id: '22222222-2222-4222-8222-222222222222', role: 'client', nombre: 'Lucía', apellidos: 'Muestra', email: 'lucia@example.test', username: 'MUESTRA', lead_id: 'MUESTRA', tipo: 'general', application_phase: 2, requires_onboarding: false, assigned_to: 'manuel@project-robin.com', contract_signed: true, pago_completed: true, intereses: [] };
const admin = { id: '33333333-3333-4333-8333-333333333333', role: 'admin', nombre: 'Manuel', email: 'manuel@project-robin.com', requires_onboarding: false, tutorial_completed: true };
const cases = {
  presentacion: { label: 'Presentación · reserva sin motivo obligatorio', phase: 1, used: 0 },
  inicio: { label: 'Elección de carreras · indicar motivo', phase: 2, used: 0 },
  ultima: { label: 'Elección de carreras · última llamada', phase: 2, used: 1 },
  agotadas: { label: 'Elección de carreras · solicitar ampliación', phase: 2, used: 2 },
  pendiente: { label: 'Elección de carreras · ampliación pendiente', phase: 2, used: 2, request: 'pending' },
  ampliada: { label: 'Elección de carreras · ampliación aprobada', phase: 2, used: 2, extra: 1, request: 'approved' },
  documentos: { label: 'Entrega de documentos · seleccionar documentos y motivo', phase: 3, used: 0 },
  'documentos-agotada': { label: 'Entrega de documentos · solicitar ampliación', phase: 3, used: 1 },
  'documentos-pendiente': { label: 'Entrega de documentos · ampliación pendiente', phase: 3, used: 1, request: 'pending' },
  'documentos-aprobada': { label: 'Entrega de documentos · ampliación aprobada', phase: 3, used: 1, extra: 1, request: 'approved' },
  'sin-documentos': { label: 'Entrega de documentos · sin documentos asignados', phase: 3, used: 0, noDocuments: true },
  resultados: { label: 'Esperando resultados · motivo obligatorio', phase: 4, used: 0 },
};
const labels = Object.fromEntries(Object.entries(cases).map(([key, value]) => [key, value.label]));
const states = new Map();
function stateFor(scenario) {
  if (!states.has(scenario)) {
    const example = cases[scenario];
    states.set(scenario, { user: { ...student, application_phase: example.phase }, extra: example.extra || 0, request: example.request || null,
      documents: example.noDocuments ? [] : [{ id: 'doc-transcript', user_id: student.id, name: 'Certificado académico', status: 'required' }, { id: 'doc-motivation', user_id: student.id, name: 'Carta de motivación', status: 'pending_review' }, { id: 'doc-id', user_id: student.id, name: 'Documento de identidad', status: 'validated' }],
      bookings: Array.from({ length: example.used }, (_, index) => ({ id: `past-${index}`, user_id: student.id, application_phase: example.phase, start_at: new Date(Date.now() - (index + 2) * 86400000).toISOString(), status: 'scheduled', duration_min: 30, topic: 'Seguimiento con mi asesor', admin_email: admin.email })),
    });
  }
  return states.get(scenario);
}
function allowance(state) {
  const base = baseCallLimit(state.user);
  if (base === null) return null;
  const used = state.bookings.filter(row => row.status !== 'cancelled' && row.application_phase === state.user.application_phase).length;
  return { phase: state.user.application_phase, used, limit: base + state.extra, remaining: Math.max(0, base + state.extra - used), request_status: state.request };
}
function documentDatabase(state) {
  return { from() { return { select() { return this; }, eq() { return this; }, async order() { return { data: state.documents, error: null }; } }; } };
}
function json(response, data, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
}
async function body(request) {
  let raw = '';
  for await (const chunk of request) { raw += chunk; if (raw.length > 65536) throw new Error('preview_body_too_large'); }
  return raw ? JSON.parse(raw) : {};
}
const chooser = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Llamadas · Preview local Robin</title><style>body{background:#F6F3E0;color:#2D3A64;font:16px/1.6 system-ui;margin:0}main{max-width:760px;margin:50px auto;padding:24px}h1{font-size:30px}a{display:block;color:inherit;background:#fffdf5;border:1px solid #deddd0;border-radius:12px;padding:16px 20px;text-decoration:none;margin:12px 0}small{display:block;color:#647087}button{padding:10px 16px;cursor:pointer}</style><main><h1>Reservas de llamadas</h1><p>Preview local con datos ficticios. Abre un caso y entra en <b>Mis llamadas</b>. Para aprobar, abre la vista de asesor, entra en <b>Mis clientes → Lucía Muestra → Llamadas</b> y vuelve al alumno para actualizar la página.</p>${Object.entries(labels).map(([key, label]) => `<a href="/portal/?scenario=${key}">${label}</a><a href="/portal/?scenario=${key}&role=admin"><small>Asesor · ${label}</small></a>`).join('')}<form method="post" action="/__preview/reset"><button>Restablecer todos los ejemplos</button></form></main></html>`;

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://localhost:${port}`);
    const referer = new URL(request.headers.referer || `http://localhost:${port}`);
    const params = url.pathname.startsWith('/portal/api/') ? referer.searchParams : url.searchParams;
    const scenario = Object.hasOwn(labels, params.get('scenario')) ? params.get('scenario') : 'ultima';
    const isAdmin = params.get('role') === 'admin';
    const state = stateFor(scenario);
    if (url.pathname === '/therobinplan/api/auth/sso') return json(response, { ok: true });
    if (url.pathname === '/therobinplan/api/me') return json(response, { user: null });
    if (url.pathname === '/api/admin/tutorial') return json(response, { active: false, completed: true, steps: [] });
    if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (url.pathname === '/') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return response.end(chooser); }
    if (url.pathname === '/__preview/reset' && request.method === 'POST') { states.clear(); response.writeHead(303, { location: '/' }); return response.end(); }
    if (url.pathname.startsWith('/portal/api/')) {
      const path = url.pathname.slice('/portal'.length);
      if (path === '/api/me') return json(response, isAdmin ? admin : state.user);
      if (path === '/api/onboarding/state') return json(response, { user: state.user, ...state.user });
      if (path === '/api/portal-update-notice') return json(response, { show: false });
      if (path === '/api/admin/clients' || path === '/api/admin/clients/all') return json(response, { clients: [state.user] });
      if (path === '/api/admin/dashboard') return json(response, { clients: [state.user], documents: [], payments: [], bookings: state.bookings, tasks: [], activity: [] });
      if (path === '/api/documents') return json(response, { documents: state.documents, events: [] });
      if (path === '/api/bookings') return json(response, { bookings: state.bookings, call_allowance: allowance(state), booking_context: await bookingContext(documentDatabase(state), state.user) });
      if (path === '/api/bookings/availability') {
        const days = Array.from({ length: 5 }, (_, i) => { const day = new Date(Date.now() + (i + 1) * 86400000); day.setUTCHours(10, 0, 0, 0); return { date: day.toISOString().slice(0, 10), slots: [0, 1, 2].map(n => { const start = new Date(day.getTime() + n * 3600000).toISOString(); return { start, label: `${11 + n}:00` }; }) }; });
        return json(response, { days, advisor: 'Asesor de muestra', calendar_connected: true, slot_min: 30 });
      }
      if (path === '/api/bookings/create' && request.method === 'POST') {
        const input = await body(request);
        if (state.bookings.some(b => b.status === 'scheduled' && Date.parse(b.start_at) > Date.now())) return json(response, { error: 'booking_pending' }, 409);
        if (allowance(state)?.remaining === 0) return json(response, { error: 'phase_call_limit', call_allowance: allowance(state) }, 409);
        let details;
        try { details = await bookingDetails(documentDatabase(state), state.user, input); }
        catch (error) { return json(response, { error: error.message }, error.statusCode || 500); }
        if (allowance(state)?.remaining === 1 && input.acknowledge_last_call !== true) return json(response, { error: 'last_phase_call', call_allowance: allowance(state) }, 409);
        const booking = { id: `preview-${Date.now()}`, user_id: student.id, application_phase: state.user.application_phase, ...details, start_at: input.start_at, duration_min: 30, status: 'scheduled', topic: 'Llamada de muestra', admin_email: admin.email };
        state.bookings.push(booking);
        return json(response, { booking, ok: true });
      }
      if (path === '/api/bookings/allowance' && request.method === 'POST') {
        const input = await body(request);
        if (input.phase !== state.user.application_phase) return json(response, { error: 'booking_phase_changed' }, 409);
        if (input.action === 'request' && !isAdmin) { if (!allowance(state) || allowance(state).remaining > 0) return json(response, { error: 'phase_calls_available' }, 409); state.request = 'pending'; }
        else if (['approve', 'reject'].includes(input.action) && isAdmin && state.request === 'pending') { if (input.action === 'approve') state.extra++; state.request = input.action === 'approve' ? 'approved' : 'rejected'; }
        else return json(response, { error: 'forbidden' }, 403);
        return json(response, { ok: true, call_allowance: allowance(state) });
      }
      if (path === '/api/bookings/cancel' && request.method === 'POST') {
        const input = await body(request);
        const booking = state.bookings.find(row => row.id === input.booking_id);
        if (!booking) return json(response, { error: 'booking_not_found' }, 404);
        if (!isAdmin && input.action === 'request') booking.cancellation_requested_at = new Date().toISOString();
        else if (isAdmin && ['approve', 'cancel'].includes(input.action)) { booking.status = 'cancelled'; booking.cancellation_requested_at = null; }
        else if (isAdmin && input.action === 'reject') booking.cancellation_requested_at = null;
        else return json(response, { error: 'forbidden' }, 403);
        return json(response, { ok: true, booking });
      }
      if (request.method === 'GET') return json(response, { documents: [], careers: [], payments: [], notifications: [], comments: [], messages: [], team: [], tasks: [], faqs: [] });
      return json(response, { error: 'preview_action_unavailable' }, 403);
    }
    const relative = url.pathname.replace(/^\/portal\/?/, '');
    const file = resolve(root, relative || 'index.html');
    if (!file.startsWith(root + sep)) return json(response, { error: 'not_found' }, 404);
    const bytes = await readFile(file);
    response.writeHead(200, { 'content-type': ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' })[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(bytes);
  } catch (error) { console.error(error.message); if (!response.headersSent) json(response, { error: 'preview_error' }, 500); else response.end(); }
}).listen(port, '127.0.0.1', () => console.log(`Preview local · http://localhost:${port}/`));
