const { isProAdmin } = require('../../../admin/lib/admin-profiles');
/**
 * GET /api/admin/clients/assign: asesores disponibles para recibir alumnos.
 * POST body: { user_id: string, assigned_to?: email }
 * Sin assigned_to, asigna el cliente al admin de la sesión.
 */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, canUseStudentPortal, normalizeEmail } = require('../../lib/authorization');
const { uuid, email: validEmail } = require('../../lib/validation');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');

exports.handler = async (event) => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return methodNotAllowed(['GET', 'POST']);
  if (event.httpMethod === 'POST' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });

  try {
    const sb = getSupabase();
    const { data: admin, error: e1 } = await sb
      .from('users')
      .select('id, email, username, role, visible_tabs')
      .eq('id', session.uid)
      .single();
    if (e1 || !admin) return json({ error: 'unauthorized' }, { statusCode: 401 });

    const adminEmail = normalizeEmail(admin);
    if (!canUseStudentPortal(admin)) return json({ error: 'forbidden' }, { statusCode: 403 });

    if (event.httpMethod === 'GET') {
      const { data: rows, error } = await sb.from('users')
        .select('id,email,username,nombre,apellidos,role,visible_tabs').order('nombre');
      if (error) throw error;
      const advisors = (rows || []).filter((row) => canUseStudentPortal(row) && validEmail(row.email))
        .map((row) => ({ id: row.id, email: normalizeEmail(row), name: [row.nombre, row.apellidos].filter(Boolean).join(' ') || row.email }));
      return json({ advisors });
    }

    const body = parseJsonBody(event);
    if (!body) return json({ error: 'invalid_json' }, { statusCode: 400 });
    const userId = uuid(body.user_id);
    if (!userId) return json({ error: 'invalid_user_id' }, { statusCode: 400 });
    const assignedTo = body.assigned_to === undefined ? adminEmail : validEmail(body.assigned_to);
    if (!assignedTo) return json({ error: 'invalid_advisor' }, { statusCode: 400 });
    if (assignedTo !== adminEmail) {
      const { data: advisor, error } = await sb.from('users')
        .select('id,email,username,role,visible_tabs').eq('email', assignedTo).maybeSingle();
      if (error) throw error;
      if (!canUseStudentPortal(advisor)) return json({ error: 'invalid_advisor' }, { statusCode: 400 });
    }

    // No permitir asignar a un admin a sí mismo
    const { data: target, error: e2 } = await sb
      .from('users')
      .select('id, role, email, username, assigned_to')
      .eq('id', userId)
      .single();
    if (e2 || !target) return json({ error: 'not_found' }, { statusCode: 404 });

    const targetIsAdmin = isApplicationAdmin(target);
    if (targetIsAdmin) return json({ error: 'cannot_assign_admin' }, { statusCode: 400 });
    if (target.assigned_to && normalizeEmail(target.assigned_to) !== adminEmail && !isProAdmin(admin)) return json({ error: 'only_pro_can_reassign' }, { statusCode: 403 });

    let update = sb
      .from('users')
      .update({ assigned_to: assignedTo, updated_at: new Date().toISOString() })
      .eq('id', userId);
    update = target.assigned_to == null ? update.is('assigned_to', null) : update.eq('assigned_to', target.assigned_to);
    const { data: changed, error: e3 } = await update.select('id').maybeSingle();
    if (e3) throw e3;
    if (!changed) return json({ error: 'assignment_conflict' }, { statusCode: 409 });

    // Reflejar el cliente en la hoja de control de pagos (best-effort, no bloquea).
    await require('../../lib/integration-sync').syncGoogleSheets(sb, userId);
    return json({ ok: true, user_id: userId, assigned_to: assignedTo });
  } catch (e) {
    console.error('admin-client-assign error', e);
    return serverError(e);
  }
};
