const { setTimeout: pause } = require('node:timers/promises');
const { DECEMBER_WEBINAR_ID, WEBINAR_ID, renderCommercialMessage } = require('./commercial-campaigns');
const { FROM, REPLY_TO, escapeHtml, normalizeEmail, validEmail } = require('./lead-reactivation-content');
const content = require('./webinar-19-12-content.json');

function renderWebinar19(lead, number, unsubscribeUrl) {
  const first = String(lead.name || '').trim().split(/\s+/)[0];
  const name = /^[\p{L}][\p{L}'’-]{1,29}$/u.test(first) ? first : '';
  let html, text, subject;
  if (number <= 6) {
    const piece = content.pre.find(item => item.number === number);
    if (!piece) throw new Error('invalid_message_number');
    subject = piece.subject;
    const paragraphs = piece.paragraphs.map(p => p.replace('Hola {{nombre}},', name ? `Hola ${name},` : 'Hola,'));
    text = paragraphs.join('\n\n') + `\n\n${piece.cta}: ${content.whatsapp}`;
    html = `<html lang="es"><body style="background:#FEFBE5;color:#2D3A64;font:17px/1.6 Arial,sans-serif"><div style="max-width:600px;margin:24px auto;padding:24px"><h1 style="font-size:28px">Project Robin</h1><p style="font-weight:bold">WEBINAR 19 DICIEMBRE · 11:00 HORA DE MADRID</p>${paragraphs.map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')}<p><a style="display:inline-block;background:#ECB450;color:#2D3A64;padding:14px 22px;text-decoration:none;font-weight:bold" href="${escapeHtml(content.whatsapp)}">${escapeHtml(piece.cta)}</a></p>${number === 1 ? '<p style="font-size:12px">Al unirte al grupo, los demás participantes podrán ver tu número de teléfono. Puedes salir cuando quieras.</p>' : ''}</div></body></html>`;
  } else {
    const message = renderCommercialMessage(lead, number - 6, { campaignId: WEBINAR_ID, unsubscribeUrl });
    subject = message.subject;
    html = message.html
      .replace('15 ENERO 2027 · PLAZO GENERAL NUMERUS FIXUS', 'WEBINAR 19 DICIEMBRE 2026 · 11:00 HORA DE MADRID')
      .replace('Te apuntaste al webinar porque', 'Te apuntaste al webinar del sábado 19 de diciembre de 2026 a las 11:00 (hora de Madrid) porque')
      .replaceAll('https://project-robin.com/robin-junior-retarwebinar21-11/', content.booking)
      .replaceAll('https://project-robin.com/retarwebinar21-11/', content.booking)
      .replace('Recibiste este correo por tu inscripción al webinar.', 'Recibiste este correo por tu inscripción al webinar del 19 de diciembre de 2026, a las 11:00 (hora de Madrid).');
    text = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim() + `\n\nReservar llamada: ${content.booking}`;
  }
  const footer = `<p style="font-size:12px">PROJECT ROBIN STUDENTS MOBILITY S.L. · NIF B75355057 · Calle Covarrubias 9, 28010 Madrid, España.<br><a href="${escapeHtml(unsubscribeUrl)}">Dejar de recibir estos correos</a></p>`;
  html = html.replace('</body>', `${footer}</body>`);
  text += `\n\nBaja: ${unsubscribeUrl}`;
  return { from: FROM, reply_to: REPLY_TO, to: normalizeEmail(lead.email), subject, html, text, tag: DECEMBER_WEBINAR_ID };
}

async function runWebinar19({ now, db, calendar, readToken, reply, mailer }) {
  const { rows, readSettings, unsubscribeUrl } = require('./lead-reactivation');
  const settings = await readSettings(db, DECEMBER_WEBINAR_ID);
  if (!settings?.enabled || !settings.activated_at) return { enabled: false, sent: 0 };
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_WEBHOOK_SECRET) return { enabled: true, sent: 0, blocked: 'email_provider_not_configured' };
  const iso = now.toISOString();
  const result = { enabled: true, sent: 0, enrolled: 0, stopped: 0, failed: 0 };
  // The SQL function uses the same canonical event campaign as the CRM tab.
  // Its private settings hold the operator's exclusions; they never enter Git.
  if (now.getTime() < Date.parse(content.eventAt)) {
    const leads = await rows(db.rpc('webinar1912_candidates'));
    for (const lead of leads || []) {
      if (!validEmail(lead.email)) continue;
      const id = await rows(db.rpc('enroll_webinar1912', { p_lead_id: lead.id, p_email: normalizeEmail(lead.email), p_now: iso }));
      if (id) result.enrolled += 1;
    }
  }
  const due = await rows(db.rpc('webinar1912_due', { p_now: iso }));
  let token, bookings;
  for (const item of due || []) {
    const reason = await rows(db.rpc('webinar1912_block', { p_email: item.email, p_lead_id: item.lead_id, p_number: item.message_number }));
    if (reason) {
      await rows(db.rpc('stop_lead_reactivation', { p_enrollment_id: item.enrollment_id, p_reason: reason }));
      result.stopped += 1; continue;
    }
    if (item.message_number > 6) {
      try {
        token ||= await readToken();
        bookings = await calendar(new Date(now.getTime() - 86400000).toISOString(), new Date(now.getTime() + 180 * 86400000).toISOString());
        const booked = bookings.some(b => (b.emails || []).some(e => normalizeEmail(e) === item.email) && Date.parse(b.end || b.start) >= now.getTime());
        if (booked || await reply({ email: item.email, since: item.enrolled_at, accessToken: token, includeOutbound: true })) {
          await rows(db.rpc('stop_lead_reactivation', { p_enrollment_id: item.enrollment_id, p_reason: booked ? 'booking' : 'email_contact' }));
          result.stopped += 1; continue;
        }
      } catch (_) { return { ...result, blocked: 'postwebinar_connections_unavailable' }; }
    }
    const url = unsubscribeUrl({ id: item.enrollment_id, email: item.email });
    const payload = item.payload || {
      ...renderWebinar19(item.recipient, item.message_number, url),
      tags: [{ name: 'campaign', value: DECEMBER_WEBINAR_ID }, { name: 'message_id', value: item.id }],
      headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    };
    const claimed = await rows(db.rpc('claim_webinar1912_message', { p_message_id: item.id, p_payload: payload, p_now: iso }));
    if (!claimed?.length) continue;
    const message = claimed[0];
    // Same provider and idempotency window as the existing commercial worker.
    if (mailer === require('./email').sendEmail) await pause(650);
    const sent = await mailer({ ...message.payload, idempotencyKey: `${DECEMBER_WEBINAR_ID}/${item.enrollment_id}/${item.message_number}`, timeoutMs: 30000 });
    if (!sent.sent && sent.provider_status === 429) {
      await rows(db.from('crm_lead_reactivation_messages').update({ status: 'scheduled', claimed_until: null, first_attempt_at: null, error: sent.provider_code || 'provider_rate_limit' }).eq('id', item.id));
      return { ...result, blocked: sent.provider_code || 'provider_rate_limit' };
    }
    if (sent.sent && sent.id) {
      await rows(db.from('crm_lead_reactivation_messages').update({ status: 'sent', sent_at: new Date().toISOString(), provider_message_id: sent.id, claimed_until: null, error: null }).eq('id', item.id));
      result.sent += 1;
    } else {
      await rows(db.from('crm_lead_reactivation_messages').update({ status: 'review', claimed_until: null, error: sent.provider_code || sent.reason || 'send_unconfirmed' }).eq('id', item.id));
      result.failed += 1;
    }
  }
  return result;
}

module.exports = { renderWebinar19, runWebinar19 };
