const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../../lib/auth');
const { runReactivation } = require('../../lib/lead-reactivation');
const { getAdminSupabase } = require('../../lib/admin-supabase');
const { rows } = require('../../lib/lead-reactivation');
const { CAMPAIGN_ID } = require('../../lib/lead-reactivation-content');
const { CAMPAIGN_IDS } = require('../../lib/commercial-campaigns');
const { syncWebinarEmailLog } = require('../../lib/webinar-email-log');
const { json } = require('../../lib/http');

exports.handler = async event => {
  if (process.env.CONTEXT !== 'production') return json({ skipped: 'not_production' });
  let job;
  try {
    const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer /, '');
    job = jwt.verify(token, getJwtSecret('crm-reactivation-worker'), { audience: 'crm-reactivation-worker', algorithms: ['HS256'] });
    if (!Number.isFinite(Date.parse(job.run_at))) throw new Error('invalid_run');
  } catch (_) { return json({ error: 'unauthorized' }, { statusCode: 401 }); }
  try {
    const results = [];
    for (const campaignId of CAMPAIGN_IDS) {
      const result = await runReactivation({ now: new Date(job.run_at), campaignId });
      await rows(getAdminSupabase().from('crm_reactivation_settings').update({ last_run_at: new Date().toISOString(), last_error: result.blocked || null }).eq('campaign_id', campaignId));
      console.log(JSON.stringify({ operation: 'crm.commercial_campaign', campaign: campaignId, ...result }));
      results.push({ campaign: campaignId, ...result });
    }
    try { await syncWebinarEmailLog(getAdminSupabase()); }
    catch (error) { console.error(JSON.stringify({ operation: 'crm.webinar_sheet_sync', error: error.message })); }
    const result = { campaigns: results };
    return json(result);
  } catch (error) {
    try { await rows(getAdminSupabase().from('crm_reactivation_settings').update({ last_run_at: new Date().toISOString(), last_error: error.code || 'integration_unavailable' }).eq('campaign_id', CAMPAIGN_ID)); } catch (_) {}
    throw error;
  }
};
