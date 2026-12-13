// Run after 202612130001: node dev/seed-document-catalogue.mjs portal|robinjr.
// Re-running preserves descriptions already entered in the catalogue.
import { createRequire } from 'node:module';
import { readEnvFile } from '../site/dotenv.mjs';
import documentCatalogue from '../packages/student-documents/document-catalogue.cjs';
const require = createRequire(new URL('../apps/admin/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');
const { canonicalDocument, documentTypeKey, documentNameSuggestions, defaultDocumentNames } = documentCatalogue;
const app = process.argv[2];
if (!['portal', 'robinjr'].includes(app)) throw new Error('Specify portal or robinjr');
const env = readEnvFile('apps/admin/.env');
const db = createClient(app === 'portal' ? env.SUPABASE_URL : env.ROBIN_JR_SUPABASE_URL,
  app === 'portal' ? env.SUPABASE_SERVICE_ROLE_KEY : env.ROBIN_JR_SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
async function all(table, columns) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from(table).select(columns).range(offset, offset + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}
const careers = await all('career_templates', 'id,name,university,required_docs');
const names = [...documentNameSuggestions(), ...defaultDocumentNames('maestria')].map(name => ({ name }));
for (const career of careers) for (const doc of career.required_docs || []) {
  if (doc.type !== 'event') names.push(canonicalDocument(doc, { university: career.university, careerName: career.name }));
}
for (const doc of await all('documents', 'name,career_template_id')) {
  const career = careers.find(c => c.id === doc.career_template_id);
  names.push(canonicalDocument(doc, { university: career?.university, careerName: career?.name }));
}
if (app === 'portal') for (const university of await all('university_templates', 'name,required_docs')) {
  for (const doc of university.required_docs || []) if (doc.type !== 'event') names.push(canonicalDocument(doc, { university: university.name }));
}
const rows = new Map();
for (const doc of names) {
  const name = doc.name.trim(), name_key = documentTypeKey(name);
  if (name_key) rows.set(name_key, { name_key, name, description: '', legacy: true });
}
const { error } = await db.from('document_catalogue').upsert([...rows.values()], { onConflict: 'name_key', ignoreDuplicates: true });
if (error) throw error;
console.log(`${app}: ${rows.size} document types registered; existing descriptions preserved.`);
