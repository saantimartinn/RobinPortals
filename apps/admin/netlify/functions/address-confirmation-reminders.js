const { queueAddressReminders } = require('../../lib/address-confirmation');
const { json } = require('../../lib/http');

exports.scheduleEnabledEnv = 'ADDRESS_CONFIRMATION_REMINDERS_ENABLED';
exports.handler = async event => {
  let scheduled = event?.netlifyScheduled === true;
  try { scheduled ||= Boolean(JSON.parse(event?.body || '{}').next_run); } catch (_) {}
  if (event?.httpMethod || !scheduled) return json({ error: 'not_found' }, { statusCode: 404 });
  if (process.env.CONTEXT !== 'production' || process.env.ADDRESS_CONFIRMATION_REMINDERS_ENABLED !== 'true') return json({ skipped: 'disabled' });
  try {
    const queued = await queueAddressReminders();
    console.log(JSON.stringify({ operation: 'address_confirmation.reminders', queued }));
    return json({ ok: true, queued });
  } catch (_) {
    console.error('[address_confirmation.reminders] failed');
    return json({ ok: false }, { statusCode: 500 });
  }
};
