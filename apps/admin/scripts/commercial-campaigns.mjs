// Read-only by default. Mutations and dispatch require explicit flags.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEnvFile } from '../../../site/dotenv.mjs';
const require = createRequire(import.meta.url);
const app = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : null;
Object.assign(process.env, readEnvFile(resolve(option('--env') || resolve(app, '.env'))));
const { getAdminSupabase } = require('../lib/admin-supabase');
const { getGmailReadAccessToken } = require('../lib/google-gmail');
const { listWebBookings } = require('../lib/google-calendar');
const { sendEmail } = require('../lib/email');
const { CAMPAIGN_ID, TEST_TO, testIdempotencyKey } = require('../lib/lead-reactivation-content');
const { CAMPAIGN_IDS, WEBINAR_ID, renderCommercialMessage } = require('../lib/commercial-campaigns');
const { rows, readSettings, runReactivation } = require('../lib/lead-reactivation');
const db = getAdminSupabase();
if (option('--import-webinar')) {
  const source = JSON.parse(readFileSync(resolve(option('--import-webinar')), 'utf8'));
  const excluded = new Set((source.attendees || []).flatMap(value => String(value).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig) || []).map(value => value.toLowerCase()));
  const audience = source.audience.filter(item => !excluded.has(item.email));
  if (new Set(audience.map(item => item.email)).size !== audience.length || audience.some(item => !Number.isInteger(item.batch) || item.batch < 0 || item.batch > 2 || !Number.isInteger(item.source_row) || item.source_row < 3)) throw new Error('invalid_webinar_audience');
  await rows(db.from('crm_reactivation_settings').update({ audience, updated_at: new Date().toISOString() }).eq('campaign_id', WEBINAR_ID));
  console.log(JSON.stringify({ imported: audience.length, attendeeExclusions: source.audience.length - audience.length, emailsSent: 0 }));
}
if (args.includes('--test')) {
  for (const [campaignId, course] of [[CAMPAIGN_ID, '2º de Bachillerato'], [WEBINAR_ID, '1º de Bachillerato'], [WEBINAR_ID, '2º de Bachillerato']]) {
    const message = renderCommercialMessage({ name: 'Manuel', email: TEST_TO, source_payload: { course } }, 1, { campaignId, test: true, unsubscribeUrl: 'https://project-robin.com/api/admin/crm/reactivation-unsubscribe?test=1' });
    const result = await sendEmail({ ...message, idempotencyKey: testIdempotencyKey(message), timeoutMs: 30000 });
    if (!result.sent || !result.id) throw new Error('test_send_failed');
    console.log(JSON.stringify({ campaignId, course, to: TEST_TO, sent: true, id: result.id }));
    await new Promise(done => setTimeout(done, 700));
  }
}
const problems = [];
if (!process.env.RESEND_API_KEY) problems.push('resend_send_key_missing');
if (!process.env.RESEND_WEBHOOK_SECRET) problems.push('resend_webhook_secret_missing');
try { await getGmailReadAccessToken(); } catch (error) { problems.push(error.code || 'gmail_read_unavailable'); }
try { await listWebBookings(new Date().toISOString(), new Date(Date.now() + 180 * 86400000).toISOString()); } catch (_) { problems.push('calendar_unavailable'); }
const settings = await Promise.all(CAMPAIGN_IDS.map(id => readSettings(db, id)));
if (settings.some(item => !item)) problems.push('migration_missing');
if (!settings.find(item => item?.campaign_id === WEBINAR_ID)?.audience?.length) problems.push('webinar_audience_missing');
const response = await fetch('https://project-robin.com/api/admin/crm/reactivation-unsubscribe?test=1', { signal: AbortSignal.timeout(15000) });
if (!response.ok || !(await response.text()).includes('No estás inscrito')) problems.push('unsubscribe_unavailable');
console.log(JSON.stringify({ mode: args.includes('--run-now') ? 'dispatch-preflight' : args.includes('--activate') ? 'activation-preflight' : 'read-only', problems, campaigns: settings.filter(Boolean).map(({ audience, confirmed_holanda_lead_ids, ...item }) => ({ ...item, audienceCount: audience.length })) }));
if (args.includes('--activate')) {
  if (!args.includes('--approve-test')) throw new Error('test_approval_required');
  if (problems.length) throw new Error('activation_blocked');
  for (const item of settings) await rows(db.from('crm_reactivation_settings').update({ enabled: true, activated_at: item.activated_at || new Date().toISOString(), updated_at: new Date().toISOString(), last_error: null }).eq('campaign_id', item.campaign_id));
  console.log(JSON.stringify({ enabled: true, emailsSent: 0, sendWindow: '20:00–20:59 Europe/Madrid', combinedDailyLimit: 90 }));
}
if (args.includes('--run-now')) {
  if (problems.length) throw new Error('manual_run_blocked');
  if (settings.some(item => !item?.enabled || !item.activated_at)) throw new Error('campaigns_not_active');
  for (const campaignId of CAMPAIGN_IDS) {
    const result = await runReactivation({ campaignId, runNow: true });
    await rows(db.from('crm_reactivation_settings').update({ last_run_at: new Date().toISOString(), last_error: result.blocked || null }).eq('campaign_id', campaignId));
    console.log(JSON.stringify({ campaignId, ...result }));
  }
}
