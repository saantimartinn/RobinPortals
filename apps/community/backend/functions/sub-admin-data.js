/**
 * GET /api/sub-admin/data · Panel de administración de The Robin Plan.
 * Devuelve TODO lo que el panel necesita en una sola llamada:
 *   - users:     suscriptores + agregados (solicitudes, rsvps, suscripción, ciudad)
 *   - events:    community_events completos (eventos, grupos, ofertas, viajes)
 *   - partners:  directorio de partners
 *   - requests:  solicitudes de servicio recientes (con nombre del usuario)
 * Gate: sólo sesión con role='subscriber_admin'.
 */
const { getSupabase } = require('../lib/supabase');
const { readSessionFromEvent } = require('../lib/auth');
const { json, methodNotAllowed, serverError } = require('../lib/http');
const { readApplicationIdentity, canUseRobinPlan } = require('../lib/application-permissions');
const { signedMentorPhotoPaths } = require('../lib/subscriber-avatars');
const { hasClientManagement, sharedGrants } = require('../../../../packages/admin-collaboration/access.cjs');
const { isTestRecord } = require('../../../../packages/auth/release-test.cjs');

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return methodNotAllowed(['GET']);
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  if (session.role !== 'subscriber_admin') return json({ error: 'forbidden' }, { statusCode: 403 });

  try {
    const applicationIdentity = await readApplicationIdentity(event);
    if (!canUseRobinPlan(applicationIdentity)) return json({ error: 'robin_plan_access_denied' }, { statusCode: 403 });
    const sb = getSupabase();

    const [uRes, eRes, pRes, rRes, rsvpRes, dcRes] = await Promise.all([
      sb.from('subscribers')
        .select('id, role, lead_id, nombre, apellidos, email, username, ciudad, subscription_status, subscription_plan, current_period_end, created_at, subscription_started_at, robin_level_override, assigned_to')
        .or('is_subscriber.eq.true,role.eq.subscriber')
        .order('created_at', { ascending: false }),
      sb.from('community_events').select('*').order('sort_order', { ascending: true }).order('starts_at', { ascending: true }),
      sb.from('partners').select('*').order('sort_order', { ascending: true }),
      sb.from('service_requests').select('*').order('created_at', { ascending: false }).limit(300),
      sb.from('event_rsvps').select('user_id, event_id, status'),
      sb.from('discount_codes').select('*').order('created_at', { ascending: false }),
    ]);

    for (const r of [uRes, eRes, pRes, rRes, rsvpRes]) { if (r.error) throw r.error; }
    const discount_codes = dcRes.error ? [] : (dcRes.data || []);

    const hiddenIds = new Set((uRes.data || []).filter(isTestRecord).map(user => user.id));
    const users = (uRes.data || []).filter((u) => u.role !== 'subscriber_admin' && !isTestRecord(u));
    const userIds = users.map((u) => u.id);
    let notesByUser = new Map();
    if (userIds.length) {
      const { data: noteRows, error: notesError } = await sb.from('crm_client_notes').select('user_id,notes').in('user_id', userIds);
      if (notesError && !['42P01', 'PGRST205'].includes(notesError.code)) throw notesError;
      notesByUser = new Map((noteRows || []).map((row) => [row.user_id, row.notes]));
    }
    const requests = (rRes.data || []).filter(row => !hiddenIds.has(row.user_id));
    const rsvps = (rsvpRes.data || []).filter(row => !hiddenIds.has(row.user_id));

    // Agregados por usuario
    const reqByUser = {};
    const openByUser = {};
    requests.forEach((r) => {
      reqByUser[r.user_id] = (reqByUser[r.user_id] || 0) + 1;
      if (r.status === 'open' || r.status === 'in_progress') openByUser[r.user_id] = (openByUser[r.user_id] || 0) + 1;
    });
    const rsvpByUser = {};
    rsvps.forEach((r) => { if (r.status !== 'cancelled') rsvpByUser[r.user_id] = (rsvpByUser[r.user_id] || 0) + 1; });

    const nameById = {};
    const usersOut = users.map((u) => {
      const name = `${u.nombre || ''} ${u.apellidos || ''}`.trim() || u.email || u.username;
      nameById[u.id] = name;
      return {
        ...u,
        crm_notes: notesByUser.get(u.id) || [],
        name,
        requests_total: reqByUser[u.id] || 0,
        requests_open: openByUser[u.id] || 0,
        rsvps_count: rsvpByUser[u.id] || 0,
      };
    });
    const grants = await sharedGrants(applicationIdentity,'community');
    usersOut.forEach(user => { user.can_manage = hasClientManagement(applicationIdentity,user,grants); });

    const requestsOut = requests.map((r) => ({ ...r, user_name: nameById[r.user_id] || r.requester_name || null }));

    // --- Notificaciones enviadas por este panel (created_by = admin) ---
    let notificationsOut = [];
    try {
      const adminKey = session.username || '';
      const { data: notifs } = await sb.from('notifications')
        .select('id, title, content, type, created_by, created_at')
        .eq('created_by', adminKey)
        .order('created_at', { ascending: false }).limit(100);
      const nIds = (notifs || []).map((n) => n.id);
      let recs = [];
      if (nIds.length) {
        const { data: rr } = await sb.from('notification_recipients')
          .select('notification_id, user_id, status, seen_at').in('notification_id', nIds);
        recs = rr || [];
      }
      notificationsOut = (notifs || []).map((n) => {
        const rs = recs.filter((r) => r.notification_id === n.id && !hiddenIds.has(r.user_id));
        const total = rs.length;
        const seen = rs.filter((r) => r.status === 'seen' || r.status === 'accepted').length;
        return { ...n, total, seen };
      });
    } catch (_) { notificationsOut = []; }

    // --- Retos + entregas ---
    let challengesOut = [], submissionsOut = [];
    try {
      const { data: chs } = await sb.from('challenges').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true });
      challengesOut = chs || [];
      const { data: subms } = await sb.from('challenge_submissions').select('*').order('created_at', { ascending: false }).limit(500);
      const chTitle = {}; challengesOut.forEach((c) => { chTitle[c.id] = c.title; });
      submissionsOut = (subms || []).filter(row => !hiddenIds.has(row.user_id)).map((sm) => ({ ...sm, challenge_title: chTitle[sm.challenge_id] || '—', user_name: nameById[sm.user_id] || null }));
    } catch (_) { challengesOut = []; submissionsOut = []; }

    const eventsOut = (eRes.data || []).map((row) => ({ ...row, meta: { ...(row.meta || {}) } }));
    const mentorPaths = eventsOut.map((row) => row.meta?.photo_path).filter(Boolean);
    const mentorUrls = await signedMentorPhotoPaths(sb, mentorPaths);
    eventsOut.forEach((row) => {
      row.meta.photo = mentorUrls.get(row.meta.photo_path) || (String(row.meta.photo || '').startsWith('data:image/') ? row.meta.photo : '');
    });

    const { data: scheduledNotifications } = await sb.from('scheduled_notifications').select('id,title,content,scheduled_at,status,created_at,push_accepted,push_rejected,push_review').order('created_at', { ascending: false }).limit(100);
    return json({
      users: usersOut,
      events: eventsOut,
      partners: pRes.data || [],
      requests: requestsOut,
      discount_codes,
      notifications: notificationsOut,
      scheduled_notifications: scheduledNotifications || [],
      challenges: challengesOut,
      submissions: submissionsOut,
      counts: { users: usersOut.length, events: (eRes.data || []).length, partners: (pRes.data || []).length, requests: requests.length },
    });
  } catch (e) {
    console.error('sub-admin-data error', e);
    return serverError(e);
  }
};
