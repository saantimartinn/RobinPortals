const jwt = require('jsonwebtoken');
const { setTimeout: pause } = require('node:timers/promises');
const { getAdminSupabase } = require('./admin-supabase');
const { getJwtSecret } = require('./auth');
const { sendEmail } = require('./email');
const { listWebBookings } = require('./google-calendar');
const { getGmailReadAccessToken, hasLeadReply } = require('./google-gmail');
const { CAMPAIGN_ID, DAY, normalizeEmail, madridDate, isSendTurn } = require('./lead-reactivation-content');
const { WEBINAR_ID, DECEMBER_WEBINAR_ID, campaignExclusion, renderCommercialMessage } = require('./commercial-campaigns');
const { readWebinarControls } = require('./webinar-email-log');

const UNSUBSCRIBE_AUDIENCE = 'crm-commercial-unsubscribe';
const BASE_URL = 'https://project-robin.com/api/admin/crm/reactivation-unsubscribe';

function unsubscribeUrl(enrollment) {
  const token = jwt.sign({ sub: enrollment.id, email: enrollment.email }, getJwtSecret(UNSUBSCRIBE_AUDIENCE), { algorithm: 'HS256', audience: UNSUBSCRIBE_AUDIENCE, noTimestamp: true });
  return `${BASE_URL}?token=${encodeURIComponent(token)}`;
}

function readUnsubscribeToken(token) {
  const data = jwt.verify(token, getJwtSecret(UNSUBSCRIBE_AUDIENCE), { algorithms: ['HS256'], audience: UNSUBSCRIBE_AUDIENCE });
  if (!data.sub || !data.email) throw new Error('invalid_unsubscribe_token');
  return data;
}

async function rows(query) {
  const result = await query;
  if (result.error) throw result.error;
  return result.data;
}

async function readSettings(db, campaignId = CAMPAIGN_ID) {
  const result = await db.from('crm_reactivation_settings').select('*').eq('campaign_id', campaignId).maybeSingle();
  if (['42P01', 'PGRST205'].includes(result.error?.code)) return null;
  if (result.error) throw result.error;
  return result.data;
}

async function rpc(db, name, args) { return rows(db.rpc(name, args)); }

async function allRows(db, table, columns = '*') {
  const result = [];
  for (let offset = 0; ; offset += 500) {
    const page = await rows(db.from(table).select(columns).order('id').range(offset, offset + 499));
    result.push(...page);
    if (page.length < 500) return result;
  }
}

async function latestLead(db, id) {
  return rows(db.from('crm_leads').select('*').eq('id', id).maybeSingle());
}

async function humanContact(db, id) {
  const contacts = await rows(db.from('crm_lead_calls').select('id').eq('lead_id', id).limit(1));
  return contacts.length > 0;
}

function activeBooking(bookings, email, now) {
  return bookings.find(booking => (booking.emails || []).some(value => normalizeEmail(value) === email) && Date.parse(booking.end || booking.start) >= now.getTime());
}

