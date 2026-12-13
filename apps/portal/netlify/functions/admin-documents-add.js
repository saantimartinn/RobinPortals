const { canManageClient } = require('../../lib/client-access');
/**
 * POST /api/admin/documents/add
 * Body: { user_id, name, type?, scope?, university?, required, deadline?, no_deadline?, template_*? }
 * Añade un requisito independiente al alumno o lo propaga a las carreras de una universidad.
 */
const { getSupabase } = require('../../lib/supabase');
const { registerDocumentType } = require('../../../../packages/student-documents/document-descriptions.cjs');
const storage = require('../../lib/storage');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin } = require('../../lib/authorization');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');
const { normalizeDeadline } = require('../../lib/career-requirements');
const { uuid } = require('../../lib/validation');
const { canonicalDocument } = require('../../../../packages/student-documents/document-catalogue.cjs');
const { universityName, nameKey } = require('../../../../packages/student-documents/university-catalogue.cjs');
const { addUniversityRequirement } = require('../../lib/university-requirement-add');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return methodNotAllowed(['POST']);
  if (!verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  const body = parseJsonBody(event);
  if (!body) return json({ error: 'invalid_json' }, { statusCode: 400 });
  const { user_id, name, required = true, template_path, template_filename, template_mime, template_size } = body;
  if (!user_id || !String(name || '').trim()) return json({ error: 'missing_fields' }, { statusCode: 400 });
  if (typeof name !== 'string' || name.trim().length > 500 || (body.type && !['document', 'event'].includes(body.type))) return json({ error: 'invalid_requirement' }, { statusCode: 400 });
  const type = body.type || 'document';
  const university = typeof body.university === 'string' ? universityName(body.university) : '';
  if ((body.scope && !['independent', 'university'].includes(body.scope)) ||
      (body.scope === 'university' && (!university || university.length > 180 || !nameKey(university))) ||
      (body.scope !== 'university' && body.university) || (body.scope === 'university' && body.career_template_id)) {
    return json({ error: 'invalid_scope' }, { statusCode: 400 });
  }
  const careerId = body.career_template_id ? uuid(body.career_template_id) : null;
  if (body.career_template_id && !careerId) return json({ error: 'invalid_career' }, { statusCode: 400 });
  const noDeadline = type === 'document' && body.no_deadline === true;
  const deadline = noDeadline ? null : normalizeDeadline(body.deadline);
  if ((body.no_deadline !== undefined && typeof body.no_deadline !== 'boolean') || (!deadline && !noDeadline)) {
    return json({ error: 'invalid_deadline' }, { statusCode: 400 });
  }
  if (type === 'event' && (template_path || template_filename || template_mime || template_size)) return json({ error: 'invalid_event_template' }, { statusCode: 400 });

  try {
    const sb = getSupabase();
    const { data: admin } = await sb.from('users').select('id, email, username, role').eq('id', session.uid).single();
    if (!admin) return json({ error: 'unauthorized' }, { statusCode: 401 });
    const isAdmin = isApplicationAdmin(admin);
    if (!isAdmin) return json({ error: 'forbidden' }, { statusCode: 403 });
    if (!await canManageClient(sb, admin, user_id)) return json({ error: 'client_not_assigned' }, { statusCode: 403 });
    const { data: target } = await sb.from('users').select('id').eq('id', user_id).single();
    if (!target) return json({ error: 'user_not_found' }, { statusCode: 404 });
    let career = null;
    if (careerId) {
      const { data: assignment, error: assignmentError } = await sb.from('client_careers').select('career_template_id')
        .eq('user_id', target.id).eq('career_template_id', careerId).maybeSingle();
      if (assignmentError) throw assignmentError;
      if (!assignment) return json({ error: 'career_not_assigned' }, { statusCode: 403 });
      const { data: template, error: templateError } = await sb.from('career_templates').select('name,university').eq('id', careerId).single();
      if (templateError) throw templateError;
      career = template;
    }
    const canonical = type === 'event' ? { name: name.trim() }
      : canonicalDocument({ name, instructions: body.instructions }, { university: university || career?.university, careerName: career?.name });

    // La plantilla ya debe existir en Storage mediante una URL de subida firmada.
    if (template_path) {
      const descriptor = storage.uploadDescriptor({
        filename: template_filename,
        contentType: template_mime,
        size: template_size,
      });
      if (!descriptor.ok) return json({ error: descriptor.error }, { statusCode: 400 });
      try {
        await storage.verifyUploadedObject(sb, template_path, {
          keyPrefix: body.scope === 'university' ? `career-templates/${admin.id}` : `${target.id}/templates/${admin.id}`,
          contentType: descriptor.contentType,
          size: descriptor.size,
        });
      } catch (verificationError) {
        if (storage.pathInsidePrefix(template_path, body.scope === 'university' ? `career-templates/${admin.id}` : `${target.id}/templates/${admin.id}`)) {
          await storage.removeObject(sb, template_path);
        }
        return json({ error: verificationError.message || 'invalid_upload' }, { statusCode: 400 });
      }
    }

    const documentType = type === 'document' ? await registerDocumentType(sb, canonical, body.description) : null;
    if (body.scope === 'university') {
      const result = await addUniversityRequirement(sb, admin, university, {
        ...canonical, type, required: !!required, deadline, no_deadline: noDeadline,
        template_path, template_filename, template_mime,
      });
      return json({ ok: true, ...result });
    }
    if (type === 'event') {
      const { data, error } = await sb.from('student_events').insert({ user_id: target.id,
        name: canonical.name, deadline, created_by: admin.id }).select().single();
      if (error) throw error;
      return json({ ok: true, event: data, scope: 'independent' });
    }

    const { data, error } = await sb.from('documents').insert({
      user_id: target.id, name: canonical.name, required: !!required,
      ...(canonical.instructions ? { instructions: canonical.instructions } : {}),
      status: 'required', source: 'admin_custom',
      ...(careerId ? { career_template_id: careerId } : {}),
      deadline, no_deadline: noDeadline,
      template_path,
      template_filename: template_filename || null,
      template_mime: template_mime || null,
    }).select().single();
    if (error) {
      await storage.removeObject(sb, template_path);
      throw error;
    }
    return json({ ok: true, document: { ...data, description: documentType.description } });
  } catch (e) {
    if (e.code === '40001') return json({ error: 'edit_conflict' }, { statusCode: 409 });
    if (e.statusCode === 400) return json({ error: e.message }, { statusCode: 400 });
    return serverError(e);
  }
};
