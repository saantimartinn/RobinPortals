const test = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const { COMMON_DOCUMENT_NAMES, defaultCareerRequirements, officialDocumentName, canonicalDocument, universityKey } = require('../../../packages/student-documents/document-catalogue.cjs');

test('las nuevas carreras reciben los catorce documentos comunes, sin solicitudes de plantillas PDF', () => {
  const documents = defaultCareerRequirements();
  assert.deepEqual(documents.map(document => document.name), COMMON_DOCUMENT_NAMES);
  assert.equal(documents.length,14);
  assert.ok(documents.every(document => document.type === 'document' && document.no_deadline && !document.deadline));
  assert.ok(documents.some(document => document.name === 'DNI (parte trasera)'));
  assert.ok(documents.some(document => document.name === 'Foto tipo retrato'));
  assert.ok(documents.every(document => !/\.(pdf|docx|pages)$/i.test(document.name)));
});

test('carga los requisitos específicos al seleccionar cada universidad y reconoce sus variantes', () => {
  for (const [university, expected] of [
    ['Groningen University','Transferencia bancaria application fee - Groningen'],
    ['University of Groningen','Comprobante de Transferencia bancaria application fee - Groningen'],
    ['University of Amsterdam','Certificado PAU del colegio'],
    ['Maastricht University','Permission for document verification'],
    ['THUAS','Study Choice Check - Comprobante Screenshot'],
    ['Tilburg University','Notas de 3º de la ESO o equivalentes - Traducción inglés'],
    ['TU/e','Transferencia bancaria application fee - TUE'],
    ['Eindhoven University of Technology','TUE Requisitos - Informativo'],
    ['Radboud University','Comprobante de Transferencia bancaria application fee - Radboud University'],
    ['Twente University','Planned University Entrance Exams'],
  ]) assert.ok(defaultCareerRequirements('grado',university).some(document => document.name === expected),university);
  const maastricht=defaultCareerRequirements('grado','UM');
  assert.equal(maastricht.filter(document => document.name.startsWith('CV')).length,1);
  assert.equal(maastricht.find(document => document.name.startsWith('CV')).name,'CV - UM');
  assert.equal(universityKey('Erasmus Rotterdam'),universityKey('Erasmus University'));
  assert.equal(defaultCareerRequirements('maestria','Tilburg University').length,5);
});

test('el resto de universidades hereda solo sus requisitos comunes y no eventos específicos de una carrera', () => {
  const library=[
    {university:'Erasmus Rotterdam',required_docs:[{name:'Requisito común Erasmus'},{name:'Solo Comunicación'},{name:'Entrevista',type:'event'}]},
    {university:'Erasmus University',required_docs:[{name:'Requisito común Erasmus'},{name:'Solo Business'}]},
  ];
  const names=defaultCareerRequirements('grado','Erasmus University',library).map(document=>document.name);
  assert.ok(names.includes('Requisito común Erasmus'));
  assert.ok(!names.includes('Solo Comunicación'));
  assert.ok(!names.includes('Entrevista'));
});

test('reutiliza una plantilla inequívoca y conserva el nombre del archivo; no elige entre archivos diferentes', () => {
  const template={name:'Permission for document verification',template_path:'library/permission.pdf',template_filename:'Permission for document verification.pdf (1).pdf',template_mime:'application/pdf'};
  const library=[{university:'Maastricht University',required_docs:[template]}];
  const request=defaultCareerRequirements('grado','UM',library).find(document=>document.name===template.name);
  assert.equal(request.template_path,template.template_path);
  assert.equal(request.template_filename,template.template_filename);
  const ambiguous=defaultCareerRequirements('grado','UM',[...library,{university:'UM',required_docs:[{...template,template_path:'different/permission.pdf'}]}]).find(document=>document.name===template.name);
  assert.equal(ambiguous.template_path,null);
});

test('normaliza variantes claras y conserva certificación, puntuaciones y documentos ambiguos', () => {
  assert.equal(officialDocumentName('Notas de 1º de bachillerato'),'Notas de 1º de bachillerato o equivalentes');
  assert.equal(officialDocumentName('Notas de 2º de bachillerato - 1er Trimestre o equivalente - Traducción inglés'),'Notas de 2º de bachillerato o equivalentes - 1er Trimestre - Traducción inglés');
  assert.equal(officialDocumentName('Foto de Perfil'),'Foto tipo retrato');
  assert.equal(officialDocumentName('DNI (parte de atrás)'),'DNI (parte trasera)');
  assert.equal(officialDocumentName('DNI/Pasaporte'),'DNI/Pasaporte');
  assert.equal(officialDocumentName('Notas de 2º de bachillerato'),'Notas de 2º de bachillerato');
  const score='C1 169 overall (each section 162) - o - IELTS 6.0 overall (each section 5.5)';
  assert.equal(officialDocumentName(score),score);
  const signed=canonicalDocument({name:'Notas de 4º de la ESO o equivalentes - Firmado y sellado en cada pagina',deadline:'2027-01-15',template_path:'keep.pdf'});
  assert.equal(signed.name,'Notas de 4º de la ESO o equivalentes');
  assert.match(signed.instructions,/Firmado y sellado/);
  assert.equal(signed.template_path,'keep.pdf');
  assert.equal(signed.deadline,'2027-01-15');
});

