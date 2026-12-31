const { canManageClient } = require('../../lib/client-access');
// Netlify handler for /api/admin/documents/delete; it owns the HTTP boundary and hands reusable work to server modules.
const { getSupabase } = require('../../lib/supabase');
const storage = require('../../lib/storage');
const { documentFiles } = require('../../lib/document-files');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin } = require('../../lib/authorization');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return methodNotAllowed(['POST']);
  if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  const body = parseJsonBody(event);
  const id = body && body.id;
  if (!id) return json({ error: 'missing_id' }, { statusCode: 400 });
  if (body.type && !['document', 'event'].includes(body.type)) return json({ error: 'invalid_type' }, { statusCode: 400 });
  try {
    const sb = getSupabase();
    const { data: admin } = await sb.from('users').select('id, email, username, role').eq('id', session.uid).single();
    if (!admin) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const isAdmin = isApplicationAdmin(admin);
    if (!isAdmin) return json({ error: 'forbidden' }, { statusCode: 403 });
    if (body.type === 'event') {
      const { data: owner, error: ownerError } = await sb.from('student_events').select('user_id').eq('id', id).maybeSingle();
      if (ownerError) throw ownerError;
      if (!owner || !await canManageClient(sb, admin, owner.user_id)) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
      const { error } = await sb.from('student_events').delete().eq('id', id);
      if (error) throw error;
      return json({ ok: true });
    }
    const { data: documentOwner } = await sb.from('documents').select('user_id').eq('id', id).maybeSingle();
    if (!documentOwner || !await canManageClient(sb, admin, documentOwner.user_id)) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
    // Recuperamos las rutas para limpiar Storage tras borrar la fila.
    const { data: cur } = await sb.from('documents').select('file_path, additional_files, template_path').eq('id', id).single();
    const { error } = await sb.from('documents').delete().eq('id', id);
    if (error) throw error;
    if (cur) {
      for (const file of documentFiles(cur)) await storage.removeObject(sb, file.file_path);
      await storage.removeObject(sb, cur.template_path);
    }
    return json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
};
