// Bookings and extensions belong to the phase in which they were requested.
function bookingPhase(user) {
  return Number(user?.application_phase || 1);
}

function baseCallLimit(user) {
  return user?.tipo === 'llegada' ? null : ({ 2: 2, 3: 1 }[bookingPhase(user)] ?? null);
}

async function bookingAllowance(sb, user) {
  const base = baseCallLimit(user);
  if (base === null) return null;
  const phase = bookingPhase(user);
  const [bookings, allowance] = await Promise.all([
    sb.from('bookings').select('id').eq('user_id', user.id).eq('application_phase', phase).neq('status', 'cancelled'),
    sb.from('booking_call_allowances').select('extra_calls, request_status, requested_at').eq('user_id', user.id).eq('application_phase', phase).maybeSingle(),
  ]);
  if (bookings.error) throw bookings.error;
  if (allowance.error) throw allowance.error;
  const used = bookings.data?.length || 0;
  const limit = base + Number(allowance.data?.extra_calls || 0);
  return { phase, used, limit, remaining: Math.max(0, limit - used), request_status: allowance.data?.request_status || null };
}

async function bookingContext(sb, user) {
  const phase = bookingPhase(user);
  const documentsRequired = phase === 3 && user.tipo !== 'llegada';
  let documents = [];
  if (documentsRequired) {
    const result = await sb.from('documents').select('id, name').eq('user_id', user.id).order('created_at', { ascending: true });
    if (result.error) throw result.error;
    documents = (result.data || []).map(({ id, name }) => ({ id, name }));
  }
  return { phase, reason_required: phase !== 1, documents_required: documentsRequired, documents };
}

async function bookingDetails(sb, user, body) {
  const context = await bookingContext(sb, user);
  const fail = (code, statusCode = 400) => { throw Object.assign(new Error(code), { statusCode }); };
  if (body.application_phase != null && Number(body.application_phase) !== context.phase) fail('booking_phase_changed', 409);
  if (body.reason != null && typeof body.reason !== 'string') fail('invalid_booking_reason');
  const reason = (body.reason || '').trim();
  if (context.reason_required && !reason) fail('booking_reason_required');
  if (reason.length > 2000) fail('booking_reason_too_long');
  let documents = [];
  if (context.documents_required) {
    if (!Array.isArray(body.document_ids) || !body.document_ids.length) fail('booking_documents_required');
    if (body.document_ids.length > 100 || body.document_ids.some(id => typeof id !== 'string')) fail('invalid_booking_documents');
    const ids = [...new Set(body.document_ids)];
    documents = context.documents.filter(document => ids.includes(document.id));
    if (documents.length !== ids.length) fail('invalid_booking_documents');
  }
  return { reason, documents };
}

module.exports = { bookingPhase, baseCallLimit, bookingAllowance, bookingContext, bookingDetails };
