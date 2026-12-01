const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createRequire}=require('node:module');
const vm=require('node:vm');
const {buildSync}=require('esbuild');
const {createCrmInboxDatabase,seedCrmInboxPreview,actor,ids}=require('../../../dev/fixtures/crm-inbox-db.cjs');

const readLead=async(db,id)=>(await db.query('select to_jsonb(lead) as lead from crm_leads lead where id=$1',[id])).rows[0]?.lead;
const returnLead=async(db,id,fromFuture=false)=>(await db.query('select return_crm_lead_to_inbox($1,$2,$3) as lead',[id,fromFuture,actor.id])).rows[0].lead;
function assertPreserved(before,after){
  const operational=new Set(['crm_stage','owner_names','owner_id','updated_by_user_id','stage_entered_at','updated_at','source_payload']);
  for(const key of Object.keys(before))if(!operational.has(key))assert.deepEqual(after[key],before[key],key);
  const {inbox_returned_at,...payload}=after.source_payload;
  assert.deepEqual(payload,before.source_payload);
  assert.ok(Number.isFinite(Date.parse(inbox_returned_at)));
  assert.equal(after.crm_stage,'Por contactar');
  assert.deepEqual(after.owner_names,[]);
  assert.equal(after.owner_id,null);
}

test('la devolución es atómica y conserva la ficha, atribución e historial originales',async t=>{
  const db=await createCrmInboxDatabase();
  t.after(()=>db.close());
  await seedCrmInboxPreview(db);
  for(const key of ['lost','overdue'])await t.test(key,async()=>{
    const before=await readLead(db,ids[key]);
    const calls=(await db.query('select * from crm_lead_calls where lead_id=$1',[ids[key]])).rows;
    const created=(await db.query("select * from crm_lead_events where lead_id=$1 and event_type='created'",[ids[key]])).rows;
    const after=await returnLead(db,ids[key]);
    assertPreserved(before,after);
    assert.deepEqual((await db.query('select * from crm_lead_calls where lead_id=$1',[ids[key]])).rows,calls);
    assert.deepEqual((await db.query("select * from crm_lead_events where lead_id=$1 and event_type='created'",[ids[key]])).rows,created);
    const audit=(await db.query("select metadata from crm_lead_events where lead_id=$1 and event_type='returned_to_inbox'",[ids[key]])).rows[0];
    assert.deepEqual(audit.metadata.previous_owner_names,before.owner_names);
  });

  const archived=(await db.query('select * from crm_future_leads')).rows[0];
  await t.test('un conflicto no sobrescribe otra ficha ni borra el archivo',async()=>{
    await db.query('insert into crm_leads(id,name) values($1,$2)',[ids.future,'Ficha que ya existe']);
    const existing=await readLead(db,ids.future);
    await assert.rejects(returnLead(db,archived.id,true),error=>error.code==='23505');
    assert.deepEqual(await readLead(db,ids.future),existing);
    assert.equal((await db.query('select count(*)::int as n from crm_future_leads')).rows[0].n,1);
    await db.query('delete from crm_leads where id=$1',[ids.future]);
  });
  await t.test('si falla la restauración del historial se conserva todo el archivo',async()=>{
    const invalid=archived.call_history.map(call=>({...call,duration_minutes:0}));
    await db.query('update crm_future_leads set call_history=$1 where id=$2',[JSON.stringify(invalid),archived.id]);
    await assert.rejects(returnLead(db,archived.id,true),error=>error.code==='23514');
    assert.equal(await readLead(db,ids.future),undefined);
    assert.equal((await db.query('select count(*)::int as n from crm_future_leads')).rows[0].n,1);
    await db.query('update crm_future_leads set call_history=$1 where id=$2',[JSON.stringify(archived.call_history),archived.id]);
  });
  await t.test('próximos cursos recupera el mismo ID, llamadas, notas y eventos sin otra captación',async()=>{
    const after=await returnLead(db,archived.id,true);
    assertPreserved(archived.lead_snapshot,after);
    assert.equal(after.id,archived.original_lead_id);
    assert.equal((await db.query('select count(*)::int as n from crm_future_leads')).rows[0].n,0);
    const events=(await db.query('select to_jsonb(event) as event from crm_lead_events event where lead_id=$1',[after.id])).rows.map(row=>row.event);
    for(const original of archived.event_history)assert.deepEqual(events.find(event=>event.id===original.id),original);
    assert.equal(events.filter(event=>event.event_type==='created').length,archived.event_history.filter(event=>event.event_type==='created').length);
    const calls=(await db.query('select to_jsonb(call) as call from crm_lead_calls call where lead_id=$1',[after.id])).rows.map(row=>row.call);
    assert.deepEqual(calls,archived.call_history);
    assert.equal((await db.query('select count(*)::int as n from crm_leads')).rows[0].n,4);
  });
  await t.test('archivos directos y antiguos reciben solo los campos por defecto que faltaban',async()=>{
    const id='66666666-6666-4666-8666-666666666666';
    const snapshot={name:'Archivo directo',email:'direct@example.test',source_created_at:'2026-09-01T10:00:00Z',created_at:'2026-09-01T10:00:00Z',source_payload:{source:'meta',campaign_name:'Campaña original',course:'1º de Bachillerato'}};
    const archivedId=(await db.query("insert into crm_future_leads(original_lead_id,academic_year,name,lead_snapshot,moved_by_name) values($1,'2028-29',$2,$3,'Clasificación automática') returning id",[id,snapshot.name,JSON.stringify(snapshot)])).rows[0].id;
    const after=await returnLead(db,archivedId,true);
    assert.equal(after.id,id);
    assert.match(after.display_id,/^ID-/);
    assert.equal(Date.parse(after.created_at),Date.parse(snapshot.created_at));
    assert.equal(after.source_payload.campaign_name,snapshot.source_payload.campaign_name);
    assert.equal(after.source_payload.course,snapshot.source_payload.course);
    assert.equal(after.is_test,false);
  });
  await t.test('no permite devolver fichas ya retomadas por otro asesor ni IDs inexistentes',async()=>{
    await db.query("update crm_leads set owner_names='{Manuel}',owner_id=$1 where id=$2",[actor.id,ids.active]);
    const before=await readLead(db,ids.active);
    await assert.rejects(returnLead(db,ids.active),error=>error.code==='22023');
    assert.deepEqual(await readLead(db,ids.active),before);
    await assert.rejects(returnLead(db,'99999999-9999-4999-8999-999999999999'),error=>error.code==='P0002');
    const permissions=await db.query("select has_function_privilege('anon','return_crm_lead_to_inbox(uuid,boolean,uuid)','execute') as anon,has_function_privilege('authenticated','return_crm_lead_to_inbox(uuid,boolean,uuid)','execute') as authenticated,has_function_privilege('service_role','return_crm_lead_to_inbox(uuid,boolean,uuid)','execute') as service");
    assert.deepEqual(permissions.rows[0],{anon:false,authenticated:false,service:true});
  });
});

