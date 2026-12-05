import catalogue from '../../../../../../packages/student-documents/university-catalogue.cjs';
import { buildDefaultDocs, normalizeCareerRequirement } from '../documents/document-utils.js';
const { UNIVERSITIES, nameKey } = catalogue;
export const { universityName } = catalogue;
const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

export function universityOptions(careers, selected = '') {
  const names = new Map();
  for (const raw of [...UNIVERSITIES.map(([name]) => name), ...careers.map((career) => career.university)]) {
    const name = universityName(raw);
    if (name && !names.has(nameKey(name))) names.set(nameKey(name), name);
  }
  const current = universityName(selected);
  if (current) names.set(nameKey(current), current);
  return [...names.values()].sort(collator.compare);
}

export function groupCareersByUniversity(careers) {
  const groups = new Map();
  for (const career of careers) {
    const name = universityName(career.university);
    const key = nameKey(name);
    if (!groups.has(key)) groups.set(key, { name, careers: [] });
    groups.get(key).careers.push(career);
  }
  return [...groups.values()].sort((a, b) => !a.name ? 1 : !b.name ? -1 : collator.compare(a.name, b.name))
    .map((group) => [group.name, group.careers.sort((a, b) => collator.compare(a.name || '', b.name || ''))]);
}

export function universityTemplate(templates, name) {
  return templates.find(template => nameKey(universityName(template.name)) === nameKey(universityName(name)));
}

export function universityRequirements(university, library, templates) {
  const template = universityTemplate(templates, university);
  if (template) return (template.required_docs || []).map(normalizeCareerRequirement);
  const common = new Set(buildDefaultDocs('grado').map(item => nameKey(item.name)));
  return buildDefaultDocs('grado', university, library).filter(item => !common.has(nameKey(item.name)));
}

export function mergeCareerRequirements(current, incoming) {
  const key = item => `${item.type || 'document'}:${nameKey(item.name)}`;
  const seen = new Set(current.map(key));
  return [...current, ...incoming.filter(item => { if (seen.has(key(item))) return false; seen.add(key(item)); return true; })]
    .map(normalizeCareerRequirement);
}

export function careerRequirementsForUniversity(level, university, library, templates) {
  const defaults = buildDefaultDocs(level, university, library);
  if (!universityTemplate(templates, university)) return defaults;
  const common = new Set(buildDefaultDocs(level).map(item => nameKey(item.name)));
  const own = universityRequirements(university, library, templates);
  const ownDocuments = new Map(own.filter(item => item.type === 'document').map(item => [nameKey(item.name), item]));
  const commonDocs = defaults.filter(item => common.has(nameKey(item.name)))
    .map(item => ownDocuments.get(nameKey(item.name)) || item);
  return mergeCareerRequirements(commonDocs, own);
}
