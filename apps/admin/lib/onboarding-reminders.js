const { getSupabase } = require('./supabase');
const { getJuniorSupabase } = require('./junior-supabase');
const { getAdminSupabase } = require('./admin-supabase');
const { isApplicationAdmin } = require('./authorization');
const { isTestRecord } = require('../../../packages/auth/release-test.cjs');
const { email: validEmail } = require('./validation');
const { sendEmail } = require('./email');

const FROM = 'Project Robin <no-reply@project-robin.com>';
const clock = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function madridParts(now) {
  return Object.fromEntries(clock.formatToParts(now).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}
function isMadridSevenPm(now = new Date()) {
  return madridParts(now).hour === '19';
}
function reminderDateKey(now = new Date()) {
  const { year, month, day } = madridParts(now);
  return `${year}-${month}-${day}`;
}

async function pendingOnboarding(users, portal, excludedLeadIds = []) {
  const { nextOnboardingStep, ONBOARDING_STEPS } = await import('../../../packages/onboarding/flow.mjs');
  const excluded = new Set(excludedLeadIds.map(String));
  const reminders = [];
  for (const user of users) {
    if (isApplicationAdmin(user) || isTestRecord(user) || excluded.has(String(user.lead_id || ''))) continue;
    const email = validEmail(user.email);
    const step = nextOnboardingStep(user);
    if (!email || !step) continue;
    reminders.push({ userId: user.id, email, name: String(user.nombre || '').trim(), portal,
      nextStep: ONBOARDING_STEPS.find(item => item.key === step).label });
  }
  return reminders;
}

async function paged(db, table, columns) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from(table).select(columns).order('id').range(offset, offset + 999).abortSignal(AbortSignal.timeout(10000));
    if (error) throw new Error(`Could not read ${table}: ${error.code}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function collectOnboardingReminders({ portalDb = getSupabase(), juniorDb = getJuniorSupabase(), crmDb = getAdminSupabase() } = {}) {
  const columns = 'id,lead_id,email,username,role,nombre,contract_data,requires_onboarding,tipo,origin,dni_completed,contract_signed,pago_completed,profile_completed';
  const [leads, portalUsers, juniorUsers] = await Promise.all([
    paged(crmDb, 'crm_leads', 'id,is_test,source_payload'),
    paged(portalDb, 'users', columns),
    paged(juniorDb, 'users', columns),
  ]);
  const excluded = leads.filter(isTestRecord).map(lead => lead.id);
  return (await Promise.all([pendingOnboarding(portalUsers, 'portal', excluded), pendingOnboarding(juniorUsers, 'robinjr', excluded)])).flat();
}

function renderOnboardingReminder({ name = '', portal = 'portal', nextStep = 'Tu solicitud' }, { demo = false } = {}) {
  const greeting = name ? `¡Hola, ${name}! 👋` : '¡Hola! 👋';
  const url = `https://project-robin.com/${portal === 'robinjr' ? 'robinjr' : 'portal'}/`;
  const subject = `${demo ? '[PRUEBA] ' : ''}Completa tu onboarding y empecemos con Robin`;
  const text = `${demo ? 'PRUEBA · Ejemplo de recordatorio, sin modificar tu cuenta.\n\n' : ''}${greeting}\n\nTu onboarding de Robin sigue pendiente. Complétalo hoy para que podamos avanzar contigo y preparar los siguientes pasos.\n\nTu siguiente paso: ${nextStep}.\n\nEntra en tu portal y continúa desde donde lo dejaste:\n${url}\n\nSi tienes alguna duda o hay algo que te impide terminar, contacta con tu asesor. Estamos aquí para ayudarte.\n\nEl equipo de Robin\n\nEste recordatorio se envía mientras tu onboarding esté pendiente. Al completarlo, dejarás de recibirlo.`;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#FEFBE5;color:#2D3A64;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">Continúa desde donde lo dejaste y completa tu registro en Robin.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:12px;overflow:hidden">
<tr><td style="padding:28px 24px;background:#2D3A64;color:#FEFBE5"><div style="font-size:36px;font-weight:700">Robin<span style="color:#ECB450">.</span></div><h1 style="margin:18px 0 0;font-size:27px;line-height:1.25;color:#FEFBE5">Tu próximo paso<br>empieza aquí.</h1></td></tr>
<tr><td style="padding:28px 24px">
${demo ? '<p style="margin:0 0 20px;padding:12px;background:#FCF2D3;font-size:13px;line-height:1.5">PRUEBA · Ejemplo de recordatorio, sin modificar tu cuenta.</p>' : ''}
<p style="margin:0 0 16px;font-size:20px;font-weight:700">${escapeHtml(greeting)}</p>
<p style="margin:0 0 20px;font-size:16px;line-height:1.65">Tu onboarding de Robin sigue pendiente. <strong>Complétalo hoy</strong> para que podamos avanzar contigo y preparar los siguientes pasos.</p>
<p style="margin:0 0 24px;padding:16px;background:#F6F3E0;border-radius:6px;font-size:15px;line-height:1.6">Tu siguiente paso:<br><strong>${escapeHtml(nextStep)}</strong></p>
<p style="margin:0 0 14px;font-size:15px;line-height:1.6">Entra en tu portal y continúa desde donde lo dejaste:</p>
<a href="${url}" style="display:block;padding:16px 12px;background:#ECB450;border-radius:6px;color:#2D3A64;font-size:16px;font-weight:700;line-height:22px;text-decoration:none;text-align:center">Continuar mi onboarding</a>
<p style="margin:24px 0 20px;font-size:15px;line-height:1.65">Si tienes alguna duda o hay algo que te impide terminar, contacta con tu asesor. Estamos aquí para ayudarte.</p>
<p style="margin:0;font-size:15px;font-weight:700">El equipo de Robin</p>
</td></tr><tr><td style="padding:20px 24px;background:#F6F3E0;color:#4E5979;font-size:12px;line-height:1.6">Este recordatorio se envía mientras tu onboarding esté pendiente. Al completarlo, dejarás de recibirlo.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}

async function sendOnboardingReminders({ now = new Date(), collect = collectOnboardingReminders, mailer = sendEmail } = {}) {
  const reminders = await collect();
  let sent = 0, failed = 0;
  for (const reminder of reminders) {
    try {
      const result = await mailer({ to: [reminder.email], from: FROM, ...renderOnboardingReminder(reminder),
        tag: 'onboarding_daily_reminder', idempotencyKey: `onboarding-reminder/${reminderDateKey(now)}/${reminder.portal}/${reminder.userId}`, timeoutMs: 12000 });
      if (result.sent) sent++;
      else failed++;
    } catch (_) { failed++; }
  }
  return { eligible: reminders.length, sent, failed };
}

module.exports = { FROM, isMadridSevenPm, reminderDateKey, pendingOnboarding, collectOnboardingReminders, renderOnboardingReminder, sendOnboardingReminders };
