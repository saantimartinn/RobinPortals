/** Personal Google Calendar for the signed-in application administrator. */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, normalizeEmail } = require('../../lib/authorization');
const { refreshTokenFor } = require('../../lib/admins');
const { listEvents, createCalendarEvent, updateCalendarEvent, deleteCalendarEvent } = require('../../lib/google-calendar');
const { json, methodNotAllowed, parseJsonBody, verifyOrigin, serverError } = require('../../lib/http');

exports.handler = async (event) => {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(event.httpMethod)) return methodNotAllowed(['GET', 'POST', 'PATCH', 'DELETE']);
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  if (event.httpMethod !== 'GET' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });

  try {
    const { data: admin, error } = await getSupabase().from('users')
      .select('id, email, username, role').eq('id', session.uid).single();
    if (error || !admin || !isApplicationAdmin(admin)) return json({ error: 'forbidden' }, { statusCode: 403 });
    const email = normalizeEmail(admin);
    if (!refreshTokenFor(email)) return json({ error: 'calendar_not_connected' }, { statusCode: 404 });

    if (event.httpMethod === 'DELETE' || event.httpMethod === 'PATCH') {
      const body = parseJsonBody(event);
      const id = typeof body?.id === 'string' ? body.id : '';
      if (!/^[a-zA-Z0-9_-]{1,256}$/.test(id)) return json({ error: 'invalid_event_id' }, { statusCode: 400 });
      if (event.httpMethod === 'DELETE') {
        await deleteCalendarEvent(email, id);
        return json({ ok: true });
      }
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const allDay = body.allDay === true;
      const start = allDay ? body.start : new Date(body.start || '');
      const end = allDay ? body.end : new Date(body.end || '');
      const validDates = allDay
        ? /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end)
          && Number.isFinite(Date.parse(start)) && Number.isFinite(Date.parse(end))
          && Date.parse(end) > Date.parse(start) && Date.parse(end) - Date.parse(start) <= 31 * 86400000
        : Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start && end - start <= 86400000;
      if (!title || title.length > 160 || !validDates) return json({ error: 'invalid_event' }, { statusCode: 400 });
      await updateCalendarEvent(email, id, { title, start: allDay ? start : start.toISOString(), end: allDay ? end : end.toISOString(), allDay });
      return json({ ok: true });
    }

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
