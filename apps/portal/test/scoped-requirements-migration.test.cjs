const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const { PGlite } = createRequire(resolve(__dirname, '../../admin/package.json'))('@electric-sql/pglite');
const uid = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

test('la migración guarda eventos y propaga requisitos de forma atómica, privada e idempotente', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table users(id uuid primary key);
    create table career_templates(id uuid primary key, required_docs jsonb, name text, university text);
    create table documents(id uuid primary key default gen_random_uuid(), user_id uuid references users,
      career_template_id uuid references career_templates, name text, required boolean, status text, source text,
      deadline date, no_deadline boolean, instructions text, template_path text, template_filename text, template_mime text);
    grant select,insert,update on documents,career_templates to service_role;
  `);
  const universityMigration = readFileSync(resolve(__dirname, '../supabase/migrations/202612040002_create_university_templates.sql'), 'utf8');
  const migration = readFileSync(resolve(__dirname, '../supabase/migrations/202612040003_add_scoped_requirements.sql'), 'utf8');
  await db.exec(universityMigration); await db.exec(migration); await db.exec(migration);
  await db.query('insert into users(id) values($1),($2)', [uid(1), uid(2)]);
  await db.query('insert into career_templates(id,required_docs) values($1,$2),($3,$2)', [uid(10), '[]', uid(11)]);
  await db.query('insert into student_events(user_id,name,deadline,created_by) values($1,$2,$3,$4)', [uid(2), 'Tutoría', '2027-01-20', uid(1)]);
  await assert.rejects(db.query('insert into student_events(user_id,name,deadline) values($1,$2,$3)', [uid(2), 'Tutoría sin fecha', null]));
  const permissions = await db.query(`select has_table_privilege('anon','student_events','select') as anon,
    has_table_privilege('authenticated','student_events','insert') as authenticated,
    has_function_privilege('anon','append_university_requirement(jsonb,jsonb,jsonb)','execute') as anon_rpc,
    has_function_privilege('authenticated','append_university_requirement(jsonb,jsonb,jsonb)','execute') as user_rpc,
    has_function_privilege('service_role','append_university_requirement(jsonb,jsonb,jsonb)','execute') as service_rpc`);
  assert.deepEqual(permissions.rows[0], { anon: false, authenticated: false, anon_rpc: false, user_rpc: false, service_rpc: true });
  const requirement = { id: 'cv', type: 'document', name: 'CV', no_deadline: true };
  let uni = { id: null, name: 'Universidad', name_key: 'universidad', required_docs: [requirement], created_by: 'advisor@example.test' };
  const careers = [uid(10), uid(11)].map(id => ({ id, expected_docs: [], required_docs: [requirement] }));
  const document = { user_id: uid(2), career_template_id: uid(10), name: 'CV', required: true, no_deadline: true, template_path: `${uid(2)}/templates/cv.pdf` };
  const call = (university, careers, documents) => db.query('select append_university_requirement($1::jsonb,$2::jsonb,$3::jsonb) as result',
    [JSON.stringify(university), JSON.stringify(careers), JSON.stringify(documents)]).then(result => result.rows[0].result);
  await db.exec('set role service_role');
  const created = await call(uni, careers, [document, document]);
  assert.equal(created.careers_updated, 2);
  assert.equal(created.documents_created, 1);
  assert.deepEqual(created.used_template_paths, [document.template_path]);
  const row = (await db.query('select *,updated_at::text as version from university_templates')).rows[0];
  uni = { ...uni, id: row.id, expected_updated_at: row.version };
  assert.equal((await call(uni, [], [document])).documents_created, 0);
  assert.equal((await db.query('select count(*)::int as count from documents')).rows[0].count, 1);
  const current = (await db.query('select *,updated_at::text as version from university_templates')).rows[0];
  const next = { ...uni, expected_updated_at: current.version, required_docs: [...uni.required_docs, { id: 'event', type: 'event', name: 'Entrevista', deadline: '2027-03-15' }] };
  const firstChanged = { id: uid(10), expected_docs: [requirement], required_docs: next.required_docs };
  const conflicting = { id: uid(11), expected_docs: [], required_docs: next.required_docs };
  await assert.rejects(call(next, [firstChanged, conflicting], []), error => error.code === '40001');
  assert.deepEqual((await db.query('select required_docs from career_templates where id=$1', [uid(10)])).rows[0].required_docs, [requirement]);
  assert.deepEqual((await db.query('select required_docs from university_templates')).rows[0].required_docs, [requirement]);
  assert.equal((await db.query('select count(*)::int as count from documents')).rows[0].count, 1);
  await assert.rejects(call({ ...next, expected_updated_at: '2000-01-01T00:00:00Z' }, [], []), error => error.code === '40001');
});
