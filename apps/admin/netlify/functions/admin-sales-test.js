// Netlify handler for /api/admin/sales/test; it owns the HTTP boundary and hands reusable work to server modules.
const { getSupabase } = require('../../lib/supabase');
const { getAdminSupabase } = require('../../lib/admin-supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { findAdminForSession } = require('../../lib/admin-auth');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');
const { activeSalesTestRun } = require('../../lib/sales-test-mode');

async function requireAdmin(event) {
  const session = readSessionFromEvent(event);
  if (!session) return null;
  const portal = getSupabase();
  return findAdminForSession(portal, session, 'id,email,username,nombre,apellidos,role');
}

async function stop(portal, crm) {
  const current = await activeSalesTestRun(crm);
  if (!current) return { ok: true, active: false, removed: { leads: 0, users: 0 } };
  const runId = current.test_run;
  const { error: runError } = await crm.from('sales_test_runs').update({ status: 'stopped', stopped_at: new Date().toISOString() }).eq('test_run', runId);
  if (runError) throw runError;
  return { ok: true, active: false, removed: { leads: 0, users: 0 }, preserved: true };
}

exports.handler = async (event) => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return methodNotAllowed(['GET', 'POST']);
  if (event.httpMethod === 'POST' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  try {
    const admin = await requireAdmin(event);
    if (!admin) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const portal = getSupabase();
    const crm = getAdminSupabase();
    if (event.httpMethod === 'GET') {
      const current = await activeSalesTestRun(crm);
      return json({ active: Boolean(current), ...(current || {}) });
    }
    const body = parseJsonBody(event);
    if (body?.action === 'stop') return json(await stop(portal, crm));
    return json({ error: 'invalid_action' }, { statusCode: 400 });
  } catch (error) {
    console.error('admin-sales-test error', error);
    return serverError(error, 'admin.sales_test');
  }
};
