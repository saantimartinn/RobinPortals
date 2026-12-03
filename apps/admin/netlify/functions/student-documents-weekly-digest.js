const { isMadridFridayEight, sendStudentDocumentsDigest } = require('../../lib/student-documents-digest');
const { json } = require('../../lib/http');

exports.scheduleEnabledEnv = 'STUDENT_DOCUMENTS_DIGEST_ENABLED';
exports.handler = async event => {
  let scheduled = event?.netlifyScheduled === true;
  try { scheduled ||= Boolean(JSON.parse(event?.body || '{}').next_run); } catch (_) {}
  if (event?.httpMethod || !scheduled) return json({ error: 'not_found' }, { statusCode: 404 });
  if (process.env.CONTEXT !== 'production' || process.env.STUDENT_DOCUMENTS_DIGEST_ENABLED !== 'true') return json({ ok: true, skipped: 'disabled' });
  const now = new Date();
  if (!isMadridFridayEight(now)) return json({ ok: true, skipped: 'outside_madrid_friday_eight' });
  try {
    const result = await sendStudentDocumentsDigest({ now });
    console.log(JSON.stringify({ operation: 'student_documents.weekly_digest', ...result }));
    return json({ ok: true, ...result });
  } catch (_) {
    console.error('[student_documents.weekly_digest] failed');
    return json({ ok: false }, { statusCode: 500 });
  }
};
