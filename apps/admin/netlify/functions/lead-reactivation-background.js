const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../../lib/auth');
const { runReactivation } = require('../../lib/lead-reactivation');
const { getAdminSupabase } = require('../../lib/admin-supabase');
const { rows } = require('../../lib/lead-reactivation');
const { isSendTurn } = require('../../lib/lead-reactivation-content');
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
  const results = [];
  for (const campaignId of CAMPAIGN_IDS) {
    try {
      const result = await runReactivation({ now: new Date(job.run_at), campaignId });
      const state = { last_run_at: new Date().toISOString() };
      if (result.blocked || isSendTurn(new Date(job.run_at)) || result.sent || result.enrolled) state.last_error = result.blocked || null;
      await rows(getAdminSupabase().from('crm_reactivation_settings').update(state).eq('campaign_id', campaignId));
      console.log(JSON.stringify({ operation: 'crm.commercial_campaign', campaign: campaignId, ...result }));
      results.push({ campaign: campaignId, ...result });
    } catch (error) {
      const code = error.code || 'integration_unavailable';
      try { await rows(getAdminSupabase().from('crm_reactivation_settings').update({ last_run_at: new Date().toISOString(), last_error: code }).eq('campaign_id', campaignId)); } catch (_) {}
      console.error(JSON.stringify({ operation: 'crm.commercial_campaign', campaign: campaignId, error: code }));
      results.push({ campaign: campaignId, blocked: code });
    }
  }
  try { await syncWebinarEmailLog(getAdminSupabase()); }
  catch (error) { console.error(JSON.stringify({ operation: 'crm.webinar_sheet_sync', error: error.message })); }
  return json({ campaigns: results });
};
