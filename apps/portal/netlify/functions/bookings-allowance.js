/** Request one extra call in the current limited phase; only an authorized advisor can resolve it. */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin } = require('../../lib/authorization');
const { canManageClient } = require('../../lib/client-access');
const { bookingAllowance } = require('../../lib/booking-policy');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');

function createBookingAllowanceHandler(deps = {}) {
  const database = deps.getSupabase || getSupabase;
  const sessionFromEvent = deps.readSessionFromEvent || readSessionFromEvent;
  const canManage = deps.canManageClient || canManageClient;
  return async (event) => {
    if (event.httpMethod !== 'POST') return methodNotAllowed(['POST']);
    if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
    const session = sessionFromEvent(event);
    if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const body = parseJsonBody(event) || {};
    if (!['request', 'approve', 'reject'].includes(body.action) || ![2, 3].includes(body.phase)) return json({ error: 'invalid_request' }, { statusCode: 400 });
    try {
      const sb = database();
      const { data: actor, error } = await sb.from('users').select('id, email, username, role, application_phase, tipo').eq('id', session.uid).single();
      if (error || !actor) return json({ error: 'unauthorized' }, { statusCode: 401 });
      const admin = isApplicationAdmin(actor);
      if ((body.action === 'request' && admin) || (body.action !== 'request' && !admin)) return json({ error: 'forbidden' }, { statusCode: 403 });
      const userId = body.action === 'request' ? actor.id : body.user_id;
      if (!userId || (admin && !await canManage(sb, actor, userId))) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
      const { error: rpcError } = await sb.rpc('change_booking_call_allowance', {
        target_user_id: userId, request_action: body.action, actor_id: actor.id, target_phase: body.phase,
      });
      if (rpcError) {
        const code = ['phase_calls_available', 'no_pending_request', 'limited_phase_required', 'booking_phase_changed'].find(value => rpcError.message?.includes(value));
        if (code) return json({ error: code }, { statusCode: 409 });
        throw rpcError;
      }
      const target = admin ? await sb.from('users').select('id, application_phase, tipo').eq('id', userId).single() : { data: actor };
      if (target.error) throw target.error;
      return json({ ok: true, call_allowance: await bookingAllowance(sb, target.data) });
    } catch (error) { return serverError(error); }
  };
}

exports.handler = createBookingAllowanceHandler();
exports.createBookingAllowanceHandler = createBookingAllowanceHandler;