// Scheduled worker and explicit operator dispatch. Provider failures fail closed.
async function runReactivation({ now = new Date(), db = getAdminSupabase(), calendar = listWebBookings, readToken = getGmailReadAccessToken, reply = hasLeadReply, mailer = sendEmail, campaignId = CAMPAIGN_ID, sheetControls = readWebinarControls, runNow = false } = {}) {
  if (campaignId === DECEMBER_WEBINAR_ID) return require('./webinar-19-12').runWebinar19({ now, db, calendar, readToken, reply, mailer });
  const settings = await readSettings(db, campaignId);
  if (!settings || !settings.enabled || !settings.activated_at) return { enabled: false, sent: 0 };
  const webinar = campaignId === WEBINAR_ID ? settings : await readSettings(db, WEBINAR_ID);
  const reservedEmails = new Set((webinar?.audience || []).map(item => normalizeEmail(item.email)));
  let controls = null;
  const exclusion = lead => {
    const email = normalizeEmail(lead.email);
    if (controls && !controls.has(email)) return 'webinar_recipient_removed';
    if (controls?.get(email)) return `sheet_${controls.get(email).toLowerCase()}`;
    return campaignExclusion(lead, campaignId, now, reservedEmails);
  };
  if (!process.env.RESEND_API_KEY) throw new Error('reactivation_email_provider_missing');
  const bookings = await calendar(new Date(now.getTime() - DAY).toISOString(), new Date(now.getTime() + 180 * DAY).toISOString());
  const allEnrollments = await allRows(db, 'crm_lead_reactivations');
  const enrollments = allEnrollments.filter(item => item.campaign_id === campaignId);
  const knownLeads = new Set(allEnrollments.map(item => item.lead_id).filter(Boolean));
  const knownEmails = new Set(allEnrollments.map(item => item.email));
  const crmLeads = await allRows(db, 'crm_leads');
  const matchingLead = email => crmLeads.find(lead => normalizeEmail(lead.email) === email);
  const recipient = async item => item.lead_id ? latestLead(db, item.lead_id) : matchingLead(item.email) || item.recipient;
  const suppressed = new Set((await rows(db.from('crm_email_suppressions').select('email'))).map(item => item.email));
  let stopped = 0;
  let booked = 0;
  const stop = async (item, reason) => { await rpc(db, 'stop_lead_reactivation', { p_enrollment_id: item.id, p_reason: reason }); stopped += 1; };
  const live = [];
  // Booking reconciliation still runs if Gmail needs reauthorization, so the CRM
  // can show an actual booking even while sending is unavailable.
  for (const item of enrollments.filter(row => row.status === 'active')) {
    const lead = await recipient(item);
    if (!lead) { await stop(item, 'lead_deleted'); continue; }
    const booking = activeBooking(bookings, item.email, now);
    if (booking || lead.source_payload?.retargeting_reservation) {
      const metadata = booking ? { event_id: booking.eventId, start_at: booking.start, received_at: lead.source_payload?.retargeting_reservation?.received_at || now.toISOString() } : lead.source_payload.retargeting_reservation;
      await rpc(db, 'reactivate_lead_booking', { p_enrollment_id: item.id, p_booking: metadata });
      booked += 1; continue;
    }
    const reason = normalizeEmail(lead.email) !== item.email ? 'email_changed' : suppressed.has(item.email) ? 'suppressed' : exclusion(lead);
    if (reason || lead.id && await humanContact(db, lead.id)) { await stop(item, reason || 'human_contact'); continue; }
    if (settings.ends_on && madridDate(now) > settings.ends_on) { await stop(item, 'campaign_ended'); continue; }
    live.push(item);
  }
  let token;
  try { token = await readToken(); }
  catch (error) { return { enabled: true, sent: 0, booked, stopped, blocked: error.code || 'gmail_read_unavailable' }; }
  if (campaignId === WEBINAR_ID) {
    try { controls = await sheetControls(token); }
    catch (_) { return { enabled: true, sent: 0, booked, stopped, blocked: 'webinar_sheet_unavailable' }; }
    for (const [email, status] of controls) {
      if (status === 'BAJA' && reservedEmails.has(email) && !suppressed.has(email)) {
        await rpc(db, 'suppress_reactivation_email', { p_email: email, p_reason: 'unsubscribe' });
        suppressed.add(email);
      }
    }
  }
  if (!process.env.RESEND_WEBHOOK_SECRET) return { enabled: true, sent: 0, booked, stopped, blocked: 'email_events_not_configured' };
  let enrolled = 0;
  const sendTurn = runNow || isSendTurn(now);
  if (sendTurn && (!settings.ends_on || madridDate(now) <= settings.ends_on)) {
    const leads = campaignId === WEBINAR_ID ? (settings.audience || []).map(item => {
      const current = matchingLead(normalizeEmail(item.email));
      return { ...(current || {}), id: current?.id || null, name: current?.name || item.name, email: item.email, source_payload: { ...current?.source_payload, course: item.course, interests: item.interests, campaign_name: 'Webinar 21-11' }, source_row: item.source_row };
    }) : crmLeads;
    for (const lead of leads) {
      const email = normalizeEmail(lead.email);
      if (lead.id && knownLeads.has(lead.id) || knownEmails.has(email) || suppressed.has(email) || exclusion(lead) || activeBooking(bookings, email, now)) continue;
      if (lead.id && await humanContact(db, lead.id)) continue;
      const id = await rpc(db, 'enroll_commercial_lead', { p_campaign_id: campaignId, p_lead_id: lead.id, p_email: email, p_start_on: madridDate(now), p_recipient: lead });
      if (!id) continue;
      const item = { id, lead_id: lead.id, campaign_id: campaignId, email, recipient: lead, enrolled_at: now.toISOString() };
      live.push(item); if (lead.id) knownLeads.add(lead.id); knownEmails.add(email); enrolled += 1;
    }
  }
  let sent = 0;
  let failed = 0;
  for (const item of live) {
    if (controls && (!controls.has(item.email) || controls.get(item.email))) {
      await stop(item, controls.has(item.email) ? `sheet_${controls.get(item.email).toLowerCase()}` : 'webinar_recipient_removed');
      continue;
    }
    const since = settings.reply_since || item.recipient?.source_created_at || item.enrolled_at;
    if (await reply({ email: item.email, since, accessToken: token, includeOutbound: true })) { await stop(item, 'email_contact'); continue; }
    const messages = await rows(db.from('crm_lead_reactivation_messages').select('*').eq('enrollment_id', item.id).order('message_number'));
    const retrying = messages.some(message => message.status === 'sending' && message.first_attempt_at && now.getTime() - Date.parse(message.first_attempt_at) < 23 * 3600000);
    if (!sendTurn && !retrying) continue;
    const rejected = messages.find(message => ['bounced', 'complained', 'suppressed', 'failed'].includes(message.delivery_status));
    if (rejected) { await rpc(db, 'suppress_reactivation_email', { p_email: item.email, p_reason: rejected.delivery_status }); continue; }
    const next = messages.find(message => message.status !== 'sent');
    if (!next || !['scheduled', 'sending', 'failed'].includes(next.status) || Date.parse(next.scheduled_at) > now.getTime()) continue;
    // Refresh identity, contact state and the calendar immediately before claiming.
    const lead = await recipient(item);
    const reason = !lead ? 'lead_deleted' : normalizeEmail(lead.email) !== item.email ? 'email_changed' : exclusion(lead);
    if (reason || lead?.id && await humanContact(db, lead.id)) { await stop(item, reason || 'human_contact'); continue; }
    const currentBookings = await calendar(new Date(now.getTime() - DAY).toISOString(), new Date(now.getTime() + 180 * DAY).toISOString());
    const booking = activeBooking(currentBookings, item.email, now);
    if (booking) { await rpc(db, 'reactivate_lead_booking', { p_enrollment_id: item.id, p_booking: { event_id: booking.eventId, start_at: booking.start, received_at: now.toISOString() } }); booked += 1; continue; }
    if (await reply({ email: item.email, since, accessToken: token, includeOutbound: true })) { await stop(item, 'email_contact'); continue; }
    const url = unsubscribeUrl(item);
    if (messages.some(message => message.status === 'sent' && message.delivery_status !== 'delivered')) continue;
    const payload = next.payload || { ...renderCommercialMessage(lead, next.message_number, { campaignId, unsubscribeUrl: url }), tags: [{ name: 'campaign', value: campaignId }, { name: 'message_id', value: next.id }], headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
    const claimed = await rpc(db, 'claim_lead_reactivation_message', { p_message_id: next.id, p_payload: payload });
    if (!claimed?.length) continue;
    const message = claimed[0];
    if (mailer === sendEmail) await pause(600);
    const result = await mailer({ ...message.payload, idempotencyKey: `${campaignId}/${item.id}/${message.message_number}`, timeoutMs: 30000 });
    const confirmed = result.sent && result.id;
    if (!confirmed && result.provider_status === 429) {
      await rows(db.from('crm_lead_reactivation_messages').update({ status: 'scheduled', claimed_until: null, first_attempt_at: null, error: 'provider_rate_limit' }).eq('id', message.id));
      return { enabled: true, enrolled, sent, failed, booked, stopped, blocked: 'provider_rate_limit' };
    }
    await rows(db.from('crm_lead_reactivation_messages').update(confirmed
      ? { status: 'sent', sent_at: new Date().toISOString(), provider_message_id: result.id, claimed_until: null, error: null }
      : { status: 'review', claimed_until: null, error: result.reason || 'send_unconfirmed' }).eq('id', message.id));
    if (confirmed) {
      sent += 1;
      if (!messages.some(other => other.message_number > message.message_number && other.status !== 'cancelled')) await rows(db.from('crm_lead_reactivations').update({ status: 'completed' }).eq('id', item.id).eq('status', 'active'));
    } else failed += 1;
  }
  return { enabled: true, enrolled, sent, failed, booked, stopped };
}

module.exports = { unsubscribeUrl, readUnsubscribeToken, rows, readSettings, runReactivation };
