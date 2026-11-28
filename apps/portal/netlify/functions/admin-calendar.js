/** Personal Google Calendar for the signed-in application administrator. */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, normalizeEmail } = require('../../lib/authorization');
const { refreshTokenFor } = require('../../lib/admins');
const { listEvents, createCalendarEvent } = require('../../lib/google-calendar');
const { json, methodNotAllowed, parseJsonBody, verifyOrigin, serverError } = require('../../lib/http');

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') return methodNotAllowed(['GET', 'POST']);
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  if (event.httpMethod === 'POST' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });

  try {
    const { data: admin, error } = await getSupabase().from('users')
      .select('id, email, username, role').eq('id', session.uid).single();
    if (error || !admin || !isApplicationAdmin(admin)) return json({ error: 'forbidden' }, { statusCode: 403 });
    const email = normalizeEmail(admin);
    if (!refreshTokenFor(email)) return json({ error: 'calendar_not_connected' }, { statusCode: 404 });

    if (event.httpMethod === 'POST') {
      const body = parseJsonBody(event);
      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      const start = new Date(body?.start || '');
      const end = new Date(body?.end || '');
      if (!title || title.length > 160 || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())
          || end <= start || end.getTime() - start.getTime() > 86400000) {
        return json({ error: 'invalid_event' }, { statusCode: 400 });
      }
      const created = await createCalendarEvent(email, { title, start: start.toISOString(), end: end.toISOString() });
      return json({ event: created }, { statusCode: 201 });
    }

    const now = new Date();
    const from = new Date(now.getTime() - 30 * 86400000).toISOString();
    const to = new Date(now.getTime() + 90 * 86400000).toISOString();
    const events = await listEvents(email, from, to);
    return json({ from, to, events: events.map(({ id, summary, start, end, allDay }) => ({
      id, title: summary || 'Sin título', start, end, allDay,
    })) });
  } catch (error) {
    return serverError(error, 'admin.calendar');
  }
};
