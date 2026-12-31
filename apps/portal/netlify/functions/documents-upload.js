const { canManageClient } = require('../../lib/client-access');
/**
 * POST /api/documents/upload
 * Confirma un binario previamente subido con /api/documents/upload-ticket.
 * Body: { id, files: [{ file_path, file_filename, file_mime, file_size }], append?, student_comment? }
 * Also accepts the original single-file fields for existing clients.
 */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, ownsRecord } = require('../../lib/authorization');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');
const { sendEmail } = require('../../lib/email');
const storage = require('../../lib/storage');
const { syncStoredDocumentToDrive } = require('../../lib/document-drive');
const { documentFiles } = require('../../lib/document-files');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return methodNotAllowed(['POST']);
  if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  const body = parseJsonBody(event);
  if (!body) return json({ error: 'invalid_json' }, { statusCode: 400 });

  const { id } = body;
  const incoming = Array.isArray(body.files) ? body.files : [body];
  if (!id || !incoming.length || incoming.some(file => !file?.file_path)) return json({ error: 'missing_fields' }, { statusCode: 400 });
  if (incoming.length > 10 || (body.append != null && typeof body.append !== 'boolean')) return json({ error: 'invalid_files' }, { statusCode: 400 });
  if (new Set(incoming.map(file => file.file_path)).size !== incoming.length) return json({ error: 'invalid_files' }, { statusCode: 400 });
  if (body.student_comment != null && typeof body.student_comment !== 'string') return json({ error: 'invalid_comment' }, { statusCode: 400 });
  const studentComment = (body.student_comment || '').trim();
  if (studentComment.length > 2000) return json({ error: 'comment_too_long' }, { statusCode: 400 });
  const descriptors = incoming.map(file => storage.uploadDescriptor({ filename: file.file_filename, contentType: file.file_mime, size: file.file_size }));
  const invalid = descriptors.find(descriptor => !descriptor.ok);
  if (invalid) return json({ error: invalid.error }, { statusCode: 400 });
  const files = incoming.map((file, index) => ({ file_path: file.file_path, file_filename: descriptors[index].filename, file_mime: descriptors[index].contentType }));

  try {
    const sb = getSupabase();
    const { data: caller } = await sb.from('users')
      .select('id, email, username, role').eq('id', session.uid).single();
    if (!caller) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const isAdmin = isApplicationAdmin(caller);

    const { data: doc, error: documentError } = await sb.from('documents').select('*').eq('id', id).single();
    if (documentError || !doc) return json({ error: 'not_found' }, { statusCode: 404 });
    if (!isAdmin && !ownsRecord(caller, doc)) return json({ error: 'forbidden' }, { statusCode: 403 });
    if (isAdmin && !await canManageClient(sb, caller, doc.user_id)) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
    const previous = documentFiles(doc);
    if (files.every(file => previous.some(old => old.file_path === file.file_path)) && doc.status === 'pending_review') {
      return json({ ok: true, document_id: doc.id, already_confirmed: true });
    }

    const keyPrefix = `${doc.user_id}/${doc.id}`;
    const discardNew = async () => {
      for (const file of files) {
        if (!previous.some(old => old.file_path === file.file_path) && storage.pathInsidePrefix(file.file_path, keyPrefix)) await storage.removeObject(sb, file.file_path);
      }
    };
    const submission = body.append ? [...previous, ...files.filter(file => !previous.some(old => old.file_path === file.file_path))] : files;
    if (submission.length > 10) {
      await discardNew();
      return json({ error: 'too_many_files' }, { statusCode: 400 });
    }
    try {
      for (const [index, file] of files.entries()) await storage.verifyUploadedObject(sb, file.file_path, {
        keyPrefix,
        contentType: descriptors[index].contentType,
        size: descriptors[index].size,
      });
    } catch (verificationError) {
      await discardNew();
      return json({ error: verificationError.message || 'invalid_upload' }, { statusCode: 400 });
    }

    const nowIso = new Date().toISOString();
    let update = sb.from('documents').update({
      ...submission[0],
      additional_files: submission.slice(1),
      status: 'pending_review',
      uploaded_at: nowIso,
      uploaded_by: isAdmin ? 'admin' : 'client',
      student_comment: isAdmin ? null : studentComment || (body.append ? doc.student_comment : null) || null,
      rejection_reason: null,
      validated_at: null,
      validated_by: null,
    }).eq('id', doc.id);
    update = doc.file_path ? update.eq('file_path', doc.file_path) : update.is('file_path', null);
    update = doc.uploaded_at ? update.eq('uploaded_at', doc.uploaded_at) : update.is('uploaded_at', null);
    const { data: updated, error: updateError } = await update.select('id').maybeSingle();
    if (updateError || !updated) {
      await discardNew();
      if (updateError) throw updateError;
      return json({ error: 'document_changed' }, { statusCode: 409 });
    }
    for (const file of previous) if (!submission.some(current => current.file_path === file.file_path)) await storage.removeObject(sb, file.file_path);

    const driveResult = [];
    for (const file of files) {
      try { driveResult.push(await syncStoredDocumentToDrive(sb, { ...doc, ...file }, file.file_path, file.file_filename, file.file_mime)); }
      catch (driveError) { driveResult.push({ ok: false, error: driveError && driveError.message }); }
    }

    let emailResult = null;
    if (!isAdmin) {
      const { data: student } = await sb.from('users')
        .select('nombre, apellidos, email, assigned_to').eq('id', doc.user_id).single();
      if (student && student.assigned_to) {
        const fullName = `${student.nombre || ''} ${student.apellidos || ''}`.trim()
          || student.email || 'Un alumno';
        const docName = doc.name || files[0].file_filename || 'documento';
        const text = `${fullName} ha subido ${docName}.\n\nPuedes revisarlo de forma segura en el panel de Project Robin.`;
        emailResult = await sendEmail({
          to: student.assigned_to,
          subject: `${fullName} ha subido un documento`,
          text,
          html: text.replace(/\n/g, '<br>'),
          tag: 'doc_uploaded',
        });
      }
    }

    return json({ ok: true, document_id: doc.id, email: emailResult, gdrive: driveResult[0] || null });
  } catch (error) {
    return serverError(error, 'documents.upload_confirm');
  }
};
