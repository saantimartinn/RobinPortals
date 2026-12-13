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
  const credited=new Set();let fail=failCredit;
  portal.rpc=async(name,args)=>{
    assert.ok(['grant_student_referral_credit','grant_student_referral_credits'].includes(name));
    if(fail){fail=false;return{data:null,error:{code:'503'}};}
    const items=args.p_referrals||[{crm_lead_id:args.p_crm_lead_id}];
    const data=items.map(item=>{credited.add(item.crm_lead_id);return{crm_lead_id:item.crm_lead_id,credit:150,total_credit:credited.size*150,pending:false};});
    return{data:args.p_referrals?data:data[0],error:null};
  };
  const filename=require.resolve('../netlify/functions/admin-crm-leads');
  const localRequire=createRequire(filename);const module={exports:{}};
  const actor={id:id(2),email:'advisor@example.test'};
  const mocks={
    '../../lib/supabase':{getSupabase:()=>portal},'../../lib/admin-supabase':{getAdminSupabase:()=>crm},
    '../../lib/auth':{readSessionFromEvent:()=>authorized?{uid:actor.id}:null},
    '../../lib/admin-auth':{findAdminForSession:async()=>authorized?actor:null},
    '../../lib/crm-identity':{syncCrmIdentity:async()=>({available:false})},
    '../../lib/http':{...localRequire('../../lib/http'),verifyOrigin:()=>origin},
  };
  vm.runInNewContext(readFileSync(filename,'utf8'),{module,exports:module.exports,console,process:{env:{}},URL,require:name=>mocks[name]||localRequire(name)},{filename});
  return{crm,credited,call:async(body,{method='POST',query}={})=>{
    const r=await module.exports.handler({httpMethod:method,headers:{},body:JSON.stringify(body),queryStringParameters:query});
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
test('NO VIENE DE UN ALUMNO guarda Referidos sin otorgar ningún descuento',async()=>{
  const{call,crm,credited}=setup();
  const r=await call({...input,referrerStudentId:'none'});
  assert.equal(r.status,201);assert.equal(crm.tables.crm_leads[0].source_payload.source,'referral');
  assert.equal(crm.tables.crm_leads[0].source_payload.referral.kind,'external');assert.equal(credited.size,0);
});
test('registra al alumno que refiere y los reintentos conservan el lead y el crédito únicos',async()=>{
  const{call,crm,credited}=setup();
  const body={...input,referrerStudentId:id(1)};
  assert.equal((await call(body)).status,201);assert.equal((await call(body)).status,201);
  assert.equal(crm.tables.crm_leads.length,1);assert.equal(credited.size,1);
  assert.equal(crm.tables.crm_leads[0].source_payload.referral.student_name,'Lucía Ejemplo');
  assert.equal((await call({...body,name:'Distinto'})).status,409);
});
test('un fallo del descuento se completa al reintentar sin duplicar el lead',async()=>{
  const{call,crm,credited}=setup({failCredit:true});
  const body={...input,referrerStudentId:id(1)};
  assert.equal((await call(body)).status,503);assert.equal(crm.tables.crm_leads.length,1);
  assert.equal((await call(body)).status,201);assert.equal(crm.tables.crm_leads.length,1);assert.equal(credited.size,1);
});
test('valida todos los referidos de un grupo antes de guardar y mantiene sus créditos separados',async()=>{
  const{call,crm,credited}=setup();
  const rows=[{...input,referrerStudentId:id(1)},{...input,requestId:id(11),name:'Externo',referrerStudentId:'none'}];
  assert.equal((await call({leads:[...rows,{...input,requestId:id(12)}]})).status,400);
  assert.equal(crm.tables.crm_leads.length,0);
  assert.equal((await call({leads:rows})).status,201);assert.equal(crm.tables.crm_leads.length,2);assert.equal(credited.size,1);
});
test('el selector solo devuelve alumnos y requiere una sesión administrativa',async()=>{
  const{call}=setup();const r=await call(undefined,{method:'GET',query:{action:'referral-students'}});
  assert.deepEqual(r.body.students,[{id:id(1),name:'Lucía Ejemplo',email:'lucia@example.test'}]);
  assert.equal((await setup({authorized:false}).call(undefined,{method:'GET',query:{action:'referral-students'}})).status,401);
  assert.equal((await setup({origin:false}).call({...input,referrerStudentId:id(1)})).status,403);
});
