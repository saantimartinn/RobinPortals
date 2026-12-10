const { readWorkerToken, sendAddressInvitations } = require('../../lib/address-confirmation');
const { json } = require('../../lib/http');

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return json({ error: 'not_found' }, { statusCode: 404 });
  if (process.env.CONTEXT !== 'production') return json({ error: 'production_required' }, { statusCode: 409 });
  let id;
  try { id = readWorkerToken(String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer /, '')); }
  catch (_) { return json({ error: 'unauthorized' }, { statusCode: 401 }); }
  try {
    const result = await sendAddressInvitations(id);
    console.log(JSON.stringify({ operation: 'address_confirmation.invitations', campaignId: id, ...result }));
    return json(result);
  } catch (_) {
    console.error('[address_confirmation.invitations] failed');
    return json({ error: 'address_invitation_failed' }, { statusCode: 500 });
  }
};
