const { readSessionFromEvent } = require('../../lib/auth');
const { findAdminForSession } = require('../../lib/admin-auth');
const { getSupabase } = require('../../lib/supabase');
const { isProAdmin } = require('../../lib/admin-profiles');
const { json, parseJsonBody, verifyOrigin } = require('../../lib/http');
const { uuid } = require('../../lib/validation');
const { createAddressDemo, prepareAddressCampaign, addressCampaignSummary, activateAddressCampaign, workerToken } = require('../../lib/address-confirmation');

exports.handler = async event => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return json({ error: 'method_not_allowed' }, { statusCode: 405 });
  if (event.httpMethod === 'POST' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  try {
    const admin = await findAdminForSession(getSupabase(), session);
    if (!admin || !isProAdmin(admin)) return json({ error: 'forbidden' }, { statusCode: 403 });
    if (event.httpMethod === 'GET') {
      const id = uuid(event.queryStringParameters?.id);
      return id ? json(await addressCampaignSummary(id)) : json({ error: 'invalid_campaign' }, { statusCode: 400 });
    }
    const body = parseJsonBody(event) || {};
    if (body.action === 'demo') return json(await createAddressDemo({ actor: admin.email }));
    if (body.action === 'prepare') return json(await prepareAddressCampaign({ actor: admin.email }));
    if (body.action !== 'launch' || !uuid(body.campaign_id)) return json({ error: 'invalid_action' }, { statusCode: 400 });
    if (process.env.CONTEXT !== 'production') return json({ error: 'production_required' }, { statusCode: 409 });
    await activateAddressCampaign(body.campaign_id);
    const response = await fetch('https://robinportals.netlify.app/.netlify/functions/admin-address-confirmation-invite-background', {
      method: 'POST', headers: { authorization: `Bearer ${workerToken(body.campaign_id)}` }, signal: AbortSignal.timeout(15000),
    });
    if (response.status !== 202) throw new Error('address_dispatch_failed');
    return json({ queued: true, campaignId: body.campaign_id }, { statusCode: 202 });
  } catch (_) {
    console.error('[address_confirmation.campaign] failed');
    return json({ error: 'address_campaign_unavailable' }, { statusCode: 503 });
  }
};
