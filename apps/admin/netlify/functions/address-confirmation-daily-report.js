const { isMadridEight, sendAddressReports } = require('../../lib/address-confirmation');
const { json } = require('../../lib/http');

exports.scheduleEnabledEnv = 'ADDRESS_CONFIRMATION_REPORT_ENABLED';
exports.handler = async event => {
  let scheduled = event?.netlifyScheduled === true;
  try { scheduled ||= Boolean(JSON.parse(event?.body || '{}').next_run); } catch (_) {}
  if (event?.httpMethod || !scheduled) return json({ error: 'not_found' }, { statusCode: 404 });
  if (process.env.CONTEXT !== 'production' || process.env.ADDRESS_CONFIRMATION_REPORT_ENABLED !== 'true') return json({ skipped: 'disabled' });
  if (!isMadridEight()) return json({ skipped: 'outside_madrid_eight' });
  try {
    const results = await sendAddressReports();
    console.log(JSON.stringify({ operation: 'address_confirmation.daily_report', results }));
    return json({ ok: true, results });
  } catch (_) {
    console.error('[address_confirmation.daily_report] failed');
    return json({ ok: false }, { statusCode: 500 });
  }
};
