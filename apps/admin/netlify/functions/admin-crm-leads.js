const { isTestRecord } = require('../../../../packages/auth/release-test.cjs');
// Netlify handler for /api/admin/crm/leads; it owns the HTTP boundary and hands reusable work to server modules.
const { getSupabase } = require('../../lib/supabase');
const { getAdminSupabase } = require('../../lib/admin-supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { findAdminForSession } = require('../../lib/admin-auth');
const { json, methodNotAllowed, serverError, parseJsonBody, verifyOrigin } = require('../../lib/http');
const { isBlockedLeadName } = require('../../lib/crm-lead-ingest');
const { resolveCrmOwner, syncCrmIdentity } = require('../../lib/crm-identity');
const { randomUUID } = require('node:crypto');
const { listReferralStudents, resolveStudentReferral, assertReferralChoice, grantStudentReferral, grantStudentReferrals } = require('../../lib/student-referrals');

const campaignNameCache = new Map();
const CAMPAIGN_CACHE_MS = 6 * 60 * 60 * 1000;
const LOST_REASONS = new Set(['price', 'more_destinations', 'competition', 'other']);
const CONTACT_ROLES = new Set(['madre', 'padre', 'hijo', 'hija']);
const LEAD_COURSES = new Set(['1º de Bachillerato', '2º de Bachillerato', 'Otros']);

async function requireAdmin(event) {
  const session = readSessionFromEvent(event);
  if (!session) return null;
  return findAdminForSession(getSupabase(), session, 'id,email,username,nombre,apellidos,role');
}

function metaAdId(lead) {
  if (lead.source_payload?.page_url) return null;
  return lead.source_payload?.ad_id || String(lead.campaign_notion_urls?.[0] || '').match(/^meta-ad:(.+)$/)?.[1];
}

async function metaCampaignNames(leads) {
  const version = process.env.META_API_VERSION || 'v26.0';
  const allAdIds = [...new Set(leads.map(metaAdId).filter(Boolean))];
  const names = new Map();
  for (const lead of leads) {
    const adId = metaAdId(lead);
    const storedCampaign = String(lead.source_payload?.campaign_name || lead.campaign_notion_urls?.[0] || '').trim();
    if (adId && storedCampaign && !storedCampaign.startsWith('meta-ad:')) names.set(String(adId), storedCampaign);
  }
  if (!process.env.META_ACCESS_TOKEN) return names;
  const adIds = allAdIds.filter((adId) => {
    if (names.has(String(adId))) return false;
    const cached = campaignNameCache.get(adId);
    if (cached && Date.now() - cached.savedAt < CAMPAIGN_CACHE_MS) { names.set(adId, cached.name); return false; }
    return true;
  });
  for (let index = 0; index < adIds.length; index += 50) {
    const ids = adIds.slice(index, index + 50);
    try {
      const url = new URL(`https://graph.facebook.com/${version}/`);
      url.searchParams.set('ids', ids.join(','));
      url.searchParams.set('fields', 'campaign{name}');
      url.searchParams.set('access_token', process.env.META_ACCESS_TOKEN);
      const response = await fetch(url);
      if (!response.ok) continue;
      const payload = await response.json();
      for (const adId of ids) {
        const name = String(payload?.[adId]?.campaign?.name || '').trim();
        if (name) { names.set(adId, name); campaignNameCache.set(adId, { name, savedAt: Date.now() }); }
      }
    } catch (_) {}
  }
  return names;
}

exports.handler = async (event) => {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(event.httpMethod)) return methodNotAllowed(['GET', 'POST', 'PATCH', 'DELETE']);
  try {
    const admin = await requireAdmin(event);
    if (!admin) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const crm = getAdminSupabase();
    const portal = getSupabase();
    if (event.httpMethod === 'GET') {
      if (event.queryStringParameters?.action === 'referral-students') return json({ students: await listReferralStudents(portal) });
      const { data, error } = await crm.from('crm_leads').select('*')
        .order('source_created_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false, nullsFirst: false });
      if (error) throw error;
      const leads = (data || []).filter((lead) => !isTestRecord(lead));
      const campaignNames = await metaCampaignNames(leads);
      return json({ leads: leads.map((lead) => {
        const adId = metaAdId(lead);
        const campaignName = adId && campaignNames.get(adId);
        return campaignName ? { ...lead, source_payload: { ...(lead.source_payload || {}), campaign_name: campaignName } } : lead;
      }) });
    }
    const body = parseJsonBody(event);
    if (!body) return json({ error: 'invalid_json' }, { statusCode: 400 });
    if (event.httpMethod === 'POST' && body.action === 'return_to_inbox') {
      if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
      if (typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id) || typeof body.fromFuture !== 'boolean') {
        return json({ error: 'invalid_request', detail: 'Falta identificar el lead y su sección de origen.' }, { statusCode: 400 });
      }
      const actor = await syncCrmIdentity(crm, admin);
      const { data, error } = await crm.rpc('return_crm_lead_to_inbox', {
        p_lead_id: body.id, p_from_future: body.fromFuture, p_actor_id: actor.available ? admin.id : null,
      });
      if (error?.code === 'P0002') return json({ error: 'lead_not_found', detail: 'El lead ya no está en esta sección. Recarga la bandeja para comprobarlo.' }, { statusCode: 404 });
      if (error?.code === '22023' || error?.code === '23505') return json({ error: 'lead_changed', detail: 'El lead ya está activo o ha sido asignado. Recarga la bandeja antes de continuar.' }, { statusCode: 409 });
      if (error) throw error;
      return json({ lead: data });
    }
    if (event.httpMethod === 'POST') {
      const isGroup = Array.isArray(body.leads);
      const inputs = isGroup ? body.leads.slice(0, 200) : [body];
      if (inputs.some(input => input.source === 'referral') && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
      if (!inputs.length) return json({ error: 'leads_required' }, { statusCode: 400 });
      if (isGroup && body.leads.length > 200) return json({ error: 'too_many_leads' }, { statusCode: 400 });
      const areas = new Set(['Concreto', 'Psycology', 'Engineering', 'Health', 'International studies', 'Business', 'chemistry']);
      const leadTypes = new Set(['General', 'Delft', 'Llegada', 'Mentoría', 'LATAM', 'ESPECIAL', 'Robin JR']);
      const lifecycles = new Set(['LOST 25-26', 'LOST', '26-27', 'INSIDE', '28-29', '27-28', 'año que viene', '25-26']);
      const taskStatuses = new Set(['Sin empezar', 'En progreso', 'Listo']);
      const allowedSources = new Set(['organic', 'organic_social', 'referral', 'other', 'schools', 'website', 'meta']);
      if (inputs.some((input) => !String(input.name || '').trim())) return json({ error: 'name_required' }, { statusCode: 400 });
      if (inputs.some((input) => isBlockedLeadName(String(input.name || '').trim()))) return json({ error: 'blocked_spam_lead' }, { statusCode: 400 });
      const invalidEnum = inputs.some((input) => (input.area && !areas.has(input.area)) || (input.leadType && !leadTypes.has(input.leadType)) || (input.lifecycle && !lifecycles.has(input.lifecycle)) || (input.taskStatus && !taskStatuses.has(input.taskStatus)) || (input.heat != null && (!Number.isFinite(Number(input.heat)) || Number(input.heat) < 0 || Number(input.heat) > 100)));
      if (invalidEnum) return json({ error: 'invalid_lead_fields' }, { statusCode: 400 });
      if (inputs.some(input => input.source === 'referral' && !input.requestId)) return json({ error: 'referral_request_id_required', detail: 'Vuelve a abrir el formulario para registrar el referido.' }, { statusCode: 400 });
      const referrals = await Promise.all(inputs.map(input => input.source === 'referral'
        ? resolveStudentReferral(portal, input.referrerStudentId, input.email) : null));
      if (inputs.some(input => input.requestId && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.requestId))) return json({ error: 'invalid_request_id' }, { statusCode: 400 });
      const now = new Date().toISOString();
      const actor = await syncCrmIdentity(crm, admin);
      const inserts = await Promise.all(inputs.map(async (input, index) => {
        const name = String(input.name || '').trim();
        const email = String(input.email || '').trim().toLowerCase() || null;
        const phone = String(input.phone || '').trim() || null;
        const schoolName = String(input.schoolName || '').trim() || null;
        const notes = String(input.notes || '').trim() || null;
        const groupName = String(input.groupName || '').trim() || null;
        const source = allowedSources.has(String(input.source || '')) ? String(input.source) : 'other';
        const ownerName = String(input.owner || '').trim();
        const owner = ownerName ? await resolveCrmOwner({ portal, crm, ownerName }) : { available: actor.available, user: null };
        const insert = {
          id: input.requestId || randomUUID(),
          name,
          email, phone, school_name: schoolName,
          area: input.area || null, lead_type: input.leadType || null, lifecycle: input.lifecycle || null, task_status: input.taskStatus || null,
          heat: input.heat == null ? 50 : Number(input.heat),
          comment: notes, body_text: notes,
          crm_stage: 'Por contactar', owner_names: ownerName ? [ownerName] : [],
          is_test: false,
          source_payload: { source, created_via: isGroup ? 'manual_group' : 'manual', created_by: admin.id, ...(input.requestId ? { creation_request_id: input.requestId } : {}), ...(referrals[index] ? { referral: referrals[index] } : {}), ...(input.campaign ? { campaign_name: String(input.campaign).trim() } : {}), ...(groupName ? { manual_group: groupName } : {}), ...(schoolName || source === 'schools' ? { form_name: 'colegios' } : {}) },
          source_created_at: now, source_updated_at: now,
        };
        if (actor.available && owner.available) { insert.updated_by_user_id = admin.id; insert.owner_id = owner.user?.id || null; }
        return insert;
      }));
      const requestedIds = inserts.filter((_, index) => inputs[index].requestId).map(row => row.id);
      let existingRows = [];
      if (requestedIds.length) {
        const existing = await crm.from('crm_leads').select('*').in('id', requestedIds);
        if (existing.error) throw existing.error;
        existingRows = existing.data || [];
      }
      const existingById = new Map(existingRows.map(row => [row.id, row]));
      for (const insert of inserts) {
        const lead = existingById.get(insert.id);
        if (lead && (lead.source_payload?.creation_request_id !== insert.id || lead.source_payload?.created_by !== admin.id
          || lead.name !== insert.name || lead.email !== insert.email || lead.source_payload?.source !== insert.source_payload.source
          || JSON.stringify(lead.source_payload?.referral) !== JSON.stringify(insert.source_payload.referral))) {
          return json({ error: 'request_conflict', detail: 'Este lead ya se guardó con otros datos. Revísalo en su ficha.' }, { statusCode: 409 });
        }
      }
      const missing = inserts.filter(row => !existingById.has(row.id));
      if (missing.length) {
        const inserted = await crm.from('crm_leads').insert(missing).select('*');
        if (inserted.error?.code === '23505') return json({ error: 'request_conflict', detail: 'Otra petición está guardando estos leads. Reintenta para completar el registro.' }, { statusCode: 409 });
        if (inserted.error) throw inserted.error;
        for (const row of inserted.data || []) existingById.set(row.id, row);
      }
      const saved = inserts.map(row => existingById.get(row.id));
      try {
        const credits = await grantStudentReferrals(portal, saved, admin);
        for (const lead of saved) {
          const credit = credits.find(item => item.crm_lead_id === lead.id);
          if (credit) lead.referral_credit = credit;
        }
      } catch (_) {
        return json({ error: 'referral_credit_pending', detail: 'Los leads están guardados, pero falta aplicar el descuento. Reintenta guardar para completarlo sin duplicar los leads.' }, { statusCode: 503 });
      }
      return isGroup ? json({ leads: saved }, { statusCode: 201 }) : json({ lead: saved[0] }, { statusCode: 201 });
    }
    if (event.httpMethod === 'DELETE') {
      const ids = Array.isArray(body.ids) ? body.ids.filter(Boolean).slice(0, 200) : (body.id ? [body.id] : []);
      if (!ids.length) return json({ error: 'invalid_request' }, { statusCode: 400 });
      const { error } = await crm.from('crm_leads').delete().in('id', ids);
      if (error) throw error;
      return json({ ok: true, deleted: ids.length });
    }
    if (!body.id || !body.patch || typeof body.patch !== 'object') return json({ error: 'invalid_request' }, { statusCode: 400 });
    if (body.patch.source_payload && Object.prototype.hasOwnProperty.call(body.patch.source_payload, 'referral')) return json({ error: 'invalid_referral_mutation' }, { statusCode: 400 });
    let referralToGrant = null;
    const lostReason = body.patch.lost_reason == null ? '' : String(body.patch.lost_reason).trim().toLowerCase();
    const lostReasonDetail = body.patch.lost_reason_detail == null ? '' : String(body.patch.lost_reason_detail).trim();
    if (body.patch.crm_stage === 'Lost') {
      if (!LOST_REASONS.has(lostReason)) return json({ error: 'lost_reason_required' }, { statusCode: 400 });
      if (lostReason === 'other' && !lostReasonDetail) return json({ error: 'lost_reason_detail_required' }, { statusCode: 400 });
      if (lostReasonDetail.length > 120) return json({ error: 'lost_reason_detail_too_long' }, { statusCode: 400 });
    }
    if (body.patch.contact_role !== undefined && body.patch.contact_role !== null && !CONTACT_ROLES.has(String(body.patch.contact_role))) {
      return json({ error: 'invalid_contact_role', detail: 'Selecciona madre, padre, hijo o hija.' }, { statusCode: 400 });
    }
    if (body.patch.course !== undefined && !LEAD_COURSES.has(body.patch.course)) {
      return json({ error: 'invalid_course', detail: 'Selecciona 1º de Bachillerato, 2º de Bachillerato u Otros.' }, { statusCode: 400 });
    }
    if (body.patch.source !== undefined || body.patch.lost_reason !== undefined || body.patch.lost_reason_detail !== undefined || body.patch.course !== undefined) {
      const { data: current, error: currentError } = await crm.from('crm_leads').select('source_payload,email').eq('id', body.id).single();
      if (currentError) throw currentError;
      body.patch.source_payload = { ...(current?.source_payload || {}) };
      if (body.patch.source !== undefined) body.patch.source_payload.source = String(body.patch.source || '').trim().toLowerCase() || 'manual';
      if (body.patch.source === 'referral') {
        if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
        const referral = await resolveStudentReferral(portal, body.patch.referrer_student_id, current.email);
        await assertReferralChoice(portal, body.id, referral);
        body.patch.source_payload.referral = referral;
        referralToGrant = referral;
      }
      if (body.patch.lost_reason !== undefined) body.patch.source_payload.lost_reason = lostReason || null;
      if (body.patch.lost_reason_detail !== undefined) body.patch.source_payload.lost_reason_detail = lostReasonDetail || null;
      if (body.patch.course !== undefined) body.patch.source_payload.course = body.patch.course;
      delete body.patch.source;
      delete body.patch.lost_reason;
      delete body.patch.lost_reason_detail;
      delete body.patch.course;
    }
    const allowed = ['owner_names', 'source_payload', 'lead_type', 'crm_stage', 'heat', 'comment', 'contact_role', 'lost_at'];
    const update = Object.fromEntries(Object.entries(body.patch).filter(([key]) => allowed.includes(key)));
    const actor = await syncCrmIdentity(crm, admin);
    if (actor.available) {
      update.updated_by_user_id = admin.id;
      if (update.owner_names !== undefined) {
        const ownerName = Array.isArray(update.owner_names) ? update.owner_names[0] : '';
        const owner = await resolveCrmOwner({ portal, crm, ownerName });
        if (owner.available) update.owner_id = owner.user?.id || null;
      }
    }
    const { data, error } = await crm.from('crm_leads').update(update).eq('id', body.id).select('*').single();
    if (error) throw error;
    if (referralToGrant?.kind === 'student') {
      await grantStudentReferral(portal, data, referralToGrant, admin);
    }
    return json({ lead: data });
  } catch (error) {
    if (error.referralCode) return json({ error: error.referralCode, detail: error.detail }, { statusCode: 400 });
    console.error('admin-crm-leads error', error);
    return serverError(error);
  }
};
