const { CAMPAIGN_ID, FROM, REPLY_TO, TEST_TO, validEmail, normalizeEmail, escapeHtml, ineligibleReason, renderMessage, templates } = require('./lead-reactivation-content');
const { isFirstBachillerato } = require('./crm-lead-ingest');
const webinarTemplates = require('./postwebinar-templates.json');
const WEBINAR_ID = 'webinar-20261121-v1';
const DECEMBER_WEBINAR_ID = 'webinar-20261219-v1';
const CAMPAIGN_IDS = [DECEMBER_WEBINAR_ID, WEBINAR_ID, CAMPAIGN_ID];

function isWebinarLead(lead) {
  const p = lead.source_payload || {};
  return String(p.campaign_name || lead.campaign_notion_urls?.[0] || '').trim().toLowerCase() === 'webinar 21-11'
    || /\/(?:webinar|webianr)21-11\/?(?:[?#]|$)/i.test(p.page_url || '');
}

function campaignExclusion(lead, campaignId, now, reservedEmails = new Set()) {
  if (campaignId === CAMPAIGN_ID) {
    if (isWebinarLead(lead) || reservedEmails.has(normalizeEmail(lead.email))) return 'webinar_priority';
    return ineligibleReason(lead, now);
  }
  const p = lead.source_payload || {};
  if (lead.is_test || p.simulated || p.is_test) return 'test';
  if (!validEmail(lead.email)) return 'invalid_email';
  if (p.unsubscribed || p.opt_out || p.bounced || p.complained) return 'suppressed';
  if (lead.inside_at || lead.first_payment_received || p.target_user_id || Object.values(p.portal_accounts || {}).some(Boolean)) return 'converted';
  if ((lead.crm_stage || 'Por contactar') !== 'Por contactar' || /^(LOST|INSIDE)/i.test(lead.lifecycle || '')) return 'closed_or_contacted';
  if ((lead.owner_names || []).some(value => String(value).trim())) return 'assigned';
  if (lead.contact_at) return 'human_contact';
  if (p.retargeting_reservation) return 'booking';
  if (p.commercial_sequence && p.commercial_sequence !== WEBINAR_ID) return 'other_sequence';
  return null;
}

function renderCommercialMessage(lead, number, { campaignId = CAMPAIGN_ID, unsubscribeUrl, test = false } = {}) {
  if (campaignId === CAMPAIGN_ID) return renderMessage(lead, number, { unsubscribeUrl, test });
  if (campaignId !== WEBINAR_ID) throw new Error('invalid_campaign');
  const course = String(lead.source_payload?.course || lead.course || '');
  const segment = isFirstBachillerato(course) && !/2[º°]?\s*(?:de\s+)?bach/i.test(course) ? 'bach1' : 'bach2';
  const template = webinarTemplates.find(t => t.number === number && t.segment === segment);
  if (!template) throw new Error('invalid_message_number');
  const url = new URL(unsubscribeUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid_unsubscribe_url');
  const first = String(lead.name || '').trim().split(/\s+/)[0];
  const greeting = /^[\p{L}][\p{L}'’-]{1,29}$/u.test(first) ? ` ${first}` : '';
  const interest = String(lead.source_payload?.interests || '').trim();
  const personal = interest.length <= 100 && /^[\p{L}\p{N}\s,./()+&-]+$/u.test(interest) ? `Nos contaste que te interesa ${interest}. Podemos revisar tus opciones en una llamada.` : '';
  const values = { SALUDO: escapeHtml(greeting), BLOQUE_PERSONALIZADO: escapeHtml(personal), UNSUBSCRIBE_URL: escapeHtml(url.href) };
  let html = template.html.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error('unknown_template_placeholder');
    return values[key];
  });
  if (test) html = html.replace(/(<body[^>]*>)/, '$1<p style="padding:16px;text-align:center">PRUEBA · No estás inscrito en esta secuencia.</p>');
  const text = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim() + `\n\nReservar llamada: ${template.landing}\nBaja: ${url.href}`;
  return { from: FROM, reply_to: REPLY_TO, to: test ? TEST_TO : normalizeEmail(lead.email), subject: `${test ? '[PRUEBA WEBINAR] ' : ''}${template.subject}`, html, text, tag: WEBINAR_ID };
}

module.exports = { WEBINAR_ID, DECEMBER_WEBINAR_ID, CAMPAIGN_IDS, isWebinarLead, campaignExclusion, renderCommercialMessage, webinarTemplates, templates };
