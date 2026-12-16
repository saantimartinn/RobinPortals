/**
 * POST /api/bookings/create
 * Auth: cliente (no admin).
 * Body: { start_at, duration_min?, application_phase?, reason?, document_ids?, acknowledge_last_call? }
 *
 * Valida reservas y cupo antes de crear Meet. Si falla la persistencia,
 * elimina el evento nuevo; solo envía confirmaciones tras guardar la reserva.
 */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');
const { createMeetEvent, deleteCalendarEvent, listEvents } = require('../../lib/google-calendar');
const { adminName, canonicalAdvisorEmail } = require('../../lib/admins');
const { createOperationLogger, errorCode } = require('../../lib/observability');
const { evaluateSlot, BOOKING_BUFFER_MS } = require('../../lib/booking-availability');
const { bookingConfig } = require('../../lib/booking-config');
const { isoDate, numberValue } = require('../../lib/validation');
const { sendBookingNotifications, hasPendingBooking, insertBookingOrRollback, isBookingSlotConflict } = require('../../lib/booking-create');
const { hasApplicationAdminRole } = require('../../lib/authorization');
const { arrivalPackForUser } = require('../../shared/arrival-pack.cjs');
const { bookingAllowance, bookingDetails } = require('../../lib/booking-policy');

exports.handler = async (event) => {
  const session = readSessionFromEvent(event);
  const log = createOperationLogger(event, {
    operation: 'bookings.create',
    actor_id: session && session.uid,
    actor_role: session && session.role,
    integration: 'google_calendar',
  });
  log.start();
  if (event.httpMethod !== 'POST') {
    log.warn('rejected', { error_code: 'method_not_allowed' });
    return methodNotAllowed(['POST']);
  }
  if (!verifyOrigin(event)) {
    log.warn('rejected', { error_code: 'bad_origin' });
    return json({ error: 'bad_origin' }, { statusCode: 403 });
  }
  if (!session) {
    log.warn('rejected', { error_code: 'unauthorized' });
    return json({ error: 'unauthorized' }, { statusCode: 401 });
  }
  const body = parseJsonBody(event) || {};
  const startAt = isoDate(body.start_at);
  const durationMin = body.duration_min == null
    ? 30
    : numberValue(body.duration_min, { min: 15, max: 240, integer: true });
  if (!startAt) {
    log.warn('rejected', { error_code: 'invalid_start_at' });
    return json({ error: 'invalid_start_at' }, { statusCode: 400 });
  }
  if (durationMin == null) {
    log.warn('rejected', { error_code: 'invalid_duration' });
    return json({ error: 'invalid_duration' }, { statusCode: 400 });
  }
  if (new Date(startAt).getTime() < Date.now() + 5 * 60000) {
    log.warn('rejected', { error_code: 'start_in_past' });
    return json({ error: 'start_in_past' }, { statusCode: 400 });
  }

  try {
    const sb = getSupabase();
    const { data: user, error: eu } = await sb
      .from('users')
      .select('id, lead_id, email, nombre, apellidos, assigned_to, role, historial, application_phase, phase_changed_at, tipo, num_carreras, pago_completed, intereses, created_at, contract_signed, contract_data')
      .eq('id', session.uid)
      .single();
    if (eu || !user) {
      log.warn('rejected', { error_code: 'user_not_found' });
      return json({ error: 'user_not_found' }, { statusCode: 404 });
    }
    if (hasApplicationAdminRole(user)) {
      log.warn('rejected', { error_code: 'admins_cannot_book' });
      return json({ error: 'admins_cannot_book' }, { statusCode: 403 });
    }
    if (user.tipo === 'llegada' && (!user.contract_data?.variant || user.contract_data.variant === 'llegada')) {
      const pack = arrivalPackForUser(user);
      if (!pack?.calls_enabled || Date.parse(startAt) >= Date.parse(pack.service_end_at)) {
        return json({ error: !pack?.first_payment_completed ? 'arrival_first_payment_required' : 'arrival_service_ended' }, { statusCode: 403 });
      }
    }

    if (await hasPendingBooking(sb, user.id)) {
      log.warn('rejected', { error_code: 'booking_pending' });
      return json({ error: 'booking_pending' }, { statusCode: 409 });
    }

    const allowance = await bookingAllowance(sb, user);
    if (allowance?.remaining === 0) return json({ error: 'phase_call_limit', call_allowance: allowance }, { statusCode: 409 });
    let details;
    try { details = await bookingDetails(sb, user, body); }
    catch (error) {
      if (error.statusCode) return json({ error: error.message }, { statusCode: error.statusCode });
      throw error;
    }
    if (allowance?.remaining === 1 && body.acknowledge_last_call !== true) {
      return json({ error: 'last_phase_call', call_allowance: allowance }, { statusCode: 409 });
    }

    const advisorEmail = canonicalAdvisorEmail(user.assigned_to);
    if (!advisorEmail) {
      log.warn('rejected', { error_code: 'no_admin_assigned' });
      return json({ error: 'no_admin_assigned' }, { statusCode: 400 });
    }
    const advisor = adminName(advisorEmail);

    const fullName = `${user.nombre || ''} ${user.apellidos || ''}`.trim() || user.email;
    const topic = `${fullName} · ${user.lead_id || user.id}`;
    const agenda = [`Sesión Robin con ${advisor} y ${fullName}.`, details.reason && `Motivo de la llamada:\n${details.reason}`, details.documents.length && `Documentos sobre los que tiene dudas:\n${details.documents.map(document => document.name).join('\n')}`].filter(Boolean).join('\n\n');

    // Revalida el slot inmediatamente antes de crear el evento. La pantalla de
    // disponibilidad puede llevar abierta varios minutos y ya estar obsoleta.
    const requestedStart = new Date(startAt);
    const requestedEnd = new Date(requestedStart.getTime() + durationMin * 60000);
    let currentEvents;
    try {
      currentEvents = await listEvents(
        advisorEmail,
        new Date(requestedStart.getTime() - BOOKING_BUFFER_MS).toISOString(),
        new Date(requestedEnd.getTime() + BOOKING_BUFFER_MS).toISOString()
      );
    } catch (e) {
      log.warn('degraded', { error_code: errorCode(e, 'availability_check_failed') });
      return json({ error: 'availability_check_failed' }, { statusCode: 502 });
    }
    const slot = evaluateSlot(
      currentEvents,
      requestedStart,
      durationMin,
      bookingConfig().availabilityTitle
    );
    if (!slot.available) {
      log.warn('rejected', { error_code: 'slot_unavailable' });
      return json({ error: 'slot_unavailable' }, { statusCode: 409 });
    }

    // 1) Crear evento Meet en el calendario del asesor
    let meeting;
    try {
      meeting = await createMeetEvent({
        advisorEmail,
        summary: topic,
        description: agenda.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
        startAtIso: new Date(startAt).toISOString(),
        durationMin,
        attendees: [user.email].filter(Boolean),
      });
    } catch (e) {
      log.warn('degraded', { error_code: errorCode(e, 'meet_create_failed') });
      return json({ error: 'meet_create_failed', detail: e.message }, { statusCode: 502 });
    }

    const joinUrl = meeting.meetUrl;
    const meetCode = meeting.meetCode || null;
    const eventId = meeting.eventId || null;
    if (!eventId || !/^https:\/\/meet\.google\.com\/[a-z-]+/i.test(String(joinUrl || ''))) {
      try {
        await deleteCalendarEvent(advisorEmail, eventId);
      } catch (cleanupError) {
        log.warn('degraded', { error_code: errorCode(cleanupError, 'calendar_cleanup_failed') });
      }
      log.warn('degraded', { error_code: 'meet_details_missing' });
      return json({ error: 'meet_create_failed' }, { statusCode: 502 });
    }

    // 2) Insertar la reserva. Si Supabase falla, se elimina el evento de Calendar.
    let booking;
    try {
      booking = await insertBookingOrRollback({
        sb,
        advisorEmail,
        eventId,
        removeEvent: deleteCalendarEvent,
        row: {
          user_id: user.id,
          application_phase: Number(user.application_phase) || null,
          reason: details.reason || null,
          documents: details.documents,
          admin_email: advisorEmail,
          topic,
          start_at: new Date(startAt).toISOString(),
          duration_min: durationMin,
          meet_join_url: joinUrl,
          meet_code: meetCode,
          calendar_event_id: eventId,
          status: 'scheduled',
        },
      });
    } catch (persistenceError) {
      if (persistenceError.calendarCleanupError) {
        log.warn('degraded', {
          error_code: errorCode(persistenceError.calendarCleanupError, 'calendar_cleanup_failed'),
        });
      }
      const conflict = isBookingSlotConflict(persistenceError) ? 'slot_unavailable'
        : persistenceError.code === '23P01' && ['booking_pending', 'phase_call_limit', 'booking_phase_changed'].find(code => persistenceError.message?.includes(code));
      if (conflict && !persistenceError.calendarCleanupError) {
        log.warn('rejected', { error_code: conflict });
        return json({ error: conflict, ...(conflict === 'phase_call_limit' ? { call_allowance: await bookingAllowance(sb, user) } : {}) }, { statusCode: 409 });
      }
      console.error('[booking_insert_error]', errorCode(persistenceError, 'booking_insert_failed'));
      throw persistenceError;
    }

    const emailResults = await sendBookingNotifications({
      sb, user, advisor, advisorEmail, joinUrl, startAt, durationMin, fullName, log, booking,
    });

    log.success({ entity_type: 'booking', entity_id: booking.id });
    return json({ ok: true, booking, emails: emailResults });
  } catch (e) {
    log.failure(e, { entity_type: 'booking' });
    return serverError(e);
  }
};
