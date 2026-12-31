/** POST /api/documents/remove-file — Retira la entrega, conservando el requisito y la plantilla. */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, ownsRecord } = require('../../lib/authorization');
const { canManageClient } = require('../../lib/client-access');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');
const { uuid } = require('../../lib/validation');
const storage = require('../../lib/storage');
const { documentFiles } = require('../../lib/document-files');

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return methodNotAllowed(['POST']);
  if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  const body = parseJsonBody(event);
  if (!body) return json({ error: 'invalid_json' }, { statusCode: 400 });
  const id = uuid(body.id);
  if (!id || (body.uploaded_at !== null && (typeof body.uploaded_at !== 'string' || !Number.isFinite(Date.parse(body.uploaded_at))))) {
    return json({ error: 'invalid_params' }, { statusCode: 400 });
  }
  try {
    const sb = getSupabase();
    const { data: caller } = await sb.from('users').select('id,email,username,role').eq('id', session.uid).single();
    if (!caller) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const { data: document, error: documentError } = await sb.from('documents').select('id,user_id,file_path,additional_files,uploaded_at').eq('id', id).maybeSingle();
    if (documentError) throw documentError;
    if (!document) return json({ error: 'not_found' }, { statusCode: 404 });
    const isAdmin = isApplicationAdmin(caller);
    if (!isAdmin && !ownsRecord(caller, document)) return json({ error: 'forbidden' }, { statusCode: 403 });
    if (isAdmin && !await canManageClient(sb, caller, document.user_id)) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
    if (!document.file_path) return json({ ok: true, document_id: id, already_removed: true });
    if ((document.uploaded_at || null) !== body.uploaded_at) return json({ error: 'document_changed' }, { statusCode: 409 });
    const { data: updated, error } = await sb.from('documents').update({
      file_path: null, file_filename: null, file_mime: null, additional_files: [],
      uploaded_at: null, uploaded_by: null, validated_at: null, validated_by: null,
      rejection_reason: null, student_comment: null, status: 'required',
    }).eq('id', id).eq('file_path', document.file_path).eq('uploaded_at', document.uploaded_at).select('id').maybeSingle();
    if (error) throw error;
    if (!updated) return json({ error: 'document_changed' }, { statusCode: 409 });
    for (const file of documentFiles(document)) await storage.removeObject(sb, file.file_path);
    return json({ ok: true, document_id: id });
  } catch (error) { return serverError(error, 'documents.remove_file'); }
};
