const { isMadridSevenPm, sendOnboardingReminders } = require('../../lib/onboarding-reminders');
const { json } = require('../../lib/http');

exports.scheduleEnabledEnv = 'ONBOARDING_REMINDERS_ENABLED';
exports.handler = async event => {
  let scheduled = event?.netlifyScheduled === true;
  try { scheduled ||= Boolean(JSON.parse(event?.body || '{}').next_run); } catch (_) {}
  if (event?.httpMethod || !scheduled) return json({ error: 'not_found' }, { statusCode: 404 });
  if (process.env.CONTEXT !== 'production' || process.env.ONBOARDING_REMINDERS_ENABLED !== 'true') return json({ ok: true, skipped: 'disabled' });
  const now = new Date();
  if (!isMadridSevenPm(now)) return json({ ok: true, skipped: 'outside_madrid_nineteen' });
  try {
    const result = await sendOnboardingReminders({ now });
    console.log(JSON.stringify({ operation: 'onboarding.daily_reminders', ...result }));
    return json({ ok: result.failed === 0, ...result }, { statusCode: result.failed ? 500 : 200 });
  } catch (_) {
    console.error('[onboarding.daily_reminders] failed');
    return json({ ok: false }, { statusCode: 500 });
  }
};
