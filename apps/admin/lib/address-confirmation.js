const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { getJwtSecret } = require('./auth');
const { getSupabase } = require('./supabase');
const { getJuniorSupabase } = require('./junior-supabase');
const { getAdminSupabase } = require('./admin-supabase');
const { isApplicationAdmin } = require('./authorization');
const { isTestRecord } = require('../../../packages/auth/release-test.cjs');
const { dateKey, TIME_ZONE } = require('../../../packages/time/madrid.cjs');
const { email: validEmail, uuid, stringValue } = require('./validation');
const { sendEmail } = require('./email');
const { renderAddressEmail, renderAddressReport } = require('./address-confirmation-content');

const FROM = 'Project Robin <no-reply@project-robin.com>';
const LINK_AUDIENCE = 'address-confirmation-link';
const WORKER_AUDIENCE = 'address-confirmation-worker';
const REMINDER_INTERVAL_MS = 48 * 60 * 60 * 1000;
const profileDbs = () => ({ portal: getSupabase(), robinjr: getJuniorSupabase() });
async function checked(query) {
  const { data, error } = await query;
  if (error) { const e = new Error(error.message || 'address_confirmation_unavailable'); e.code = error.code; throw e; }
  return data;
}
async function all(db, table, columns = '*', filter = q => q) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const data = await checked(filter(db.from(table).select(columns)).order('id').range(offset, offset + 999).abortSignal(AbortSignal.timeout(15000)));
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}
async function campaignById(id, crm) {
  const campaign = await checked(crm.from('address_confirmation_campaigns').select('*').eq('id', id).maybeSingle());
  if (!campaign) throw new Error('invalid_confirmation_link');
  return campaign;
}
async function campaignRequests(id, dbs) {
  return (await Promise.all(Object.entries(dbs).map(async ([portal, db]) =>
    (await all(db, 'address_confirmation_requests', '*', q => q.eq('campaign_id', id))).map(r => ({ ...r, portal })))))
    .flat().sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
function tokenFor(request, portal) {
  return jwt.sign({ sub: request.id, campaign: request.campaign_id, nonce: request.token_nonce, portal, exp: Math.floor(Date.parse(request.expires_at) / 1000) },
    getJwtSecret(LINK_AUDIENCE), { algorithm: 'HS256', audience: LINK_AUDIENCE, noTimestamp: true });
}
function readToken(token) {
  const claims = jwt.verify(token, getJwtSecret(LINK_AUDIENCE), { audience: LINK_AUDIENCE, algorithms: ['HS256'] });
  if (!uuid(claims.sub) || !uuid(claims.campaign) || !uuid(claims.nonce) || !['portal', 'robinjr'].includes(claims.portal)) throw new Error('invalid_confirmation_link');
  return claims;
}

async function confirmationState(token, { crm = getAdminSupabase(), dbs = profileDbs() } = {}) {
  const claims = readToken(token);
  const campaign = await campaignById(claims.campaign, crm);
  const db = dbs[claims.portal];
  const request = await checked(db.from('address_confirmation_requests').select('*').eq('id', claims.sub).eq('campaign_id', claims.campaign).eq('token_nonce', claims.nonce).maybeSingle());
  if (!request || request.is_test !== campaign.is_test || Date.parse(request.expires_at) <= Date.now() || (!campaign.is_test && campaign.status === 'draft')) throw new Error('invalid_confirmation_link');
  let currentAddress = request.confirmed_address ?? request.original_address;
  if (!request.is_test) {
    const user = await checked(db.from('users').select('direccion').eq('id', request.user_id).maybeSingle());
    if (!user) throw new Error('invalid_confirmation_link');
    currentAddress = String(user.direccion || '').replace(/\r\n?/g, '\n').trim();
  }
  return { request, campaign, currentAddress, token, portal: claims.portal };
}
async function respondToAddress(token, input, deps = {}) {
  const state = await confirmationState(token, deps);
  if (!['confirm', 'update'].includes(input.action)) throw new Error('invalid_action');
  const address = input.action === 'update' ? stringValue(input.address, { min: 8, max: 500 }) : null;
  if (input.action === 'update' && !address) throw new Error('invalid_address');
  if (typeof input.expected_address !== 'string' || input.expected_address.length > 2000) throw new Error('invalid_address');
  const db = (deps.dbs || profileDbs())[state.portal];
  const request = await checked(db.rpc('respond_address_confirmation', { p_request_id: state.request.id, p_nonce: state.request.token_nonce,
    p_action: input.action, p_address: address, p_expected_address: input.expected_address }));
  return { ...state, request, currentAddress: request.confirmed_address };
}

async function createAddressDemo({ actor, crm = getAdminSupabase(), dbs = profileDbs() }) {
  const campaign = await checked(crm.from('address_confirmation_campaigns').insert({ is_test: true, name: 'Prueba de confirmación de dirección', created_by: actor }).select('*').single());
  const request = await checked(dbs.portal.from('address_confirmation_requests').insert({ campaign_id: campaign.id, user_id: null, is_test: true,
    name: 'Manuel', email: 'manuel@project-robin.com', original_address: 'xxx' }).select('*').single());
  const token = tokenFor(request, 'portal');
  return { campaignId: campaign.id, requestId: request.id, ...renderAddressEmail(request, token) };
}

async function prepareAddressCampaign({ actor, crm = getAdminSupabase(), dbs = profileDbs() }) {
  let campaign = await checked(crm.from('address_confirmation_campaigns').select('*').eq('is_test', false).in('status', ['draft', 'active']).maybeSingle());
  if (campaign?.status === 'active') return addressCampaignSummary(campaign.id, { crm, dbs });
  if (!campaign) campaign = await checked(crm.from('address_confirmation_campaigns').insert({ created_by: actor }).select('*').single());
  const testIds = new Set((await all(crm, 'crm_leads', 'id,is_test,source_payload')).filter(isTestRecord).map(l => String(l.id)));
  for (const db of Object.values(dbs)) {
    const users = await all(db, 'users', 'id,email,username,role,lead_id,nombre,apellidos,direccion,contract_data');
    const rows = users.filter(u => !isApplicationAdmin(u) && !isTestRecord(u) && !testIds.has(String(u.lead_id || '')))
      .map(u => ({ campaign_id: campaign.id, user_id: u.id, name: [u.nombre, u.apellidos].filter(Boolean).join(' ').trim() || 'Cliente',
        email: validEmail(u.email) || String(u.email || '').trim() || null, original_address: String(u.direccion || '').trim() }));
    if (rows.length) await checked(db.from('address_confirmation_requests').upsert(rows, { onConflict: 'campaign_id,user_id', ignoreDuplicates: true }));
  }
  return addressCampaignSummary(campaign.id, { crm, dbs });
}
async function addressCampaignSummary(id, { crm = getAdminSupabase(), dbs = profileDbs() } = {}) {
  const campaign = await campaignById(id, crm);
  const requests = await campaignRequests(id, dbs);
  return { campaignId: id, status: campaign.status, isTest: campaign.is_test, total: requests.length,
    confirmed: requests.filter(r => r.status !== 'pending').length, pending: requests.filter(r => r.status === 'pending').length,
    invited: requests.filter(r => r.invited_at).length, missingAddress: requests.filter(r => !r.original_address).length,
    invalidEmail: requests.filter(r => !validEmail(r.email)).length,
    sendFailures: requests.filter(r => r.status === 'pending' && r.last_send_error).length,
    remindersSent: requests.reduce((n, r) => n + Math.max(0, r.email_send_count - 1), 0),
    nextReminderAt: requests.filter(r => r.status === 'pending' && (r.last_emailed_at || r.invited_at))
      .map(r => new Date(Date.parse(r.last_emailed_at || r.invited_at) + REMINDER_INTERVAL_MS).toISOString()).sort()[0] || null };
}
async function activateAddressCampaign(id, { crm = getAdminSupabase(), dbs = profileDbs() } = {}) {
  const campaign = await campaignById(id, crm);
  if (campaign.is_test || campaign.status === 'completed') throw new Error('invalid_campaign');
  const summary = await addressCampaignSummary(id, { crm, dbs });
  if (!summary.total) throw new Error('empty_campaign');
  await checked(crm.from('address_confirmation_campaigns').update({ status: 'active', launched_at: campaign.launched_at || new Date().toISOString() }).eq('id', id));
  return summary;
}
function workerToken(id) {
  return jwt.sign({ campaign: id }, getJwtSecret(WORKER_AUDIENCE), { algorithm: 'HS256', audience: WORKER_AUDIENCE, expiresIn: '5m' });
}
function readWorkerToken(token) {
  const claims = jwt.verify(token, getJwtSecret(WORKER_AUDIENCE), { audience: WORKER_AUDIENCE, algorithms: ['HS256'] });
  if (!uuid(claims.campaign)) throw new Error('invalid_campaign');
  return claims.campaign;
}
function emailDue(request, now) {
  return request.status === 'pending' && !request.is_test &&
    (!request.invited_at || Date.parse(request.last_emailed_at || request.invited_at) + REMINDER_INTERVAL_MS <= now.getTime());
}
async function queueAddressReminders({ now = new Date(), crm = getAdminSupabase(), dbs = profileDbs(), dispatch = fetch } = {}) {
  const campaigns = await all(crm, 'address_confirmation_campaigns', '*', q => q.eq('status', 'active').eq('is_test', false));
  const queued = [];
  for (const campaign of campaigns) {
    if (!campaign.launched_at || !(await campaignRequests(campaign.id, dbs)).some(r => emailDue(r, now))) continue;
    const response = await dispatch('https://robinportals.netlify.app/.netlify/functions/admin-address-confirmation-invite-background', {
      method: 'POST', headers: { authorization: `Bearer ${workerToken(campaign.id)}` }, signal: AbortSignal.timeout(15000),
    });
    if (response.status !== 202) throw new Error('address_dispatch_failed');
    queued.push(campaign.id);
  }
  return queued;
}
async function sendAddressInvitations(id, { crm = getAdminSupabase(), dbs = profileDbs(), mailer = sendEmail, pause = delay, clock = () => new Date() } = {}) {
  const campaign = await campaignById(id, crm);
  if (campaign.is_test || campaign.status !== 'active' || !campaign.launched_at) throw new Error('campaign_not_active');
  let sent = 0, failed = 0, skipped = 0;
  for (const request of await campaignRequests(id, dbs)) {
    if (!emailDue(request, clock())) { skipped++; continue; }
    const db = dbs[request.portal];
    const claimId = randomUUID();
    const claimed = await checked(db.rpc('claim_address_confirmation_email', { p_request_id: request.id, p_claim_id: claimId, p_now: clock().toISOString() }));
    if (!claimed) { skipped++; continue; }
    const finish = (wasSent, providerId = null, error = null) => checked(db.rpc('finish_address_confirmation_email', {
      p_request_id: request.id, p_claim_id: claimId, p_sent: wasSent, p_provider_id: providerId, p_error: error, p_now: clock().toISOString(),
    }));
    try {
      if (!validEmail(claimed.email)) throw new Error('invalid_email');
      const email = renderAddressEmail(claimed, tokenFor(claimed, request.portal), { reminder: claimed.email_send_count > 0 });
      // Another customer can respond while this worker is sending earlier emails.
      const current = await checked(db.from('address_confirmation_requests').select('status').eq('id', request.id).single());
      if (current.status !== 'pending') { await finish(false); skipped++; continue; }
      const result = await mailer({ ...email, to: [claimed.email], from: FROM, tag: claimed.email_send_count > 0 ? 'address_confirmation_reminder' : 'address_confirmation',
        idempotencyKey: `address-confirmation/${id}/${request.portal}/${request.id}/${claimed.email_send_count}`, timeoutMs: 12000 });
      if (!result.sent) throw new Error(result.reason || 'provider_error');
      await finish(true, result.id);
      sent++;
    } catch (error) {
      failed++;
      await finish(false, null, error.message === 'invalid_email' ? 'invalid_email' : 'send_failed');
    }
    await pause(600);
  }
  return { sent, failed, skipped };
}
function isMadridEight(now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' }).format(now) === '08';
}
async function sendAddressReports({ now = new Date(), crm = getAdminSupabase(), dbs = profileDbs(), mailer = sendEmail } = {}) {
  const campaigns = await all(crm, 'address_confirmation_campaigns', '*', q => q.eq('status', 'active').eq('is_test', false));
  const results = [];
  for (const campaign of campaigns) {
    if (!campaign.launched_at) continue;
    const requests = await campaignRequests(campaign.id, dbs);
    if (!requests.length) throw new Error('empty_campaign');
    const report = renderAddressReport(campaign, requests, now);
    const result = await mailer({ to: [campaign.report_email], from: FROM, subject: report.subject, html: report.html, text: report.text,
      tag: 'address_confirmation_daily_report', idempotencyKey: `address-confirmation-report/${campaign.id}/${dateKey(now)}`, timeoutMs: 12000 });
    if (!result.sent) throw new Error('address_report_send_failed');
    await checked(crm.from('address_confirmation_campaigns').update({ last_report_at: now.toISOString(),
      ...(report.complete ? { status: 'completed', completed_at: now.toISOString() } : {}) }).eq('id', campaign.id));
    results.push({ campaignId: campaign.id, confirmed: report.confirmedCount, pending: report.pendingCount, complete: report.complete });
  }
  return results;
}
module.exports = { FROM, LINK_AUDIENCE, WORKER_AUDIENCE, tokenFor, readToken, confirmationState, respondToAddress, createAddressDemo,
  prepareAddressCampaign, addressCampaignSummary, activateAddressCampaign, workerToken, readWorkerToken, sendAddressInvitations, queueAddressReminders, isMadridEight, sendAddressReports };
