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
    const calendarEmail = (value) => value === 'hello' ? 'hello@project-robin.com' : email;

    if (event.httpMethod === 'DELETE' || event.httpMethod === 'PATCH') {
      const body = parseJsonBody(event);
      const id = typeof body?.id === 'string' ? body.id : '';
      const targetEmail = calendarEmail(body?.calendar);
      if (!/^[a-zA-Z0-9_-]{1,256}$/.test(id)) return json({ error: 'invalid_event_id' }, { statusCode: 400 });
      if (event.httpMethod === 'DELETE') {
        await deleteCalendarEvent(targetEmail, id);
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
      await updateCalendarEvent(targetEmail, id, { title, start: allDay ? start : start.toISOString(), end: allDay ? end : end.toISOString(), allDay });
      return json({ ok: true });
    }

    if (event.httpMethod === 'POST') {
      const body = parseJsonBody(event);
      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      const allDay = body?.allDay === true;
      const start = allDay ? body.start : new Date(body?.start || '');
      const end = allDay ? body.end : new Date(body?.end || '');
      const validDates = allDay
        ? /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end)
          && Number.isFinite(Date.parse(start)) && Number.isFinite(Date.parse(end))
          && Date.parse(end) > Date.parse(start) && Date.parse(end) - Date.parse(start) <= 31 * 86400000
        : Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start && end - start <= 86400000;
      if (!title || title.length > 160 || !validDates) {
        return json({ error: 'invalid_event' }, { statusCode: 400 });
      }
      const created = await createCalendarEvent(email, { title, start: allDay ? start : start.toISOString(), end: allDay ? end : end.toISOString(), allDay });
      return json({ event: created }, { statusCode: 201 });
    }

    const month = event.queryStringParameters?.month;
    let from;
    let to;
    if (month == null) {
      const now = Date.now();
      from = new Date(now - 30 * 86400000).toISOString();
      to = new Date(now + 90 * 86400000).toISOString();
    } else {
      if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        return json({ error: 'invalid_month' }, { statusCode: 400 });
      }
      const [year, number] = month.split('-').map(Number);
      const first = new Date(Date.UTC(year, number - 1, 1));
      const next = new Date(Date.UTC(year, number, 1));
      from = new Date(first.getTime() - 86400000).toISOString();
      to = new Date(next.getTime() + 86400000).toISOString();
    }
    const [personal, bookings] = await Promise.all([
      listEvents(email, from, to),
      listEvents('hello@project-robin.com', from, to),
    ]);
    const serialize = (events, calendar) => events.map(({ id, recurring, summary, start, end, allDay }) => ({
      id, calendar, recurring, title: summary || 'Sin título', start, end, allDay,
    }));
    return json({ from, to, events: [...serialize(personal, 'personal'), ...serialize(bookings, 'hello')] });
  } catch (error) {
    return serverError(error, 'admin.calendar');
  }
};
