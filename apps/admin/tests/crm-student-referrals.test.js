const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {createRequire}=require('node:module');
const vm=require('node:vm');
const {memoryDatabase}=require('../../../dev/fixtures/collaboration-db.cjs');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function setup({authorized=true,origin=true,failCredit=false}={}){
  const crm=memoryDatabase({crm_leads:[]});
  const portal=memoryDatabase({users:[
    {id:id(1),nombre:'Lucía',apellidos:'Ejemplo',email:'lucia@example.test'},
    {id:id(2),nombre:'Asesor',email:'advisor@example.test',role:'admin'},
    {id:id(3),nombre:'Prueba',email:'qa@release-test.invalid',lead_id:'ROBIN_RELEASE_TEST_fixture'},
    {id:id(4),nombre:'Gestor de comunidad',email:'community@example.test',role:'subscriber_admin'},
  ]});
  const from=portal.from;portal.from=table=>{const q=from(table);q.range=(_start,end)=>q.limit(end+1);return q;};
  const junior=memoryDatabase({users:[]});const community=memoryDatabase({subscribers:[]});
  const credited=new Set();const creditCalls=[];const sent=[];let fail=failCredit;
  portal.rpc=async(name,args)=>{
    assert.equal(name,'grant_student_referral_credit');creditCalls.push(args);
    if(fail){fail=false;return{data:null,error:{code:'503'}};}
    if(!credited.has(args.p_crm_lead_id)){
      credited.add(args.p_crm_lead_id);
      (portal.tables.student_referral_credits||=[]).push({crm_lead_id:args.p_crm_lead_id,student_id:args.p_student_id});
    }
    return{data:{crm_lead_id:args.p_crm_lead_id,credit:150,total_credit:credited.size*150,pending:false},error:null};
  };
  const filename=require.resolve('../netlify/functions/admin-crm-leads');
  const localRequire=createRequire(filename);
  const actor=portal.tables.users.find(user=>user.id===id(2));
  const mocks={
    '../../lib/supabase':{getSupabase:()=>portal},'../../lib/admin-supabase':{getAdminSupabase:()=>crm},
    '../../lib/junior-supabase':{getJuniorSupabase:()=>junior},'../../lib/subscriptions-supabase':{getSubscriptionsSupabase:()=>community},
    '../../lib/auth':{readSessionFromEvent:()=>authorized?{uid:actor.id}:null,hashPassword:value=>'hash:'+value,verifyPassword:(value,hash)=>hash==='hash:'+value},
    '../../lib/admin-auth':{findAdminForSession:async()=>authorized?actor:null},
    '../../lib/crm-identity':{syncCrmIdentity:async()=>({available:false}),resolveCrmOwner:async()=>({available:false})},
    '../../lib/http':{...localRequire('../../lib/http'),verifyOrigin:()=>origin},
    '../../lib/identity':{identityExists:async()=>false},
    '../../shared/password-policy.cjs':{passwordPolicy:()=>({ok:true})},
    '../../lib/notion':{normalizeTipo:value=>value,ensureDriveFolder:async()=>{}},
    '../../lib/account-access-email':{sendAccountAccessEmail:async payload=>{sent.push(payload);return{sent:true};}},
    '../../lib/finance-dashboard':{contractedAmountForUser:()=>1499},
    '../../lib/google-sheets':{upsertClientRow:async()=>({ok:true})},
  };
  function load(name){
    const path=require.resolve('../netlify/functions/'+name);const relativeRequire=createRequire(path);const module={exports:{}};
    vm.runInNewContext(readFileSync(path,'utf8'),{module,exports:module.exports,console,process:{env:{CRM_BOOTSTRAP_PASSWORD:'test-bootstrap#'}},URL,require:name=>mocks[name]||relativeRequire(name)},{filename:path});
    return module.exports.handler;
  }
  const handler=load('admin-crm-leads');const convert=load('crm-convert');
  return{crm,portal,junior,credited,creditCalls,sent,call:async(body,{method='POST',query}={})=>{
    const r=await handler({httpMethod:method,headers:{},body:JSON.stringify(body),queryStringParameters:query});
    return{status:r.statusCode,body:JSON.parse(r.body)};
  },convert:async(leadId,overrides={})=>{
    const r=await convert({httpMethod:'POST',headers:{},body:JSON.stringify({leadId,targetPortal:'alumno',advisor:actor.email,clientType:'General',...overrides})});
    return{status:r.statusCode,body:JSON.parse(r.body)};
  }};
}
const input={name:'Referido',email:'new@example.test',source:'referral',requestId:id(10)};
test('exige escoger alumno o la opción explícita sin alumno antes de crear el lead',async()=>{
  const{call,crm,credited}=setup();
  for(const selection of [undefined,'',id(999),id(2),id(3),id(4)])assert.equal((await call({...input,referrerStudentId:selection})).status,400);
  assert.equal((await call({...input,email:'lucia@example.test',referrerStudentId:id(1)})).status,400);
  assert.equal(crm.tables.crm_leads.length,0);assert.equal(credited.size,0);
});
test('NO VIENE DE UN ALUMNO no otorga descuentos ni al crear el lead ni al pasar a IN',async()=>{
  const{call,convert,crm,credited,creditCalls}=setup();
  const r=await call({...input,referrerStudentId:'none'});
  assert.equal(r.status,201);assert.equal(crm.tables.crm_leads[0].source_payload.source,'referral');
  assert.equal(crm.tables.crm_leads[0].source_payload.referral.kind,'external');assert.equal(credited.size,0);
  assert.equal((await convert(input.requestId)).status,200);assert.equal(credited.size,0);assert.equal(creditCalls.length,0);
});
test('registra al alumno sin descuento al crear el lead y conserva su identidad al reintentar',async()=>{
  const{call,crm,credited,creditCalls}=setup();
  const body={...input,referrerStudentId:id(1)};
  assert.equal((await call(body)).status,201);assert.equal((await call(body)).status,201);
  assert.equal(crm.tables.crm_leads.length,1);assert.equal(credited.size,0);assert.equal(creditCalls.length,0);
  assert.equal(crm.tables.crm_leads[0].source_payload.referral.student_name,'Lucía Ejemplo');
  assert.equal((await call({...body,name:'Distinto'})).status,409);
});
test('solo IN concede el crédito y salir y volver a IN no duplica el descuento',async()=>{
  const{call,credited,creditCalls}=setup();
  await call({...input,referrerStudentId:id(1)});
  for(const crm_stage of ['Contactado','Propuesta enviada','Llamada programada','En espera']){
    assert.equal((await call({id:input.requestId,patch:{crm_stage}},{method:'PATCH'})).status,200);
    assert.equal(creditCalls.length,0);
  }
  assert.equal((await call({id:input.requestId,patch:{source:'referral',referrer_student_id:id(1)}},{method:'PATCH'})).status,200);
  assert.equal(creditCalls.length,0);
  for(const crm_stage of ['Cliente','Cliente','Contactado','Cliente'])assert.equal((await call({id:input.requestId,patch:{crm_stage}},{method:'PATCH'})).status,200);
  assert.equal(credited.size,1);assert.equal(creditCalls[0].p_student_id,id(1));assert.equal(creditCalls[0].p_crm_lead_id,input.requestId);
  await call({...input,requestId:id(11),referrerStudentId:id(1)});
  assert.equal(credited.size,1);
  assert.equal((await call({id:id(11),patch:{crm_stage:'Cliente'}},{method:'PATCH'})).status,200);assert.equal(credited.size,2);
});
test('la conversión concede el crédito una sola vez aunque se reintente o se abra otro portal',async()=>{
  const{call,convert,crm,portal,junior,credited,creditCalls,sent}=setup();
  await call({...input,referrerStudentId:id(1)});
  assert.equal((await convert(input.requestId,{advisor:'no-existe'})).status,400);assert.equal(creditCalls.length,0);
  assert.equal((await convert(input.requestId)).status,200);
  assert.equal(crm.tables.crm_leads[0].crm_stage,'Cliente');assert.equal(credited.size,1);
  assert.equal((await convert(input.requestId)).status,200);
  assert.equal((await convert(input.requestId,{targetPortal:'robinjr'})).status,200);
  assert.equal(credited.size,1);assert.equal(portal.tables.users.filter(user=>user.lead_id===input.requestId).length,1);
  assert.equal(junior.tables.users.length,1);assert.equal(sent.length,2);
});
test('un fallo del crédito al convertir se completa al reintentar sin duplicar cuenta, correo ni descuento',async()=>{
  const{call,convert,crm,portal,credited,creditCalls,sent}=setup({failCredit:true});
  assert.equal((await call({...input,referrerStudentId:id(1)})).status,201);assert.equal(creditCalls.length,0);
  const failed=await convert(input.requestId);
  assert.equal(failed.status,503);assert.equal(failed.body.error,'referral_credit_pending');
  assert.equal(crm.tables.crm_leads[0].crm_stage,'Cliente');assert.equal(credited.size,0);assert.equal(sent.length,0);
  assert.equal((await convert(input.requestId)).status,200);assert.equal((await convert(input.requestId)).status,200);
  assert.equal(portal.tables.users.filter(user=>user.lead_id===input.requestId).length,1);
  assert.equal(credited.size,1);assert.equal(sent.length,1);
});
test('un fallo del crédito al cambiar el estado permite reintentar IN sin duplicar el descuento',async()=>{
  const{call,credited}=setup({failCredit:true});
  await call({...input,referrerStudentId:id(1)});
  const patch={id:input.requestId,patch:{crm_stage:'Cliente'}};
  assert.equal((await call(patch,{method:'PATCH'})).status,503);assert.equal(credited.size,0);
  assert.equal((await call(patch,{method:'PATCH'})).status,200);assert.equal(credited.size,1);
});
test('crear un grupo valida sus referidos y no concede créditos hasta convertir a IN',async()=>{
  const{call,convert,crm,credited,creditCalls}=setup();
  const rows=[{...input,referrerStudentId:id(1)},{...input,requestId:id(11),name:'Externo',referrerStudentId:'none'}];
  assert.equal((await call({leads:[...rows,{...input,requestId:id(12)}]})).status,400);
  assert.equal(crm.tables.crm_leads.length,0);
  assert.equal((await call({leads:rows})).status,201);assert.equal(crm.tables.crm_leads.length,2);assert.equal(credited.size,0);assert.equal(creditCalls.length,0);
  assert.equal((await convert(id(11))).status,200);assert.equal(credited.size,0);
  assert.equal((await convert(input.requestId)).status,200);assert.equal(credited.size,1);
});
test('el selector solo devuelve alumnos y requiere una sesión administrativa',async()=>{
  const{call}=setup();const r=await call(undefined,{method:'GET',query:{action:'referral-students'}});
  assert.deepEqual(r.body.students,[{id:id(1),name:'Lucía Ejemplo',email:'lucia@example.test'}]);
  assert.equal((await setup({authorized:false}).call(undefined,{method:'GET',query:{action:'referral-students'}})).status,401);
  assert.equal((await setup({origin:false}).call({...input,referrerStudentId:id(1)})).status,403);
});