test('resuelve UNI y NOMBRE CARRERA con el contexto real de la solicitud', () => {
  const context={university:'Groningen University',careerName:'International Business'};
  assert.equal(officialDocumentName('Comprobante de Transferencia bancaria application fee - UNI',context),'Comprobante de Transferencia bancaria application fee - Groningen');
  assert.equal(officialDocumentName('Motivation Bullets - NOMBRE CARRERA',context),'Motivation Bullets - International Business');
  assert.equal(officialDocumentName('Motivation Bullets - Zuyd',{university:'Zuyd',careerName:'International Business'}),'Motivation Bullets - International Business');
  assert.equal(officialDocumentName('Motivation Bullets',{university:'Maastricht University',careerName:'Business'}),'Motivation Bullets');
});

test('los nombres de archivos se traducen al requisito correspondiente sin renombrar el adjunto', () => {
  for(const [name,expected] of [
    ['Guia CV Robin.pdf','CV'],
    ['International Classroom Essay.PDF','International Classroom Essay'],
    ['Permission for document verification.pdf (1).pdf','Permission for document verification'],
    ['SBE-IB-Supporting Documents.docx','Certificados y comprobantes de actividades mencionadas en CV'],
  ]){
    const request=canonicalDocument({name,template_filename:name,template_path:'unchanged.pdf'});
    assert.equal(request.name,expected);assert.equal(request.template_filename,name);assert.equal(request.template_path,'unchanged.pdf');
  }
});

test('la normalización transaccional conserva IDs, archivos, fechas y estados; una segunda ejecución no propone cambios', async () => {
  const {planDocumentCatalogue,catalogueMigrationSql}=await import('../scripts/normalize-document-catalogue.mjs');
  const careerId='11111111-1111-4111-8111-111111111111',documentId='22222222-2222-4222-8222-222222222222';
  const templates=[{id:careerId,name:'Business',university:'Maastricht University',required_docs:[{id:'req',name:'Notas de 1º de bachillerato',deadline:'2027-02-01',template_path:"library/school's.pdf"},{id:'event',name:'15 Enero - Numerus Fixus Deadline',type:'event',deadline:'2027-01-15'}]}];
  const documents=[{id:documentId,name:'Notas de 1º de bachillerato',career_template_id:careerId,instructions:null}];
  const plan=planDocumentCatalogue(templates,documents);
  assert.equal(plan.templates.length,1);assert.equal(plan.documents.length,1);
  const adminRequire=createRequire(resolve(__dirname,'../../admin/package.json'));
  const {PGlite}=adminRequire('@electric-sql/pglite');const db=new PGlite();
  try{
    await db.exec('create table career_templates(id uuid primary key,required_docs jsonb); create table documents(id uuid primary key,name text,career_template_id uuid,status text,file_path text,deadline date);');
    await db.query('insert into career_templates values($1,$2)',[careerId,JSON.stringify(templates[0].required_docs)]);
    await db.query("insert into documents values($1,$2,$3,'validated','student/original.pdf','2027-02-01')",[documentId,documents[0].name,careerId]);
    await db.exec(catalogueMigrationSql(plan,{commit:true}));
    const saved=(await db.query('select * from documents')).rows[0];
    assert.equal(saved.id,documentId);assert.equal(saved.status,'validated');assert.equal(saved.file_path,'student/original.pdf');
    assert.equal(saved.name,'Notas de 1º de bachillerato o equivalentes');
    const requirements=(await db.query('select required_docs from career_templates')).rows[0].required_docs;
    assert.equal(requirements[0].template_path,"library/school's.pdf");assert.deepEqual(requirements[1],templates[0].required_docs[1]);
    const second=planDocumentCatalogue([{...templates[0],required_docs:requirements}],[saved]);
    assert.equal(second.templates.length,0);assert.equal(second.documents.length,0);
    await db.query('update documents set name=$1 where id=$2',['Un cambio posterior del asesor',documentId]);
    const stalePlan={...plan,templates:[]};
    await assert.rejects(db.exec(catalogueMigrationSql(stalePlan,{commit:true})),/Document changed since audit/);
    await db.exec('rollback;');
    assert.equal((await db.query('select name from documents')).rows[0].name,'Un cambio posterior del asesor');
  }finally{await db.close();}
});
