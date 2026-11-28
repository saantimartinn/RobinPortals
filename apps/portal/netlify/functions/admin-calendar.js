/** Personal Google Calendar for the signed-in application administrator. */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, normalizeEmail } = require('../../lib/authorization');
const { refreshTokenFor } = require('../../lib/admins');
const { listEvents } = require('../../lib/google-calendar');
const { json, methodNotAllowed, serverError } = require('../../lib/http');

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return methodNotAllowed(['GET']);
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });

  try {
    const { data: admin, error } = await getSupabase().from('users')
      .select('id, email, username, role').eq('id', session.uid).single();
    if (error || !admin || !isApplicationAdmin(admin)) return json({ error: 'forbidden' }, { statusCode: 403 });
    const email = normalizeEmail(admin);
    if (!refreshTokenFor(email)) return json({ error: 'calendar_not_connected' }, { statusCode: 404 });

    const now = new Date();
    const from = new Date(now.getTime() - 30 * 86400000).toISOString();
    const to = new Date(now.getTime() + 90 * 86400000).toISOString();
    const events = await listEvents(email, from, to);
    return json({ from, to, events: events.map(({ summary, start, end, allDay }) => ({
      title: summary || 'Sin título', start, end, allDay,
    })) });
  } catch (error) {
    return serverError(error, 'admin.calendar');
  }
};