function handler({rpc,authorized=true}){
  const filename=resolve(__dirname,'../netlify/functions/admin-crm-leads.js'),localRequire=createRequire(filename),module={exports:{}};
  const mocks={
    '../../lib/supabase':{getSupabase:()=>({})},
    '../../lib/admin-supabase':{getAdminSupabase:()=>({rpc})},
    '../../lib/auth':{readSessionFromEvent:()=>authorized?{uid:actor.id}:null},
    '../../lib/admin-auth':{findAdminForSession:async()=>actor},
    '../../lib/crm-identity':{syncCrmIdentity:async()=>({available:true})},
  };
  vm.runInNewContext(readFileSync(filename,'utf8'),{module,exports:module.exports,console,process,URL,require:id=>mocks[id]||localRequire(id)},{filename});
  return module.exports.handler;
}
const request=body=>({httpMethod:'POST',headers:{host:'crm.example.test',origin:'https://crm.example.test'},body:JSON.stringify({action:'return_to_inbox',id:ids.lost,fromFuture:false,...body})});

test('el endpoint exige sesión, origen válido e identificación explícita sin aceptar cambios de atribución',async()=>{
  const calls=[];
  const rpc=async(name,args)=>{calls.push(JSON.parse(JSON.stringify({name,args})));return {data:{id:args.p_lead_id},error:null};};
  assert.equal((await handler({rpc,authorized:false})(request())).statusCode,401);
  const send=handler({rpc});
  assert.equal((await send({...request(),headers:{host:'crm.example.test',origin:'https://another.example.test'}})).statusCode,403);
  for(const body of [{id:'invalid'},{id:[ids.lost]},{fromFuture:'false'},{fromFuture:null}])assert.equal((await send(request(body))).statusCode,400);
  assert.equal(calls.length,0);
  for(const fromFuture of [false,true])assert.equal((await send(request({fromFuture,source_created_at:'now',patch:{source_payload:{campaign_name:'overwrite'}}}))).statusCode,200);
  assert.deepEqual(calls.map(call=>call.args),[false,true].map(fromFuture=>({p_lead_id:ids.lost,p_from_future:fromFuture,p_actor_id:actor.id})));
  for(const [code,status]of [['P0002',404],['22023',409],['23505',409]])assert.equal((await handler({rpc:async()=>({error:{code}})})(request())).statusCode,status);
});

test('el cliente conserva fecha y campaña al incorporar la ficha devuelta y su nuevo cursor de bandeja',async t=>{
  const code=buildSync({entryPoints:[resolve(__dirname,'../src/services/admin-data.ts')],alias:{'@':resolve(__dirname,'../src')},bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0].text;
  const {adminDataClient}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  const originalDate='2026-08-01T10:00:00Z',returnedAt='2026-12-01T12:00:00Z';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'/api/admin/crm/leads');assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),{action:'return_to_inbox',id:ids.lost,fromFuture:false});
    return Response.json({lead:{id:ids.lost,name:'Lucía',crm_stage:'Por contactar',owner_names:[],source_created_at:originalDate,source_payload:{source:'meta',campaign_name:'Campaña original',inbox_returned_at:returnedAt}}});
  });
  const lead=await adminDataClient.returnLeadToInbox(ids.lost,false);
  assert.equal(lead.createdAt,originalDate);assert.equal(lead.campaign,'Campaña original');assert.equal(lead.inboxReturnedAt,returnedAt);assert.equal(lead.id,ids.lost);assert.equal(lead.owner,'');
});
