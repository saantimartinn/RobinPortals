/**
 * GET /api/bookings
 * Lista las reservas del cliente autenticado (o las de un user_id si es admin).
 */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin } = require('../../lib/authorization');
const { canManageClient } = require('../../lib/client-access');
const { bookingAllowance, bookingContext } = require('../../lib/booking-policy');
const { json, methodNotAllowed, serverError } = require('../../lib/http');

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return methodNotAllowed(['GET']);
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });

  try {
    const sb = getSupabase();
    const { data: u } = await sb
      .from('users')
      .select('id, email, username, role, application_phase, tipo')
      .eq('id', session.uid)
      .single();
    if (!u) return json({ error: 'unauthorized' }, { statusCode: 401 });

    const isAdmin = isApplicationAdmin(u);

    const wantUserId = (event.queryStringParameters && event.queryStringParameters.user_id) || null;
    const targetUserId = isAdmin && wantUserId ? wantUserId : u.id;
    if (isAdmin && wantUserId && !await canManageClient(sb, u, targetUserId)) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
    const target = targetUserId === u.id ? { data: u } : await sb.from('users').select('id, application_phase, tipo').eq('id', targetUserId).single();
    if (target.error || !target.data) return json({ error: 'user_not_found' }, { statusCode: 404 });

    const { data, error } = await sb
      .from('bookings')
      .select('id, user_id, admin_email, topic, start_at, duration_min, meet_join_url, meet_code, calendar_event_id, status, created_at, cancelled_at, cancellation_requested_at, reason, documents')
      .eq('user_id', targetUserId)
      .order('start_at', { ascending: true });

    if (error) throw error;
    const [allowance, context] = await Promise.all([bookingAllowance(sb, target.data), bookingContext(sb, target.data)]);
    return json({ bookings: data || [], call_allowance: allowance, booking_context: context });
  } catch (e) {
    console.error('bookings-list error', e);
    return serverError(e);
  }
};
