const { isTestRecord, VISIBLE_USER_FILTER } = require('../../../../packages/auth/release-test.cjs');
// Netlify handler for /api/admin/developer-clients; it owns the HTTP boundary and hands reusable work to server modules.
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { getSessionUser } = require('../../lib/session-user');
const { isApplicationAdmin, normalizeEmail } = require('../../lib/authorization');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');

exports.handler = async (event) => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return methodNotAllowed(['GET', 'POST']);
  if (event.httpMethod === 'POST' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  try {
    const session = readSessionFromEvent(event);
    if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const db = getSupabase();
    const { data: actor, error: actorError } = await getSessionUser(db, session, 'id,email,role');
    if (actorError || !isApplicationAdmin(actor) || normalizeEmail(actor) !== 'santimartin1203@gmail.com') {
      return json({ error: 'developer_admin_required' }, { statusCode: 403 });
    }

    if (event.httpMethod === 'GET') {
      const requestedPage = Number(event.queryStringParameters?.page || 1);
      const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 10000) : 1;
      const pageSize = 50;
      const { data, count, error } = await db.from('users').select('*', { count: 'exact' })
        .not('role', 'in', '(admin,supervisor)').or(VISIBLE_USER_FILTER)
        .order('created_at', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
      if (error) throw error;
      return json({ rows: data || [], total: count || 0, page, pageSize });
    }

    const body = parseJsonBody(event);
    const id = body?.id;
    const column = String(body?.column || '');
    if (!id || !/^[a-z][a-z0-9_]*$/i.test(column) || column === 'id' || !Object.prototype.hasOwnProperty.call(body, 'value')) {
      return json({ error: 'invalid_update' }, { statusCode: 400 });
    }
    const { data: existing, error: findError } = await db.from('users').select('*').eq('id', id).single();
    if (findError || !existing || isTestRecord(existing)) return json({ error: 'user_not_found' }, { statusCode: 404 });
    if (!Object.prototype.hasOwnProperty.call(existing, column)) return json({ error: 'unknown_column' }, { statusCode: 400 });
    const { data: row, error } = await db.from('users').update({ [column]: body.value }).eq('id', id).select('*').single();
    if (error) throw error;
    return json({ row });
  } catch (error) {
    return serverError(error, 'admin.developer_clients');
  }
};
