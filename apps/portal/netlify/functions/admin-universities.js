const { getSupabase } = require('../../lib/supabase');
const { listDocumentCatalogue, registerDocumentType } = require('../../../../packages/student-documents/document-descriptions.cjs');
const { readSessionFromEvent } = require('../../lib/auth');
const { isApplicationAdmin, normalizeEmail } = require('../../lib/authorization');
const { json, methodNotAllowed, parseJsonBody, serverError, verifyOrigin } = require('../../lib/http');
const { uuid } = require('../../lib/validation');
const { normalizeCareerRequirement } = require('../../lib/career-requirements');
const { universityName, nameKey } = require('../../../../packages/student-documents/university-catalogue.cjs');
const storage = require('../../lib/storage');

exports.handler = async (event) => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return methodNotAllowed(['GET', 'POST']);
  if (event.httpMethod === 'POST' && !verifyOrigin(event)) return json({ error: 'bad_origin' }, { statusCode: 403 });
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  try {
    const sb = getSupabase();
    const { data: actor, error: actorError } = await sb.from('users').select('id,email,username,role').eq('id', session.uid).single();
    if (actorError || !actor) return json({ error: 'unauthorized' }, { statusCode: 401 });
    if (!isApplicationAdmin(actor)) return json({ error: 'forbidden' }, { statusCode: 403 });
    if (event.httpMethod === 'GET') {
      const { data, error } = await sb.from('university_templates').select('*').order('name');
      if (error) throw error;
      return json({ universities: data || [] });
    }
    const body = parseJsonBody(event);
    if (!body) return json({ error: 'invalid_json' }, { statusCode: 400 });
    const id = body.id ? uuid(body.id) : null;
    const name = typeof body.name === 'string' ? universityName(body.name) : '';
    if ((body.id && !id) || !name || name.length > 180 || !nameKey(name) || !Array.isArray(body.required_docs) || body.required_docs.length > 200) return json({ error: 'invalid_university' }, { statusCode: 400 });
    const invalidIndex = body.required_docs.findIndex(item => !item || typeof item !== 'object' || Array.isArray(item));
    if (invalidIndex !== -1) return json({ error: 'invalid_requirement', index: invalidIndex }, { statusCode: 400 });
    let previous = null;
    if (id) {
      const { data, error } = await sb.from('university_templates').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: 'university_not_found' }, { statusCode: 404 });
      previous = data;
      if (body.expected_updated_at !== previous.updated_at) return json({ error: 'edit_conflict' }, { statusCode: 409 });
    }
    const allowedPaths = new Set((previous?.required_docs || []).map(item => item.template_path).filter(Boolean));
    if (body.required_docs.some(item => item.template_path && !item.template_size && !allowedPaths.has(item.template_path))) {
      for (const table of ['career_templates', 'university_templates']) {
        const { data, error } = await sb.from(table).select('required_docs');
        if (error) throw error;
        for (const template of data || []) for (const item of template.required_docs || []) if (item.template_path) allowedPaths.add(item.template_path);
      }
    }
    const required_docs = [];
    for (const [index, raw] of body.required_docs.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json({ error: 'invalid_requirement', index }, { statusCode: 400 });
      const requirement = normalizeCareerRequirement(raw, { university: name });
      if (!requirement.name || requirement.name.length > 500 || (!requirement.deadline && !requirement.no_deadline)) return json({ error: 'invalid_requirement', index }, { statusCode: 400 });
      if (requirement.template_path) {
        const keyPrefix = `career-templates/${actor.id}`;
        if (raw.template_size) {
          if (!storage.pathInsidePrefix(requirement.template_path, keyPrefix)) return json({ error: 'invalid_storage_path' }, { statusCode: 400 });
          const descriptor = storage.uploadDescriptor({ filename: requirement.template_filename, contentType: requirement.template_mime, size: raw.template_size });
          if (!descriptor.ok) return json({ error: descriptor.error }, { statusCode: 400 });
          await storage.verifyUploadedObject(sb, requirement.template_path, { keyPrefix, contentType: descriptor.contentType, size: descriptor.size });
        } else if (!allowedPaths.has(requirement.template_path)) return json({ error: 'invalid_storage_path' }, { statusCode: 400 });
      }
      required_docs.push(requirement);
    }
    const catalogue = await listDocumentCatalogue(sb);
    for (const [index, raw] of body.required_docs.entries()) {
      if (required_docs[index].type !== 'event') await registerDocumentType(sb, required_docs[index], raw.description, catalogue);
    }
    const updated_at = new Date(Math.max(Date.now(), Date.parse(previous?.updated_at || '') + 1 || 0)).toISOString();
    const row = { name, name_key: nameKey(name), required_docs, updated_at };
    const query = id ? sb.from('university_templates').update(row).eq('id', id).eq('updated_at', previous.updated_at)
      : sb.from('university_templates').insert({ ...row, created_by: normalizeEmail(actor) });
    const { data, error } = await query.select('*').maybeSingle();
    if (error?.code === '23505') return json({ error: 'university_exists' }, { statusCode: 409 });
    if (error) throw error;
    if (!data) return json({ error: 'edit_conflict' }, { statusCode: 409 });
    return json({ university: data });
  } catch (error) {
    if (error.statusCode === 400) return json({ error: error.message }, { statusCode: 400 });
    return serverError(error, 'admin.universities');
  }
};
