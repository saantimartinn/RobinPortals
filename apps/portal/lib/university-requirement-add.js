const storage = require('./storage');
const { normalizeCareerRequirement } = require('./career-requirements');
const { normalizeDocumentName } = require('./career-documents');
const { nameKey, universityName } = require('../../../packages/student-documents/university-catalogue.cjs');
const { COMMON_DOCUMENT_NAMES, defaultCareerRequirements } = require('../../../packages/student-documents/document-catalogue.cjs');

const requirementKey = item => `${item.type || 'document'}:${normalizeDocumentName(item.name)}`;

// Appends one requirement; it never replaces existing definitions or student uploads.
async function addUniversityRequirement(sb, actor, university, raw) {
  const name = universityName(university);
  const key = nameKey(name);
  const copiedPaths = [];
  try {
    const [libraryResult, universityResult] = await Promise.all([
      sb.from('career_templates').select('*'),
      sb.from('university_templates').select('*').eq('name_key', key).maybeSingle(),
    ]);
    if (libraryResult.error) throw libraryResult.error;
    if (universityResult.error) throw universityResult.error;
    const library = libraryResult.data || [];
    const previous = universityResult.data;
    const common = new Set(COMMON_DOCUMENT_NAMES.map(nameKey));
    const defaults = defaultCareerRequirements('grado', name, library).filter(item => !common.has(nameKey(item.name)))
      .map(item => normalizeCareerRequirement(item, { university: name }));
    const ownRequirements = previous?.required_docs || defaults;
    const candidate = normalizeCareerRequirement(raw, { university: name });
    const requirement = ownRequirements.find(item => requirementKey(item) === requirementKey(candidate)) || candidate;
    const requiredDocs = ownRequirements.includes(requirement) ? ownRequirements : [...ownRequirements, requirement];
    if (requiredDocs.length > 200) throw Object.assign(new Error('too_many_requirements'), { statusCode: 400 });
    const careers = [];
    const incomingByCareer = new Map();
    for (const career of library.filter(item => nameKey(universityName(item.university)) === key)) {
      const incoming = normalizeCareerRequirement(requirement, { university: name, careerName: career.name });
      const current = career.required_docs || [];
      const existing = current.find(item => requirementKey(item) === requirementKey(incoming));
      incomingByCareer.set(career.id, existing || incoming);
      if (!existing) careers.push({ id: career.id, expected_docs: career.required_docs,
        expected_name: career.name, expected_university: career.university, required_docs: [...current, incoming] });
    }
    const documents = [];
    if (requirement.type !== 'event' && incomingByCareer.size) {
      const assignments = await sb.from('client_careers').select('user_id,career_template_id').in('career_template_id', [...incomingByCareer.keys()]);
      if (assignments.error) throw assignments.error;
      const userIds = [...new Set((assignments.data || []).map(item => item.user_id))];
      const existing = userIds.length ? await sb.from('documents').select('user_id,name').in('user_id', userIds) : { data: [] };
      if (existing.error) throw existing.error;
      const known = new Set((existing.data || []).map(item => `${item.user_id}:${normalizeDocumentName(item.name)}`));
      for (const assignment of assignments.data || []) {
        const doc = incomingByCareer.get(assignment.career_template_id);
        const docKey = `${assignment.user_id}:${normalizeDocumentName(doc.name)}`;
        if (known.has(docKey)) continue;
        known.add(docKey);
        let templatePath = null;
        if (doc.template_path) {
          const copy = await storage.copyObject(sb, doc.template_path, {
            keyPrefix: `${assignment.user_id}/templates`, filename: doc.template_filename || doc.name,
          });
          templatePath = copy.path;
          copiedPaths.push(templatePath);
        }
        documents.push({ user_id: assignment.user_id, career_template_id: assignment.career_template_id,
          name: doc.name, required: doc.required !== false, deadline: doc.deadline || null, no_deadline: doc.no_deadline === true,
          instructions: doc.instructions || null, template_path: templatePath,
          template_filename: doc.template_filename || null, template_mime: doc.template_mime || null });
      }
    }
    const { data, error } = await sb.rpc('append_university_requirement', {
      p_university: { id: previous?.id || null, name, name_key: key, expected_updated_at: previous?.updated_at || null,
        required_docs: requiredDocs, created_by: actor.email || actor.username },
      p_careers: careers, p_documents: documents,
    });
    if (error) throw error;
    const retained = new Set(data.used_template_paths || []);
    await Promise.all(copiedPaths.filter(path => !retained.has(path)).map(path => storage.removeObject(sb, path)));
    const { used_template_paths, ...result } = data;
    return { ...result, university: name, scope: 'university' };
  } catch (error) {
    await Promise.all(copiedPaths.map(path => storage.removeObject(sb, path)));
    throw error;
  }
}

module.exports = { addUniversityRequirement };
