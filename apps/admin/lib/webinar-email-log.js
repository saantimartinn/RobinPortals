const { getGmailReadAccessToken } = require('./google-gmail');
const { WEBINAR_ID } = require('./commercial-campaigns');
const { normalizeEmail } = require('./lead-reactivation-content');
const SHEET_ID = '1tgt1PDnT8WqOw25Pp1ILXoKqPCA7Dv04zyJ05Dc3Mw0';

async function rows(query) {
  const result = await query;
  if (result.error) throw result.error;
  return result.data;
}

// Z is the team's manual BAJA / RESPONDIO / RESERVO / PAUSA control. Never
// overwrite it, and treat any non-empty value as a stop before sending.
async function readWebinarControls(accessToken, request = fetch) {
  const query = new URLSearchParams();
  for (const range of ["'No attendees - email remarketing'!B3:B1000", "'No attendees - email remarketing'!Z3:Z1000"]) query.append('ranges', range);
  const response = await request(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values:batchGet?${query}`, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`webinar_sheet_controls_${response.status}`);
  const data = await response.json();
  if (data.valueRanges?.length !== 2) throw new Error('webinar_sheet_controls_missing');
  const [emails, states] = data.valueRanges.map(range => range.values || []);
  const controls = new Map();
  emails.forEach(([value], index) => {
    const email = normalizeEmail(value);
    if (email) controls.set(email, controls.get(email) || String(states[index]?.[0] || '').trim().toUpperCase());
  });
  return controls;
}

// Fixed cells make retries/overlapping workers idempotent without deleting history.
async function syncWebinarEmailLog(db, { accessToken, request = fetch } = {}) {
  const settings = await rows(db.from('crm_reactivation_settings').select('*').eq('campaign_id', WEBINAR_ID).maybeSingle());
  if (!settings?.audience?.length) return;
  const enrollments = await rows(db.from('crm_lead_reactivations').select('*').eq('campaign_id', WEBINAR_ID));
  const ids = new Set(enrollments.map(item => item.id));
  const messages = [];
  for (let offset = 0; ; offset += 500) {
    const page = await rows(db.from('crm_lead_reactivation_messages').select('*').order('id').range(offset, offset + 499));
    messages.push(...page.filter(item => ids.has(item.enrollment_id)));
    if (page.length < 500) break;
  }
  const data = [{ range: "'POSTWEBINAR_EMAIL_LOG'!I1:J1", values: [['message_id', 'delivery_status']] }];
  settings.audience.forEach((person, index) => {
    const enrollment = enrollments.find(item => item.email === person.email);
    const history = messages.filter(item => item.enrollment_id === enrollment?.id);
    // Y already counts rows whose F status is SENT; keep its formulas and the
    // manual Z dropdown intact. Provider delivery status belongs in log column J.
    for (const message of history.filter(item => item.sent_at || item.status === 'review')) {
      const row = 2 + index * 8 + message.message_number - 1;
      data.push({ range: `'POSTWEBINAR_EMAIL_LOG'!A${row}:J${row}`, values: [[message.sent_at || '', person.email, message.message_number, message.template, /1[º°]?\s*(de\s+)?bach/i.test(person.course) ? 'bach1' : 'bach2', message.sent_at ? 'SENT' : 'REVIEW', person.source_row, message.error || '', message.id, message.delivery_status || '']] });
    }
  });
  const token = accessToken || await getGmailReadAccessToken();
  const response = await request(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values:batchUpdate`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ valueInputOption: 'RAW', data }), signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`webinar_sheet_sync_${response.status}`);
}
module.exports = { syncWebinarEmailLog, readWebinarControls, SHEET_ID };
