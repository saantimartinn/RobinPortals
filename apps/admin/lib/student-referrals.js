const { isApplicationAdmin } = require('./authorization');
const { isTestRecord } = require('../../../packages/auth/release-test.cjs');

const fail = (code, detail) => Object.assign(new Error(detail), { referralCode: code, detail });
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const columns = 'id,lead_id,nombre,apellidos,email,username,role,tipo,origin,contract_data';
const isReferralStudent = user => user && !isApplicationAdmin(user) && !isTestRecord(user)
  && !['application_admin','subscriber_admin'].includes(String(user.role || '').toLowerCase());

async function listReferralStudents(portal) {
  const all = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await portal.from('users').select(columns).order('id').range(offset, offset + 499);
    if (error) throw error;
    all.push(...data); if (data.length < 500) break;
  }
  return all.filter(isReferralStudent).map(user => ({ id: user.id,
    name: [user.nombre, user.apellidos].filter(Boolean).join(' ').trim() || user.email || 'Alumno sin nombre', email: user.email || ''
  })).sort((a,b) => a.name.localeCompare(b.name,'es'));
}

async function resolveStudentReferral(portal, selection, referredEmail) {
  if (selection === 'none') return { kind: 'external' };
  if (!UUID.test(selection || '')) throw fail('referral_selection_required', 'Selecciona el alumno que refiere o «NO VIENE DE UN ALUMNO».');
  const { data: user, error } = await portal.from('users').select(columns).eq('id', selection).maybeSingle();
  if (error) throw error;
  if (!isReferralStudent(user)) throw fail('invalid_referral_student', 'Selecciona un alumno real del portal.');
  if (referredEmail && String(referredEmail).trim().toLowerCase() === String(user.email || '').trim().toLowerCase()) {
    throw fail('self_referral', 'El alumno no puede referirse a sí mismo.');
  }
  return { kind: 'student', student_id: user.id, student_name: [user.nombre,user.apellidos].filter(Boolean).join(' ').trim() || user.email };
}

async function assertReferralChoice(portal, leadId, referral) {
  const { data, error } = await portal.from('student_referral_credits').select('student_id').eq('crm_lead_id', leadId).maybeSingle();
  if (error) throw error;
  if (data && data.student_id !== referral.student_id) throw fail('referral_already_credited', 'Este referido ya tiene un descuento registrado para otro alumno.');
}

async function grantStudentReferral(portal, lead, referral, admin) {
  if (referral.kind === 'external') return null;
  const { data, error } = await portal.rpc('grant_student_referral_credit', {
    p_crm_lead_id: lead.id, p_student_id: referral.student_id, p_created_by: admin.email || admin.username,
  });
  if (error) throw error;
  return data;
}
async function grantStudentReferrals(portal, leads, admin) {
  const referrals = leads.filter(lead => lead.source_payload?.referral?.kind === 'student').map(lead => ({
    crm_lead_id: lead.id, student_id: lead.source_payload.referral.student_id,
  }));
  if (!referrals.length) return [];
  const { data, error } = await portal.rpc('grant_student_referral_credits', { p_referrals: referrals, p_created_by: admin.email || admin.username });
  if (error) throw error;
  return data || [];
}

module.exports = { listReferralStudents, resolveStudentReferral, assertReferralChoice, grantStudentReferral, grantStudentReferrals };
