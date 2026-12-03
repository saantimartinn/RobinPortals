// Read-only by default. Apply only to the explicitly selected Portal database.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readEnvFile } from '../../../site/dotenv.mjs';
const require = createRequire(import.meta.url);
const { canonicalDocument } = require('../../../packages/student-documents/document-catalogue.cjs');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function planDocumentCatalogue(templates, documents) {
  const careers = new Map(templates.map(career => [career.id, career]));
  const templateChanges = [];
  const documentChanges = [];
  const renames = new Map();
  function record(before, after) {
    if (before === after) return;
    const key = `${before}\n${after}`;
    const row = renames.get(key) || { before, after, occurrences: 0 };
    row.occurrences++;
    renames.set(key, row);
  }
  for (const career of templates) {
    const before = career.required_docs || [];
    const after = before.map(requirement => {
      if (requirement.type === 'event') return requirement;
      const next = canonicalDocument(requirement, { university: career.university, careerName: career.name });
      record(requirement.name, next.name);
      return next;
    });
    if (JSON.stringify(before) !== JSON.stringify(after)) templateChanges.push({ id: career.id, before, after });
  }
  for (const document of documents) {
    const career = careers.get(document.career_template_id);
    const next = canonicalDocument(document, { university: career?.university, careerName: career?.name });
    if (document.name !== next.name || (document.instructions || null) !== (next.instructions || null)) {
      documentChanges.push({ id: document.id,
        before: { name: document.name, instructions: document.instructions || null },
        after: { name: next.name, instructions: next.instructions || null } });
      record(document.name, next.name);
    }
  }
  return { reviewed: { careers: templates.length, documents: documents.length }, templates: templateChanges, documents: documentChanges, renames: [...renames.values()] };
}

const sqlString = value => value == null ? 'null' : `'${String(value).replaceAll("'", "''")}'`;
export function catalogueMigrationSql(plan, { commit = false } = {}) {
  const statements = [];
  for (const row of plan.templates) {
    statements.push(`update public.career_templates set required_docs=${sqlString(JSON.stringify(row.after))}::jsonb where id=${sqlString(row.id)}::uuid and required_docs=${sqlString(JSON.stringify(row.before))}::jsonb;`);
    statements.push("get diagnostics changed=row_count; if changed<>1 then raise exception 'Career changed since audit; rerun the preview'; end if;");
  }
  for (const row of plan.documents) {
    statements.push(`update public.documents set name=${sqlString(row.after.name)},instructions=${sqlString(row.after.instructions)} where id=${sqlString(row.id)}::uuid and name=${sqlString(row.before.name)} and instructions is not distinct from ${sqlString(row.before.instructions)};`);
    statements.push("get diagnostics changed=row_count; if changed<>1 then raise exception 'Document changed since audit; rerun the preview'; end if;");
  }
  const schema = readFileSync(resolve(ROOT, 'apps/portal/supabase/migrations/202612030001_document_instructions.sql'), 'utf8');
  const block = `declare changed integer; begin\n${statements.join('\n')}\nend;`;
  return `begin; set local lock_timeout='5s'; set local statement_timeout='30s';\n${schema}\ndo ${sqlString(block)};\n${commit ? 'commit;' : 'rollback;'}`;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const expected = process.argv.find(argument => argument.startsWith('--expect-url='))?.slice('--expect-url='.length);
  const env = readEnvFile(resolve(ROOT, 'apps/portal/.env'));
  if ((expected && expected !== env.SUPABASE_URL) || (apply && !expected)) throw new Error('Use --expect-url with the exact Portal database URL before applying.');
  const { createClient } = require('../node_modules/@supabase/supabase-js');
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  async function allRows(table, columns) {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.from(table).select(columns).order('id').range(offset, offset + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) return rows;
    }
  }
  const templates = await allRows('career_templates', 'id,name,university,required_docs');
  let documents;
  try { documents = await allRows('documents', 'id,name,career_template_id,instructions'); }
  catch (error) {
    if (error.code !== '42703') throw error;
    documents = await allRows('documents', 'id,name,career_template_id');
  }
  const plan = planDocumentCatalogue(templates, documents);
  const output = resolve(ROOT, '.netlify/document-catalogue-audit');
  mkdirSync(output, { recursive: true });
  const backup = resolve(output, `plan-${new Date().toISOString().replaceAll(':', '-')}.json`);
  writeFileSync(backup, JSON.stringify(plan, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'preview', reviewed: plan.reviewed,
    careersToUpdate: plan.templates.length, documentsToUpdate: plan.documents.length, renames: plan.renames, backup }));
  if (!apply) return;
  const management = readEnvFile(resolve(ROOT, 'apps/admin/.env'));
  const ref = new URL(env.SUPABASE_URL).hostname.split('.')[0];
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${management.SUPABASE_MANAGEMENT_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: catalogueMigrationSql(plan, { commit: true }) }), signal: AbortSignal.timeout(40000),
  });
  if (!response.ok) throw new Error(`Catalogue migration failed: ${response.status} ${await response.text()}`);
  console.log(JSON.stringify({ applied: true, careers: plan.templates.length, documents: plan.documents.length }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
