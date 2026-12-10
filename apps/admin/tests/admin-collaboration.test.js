const test=require('node:test');
const assert=require('node:assert/strict');
const {memoryDatabase}=require('../../../dev/fixtures/collaboration-db.cjs');
const {canManageClient,sharedGrants,hasClientManagement,scopeClients}=require('../../../packages/admin-collaboration/access.cjs');
const {changeCollaboration,listCollaboration}=require('../lib/admin-collaboration');
const {tutorialState}=require('../../../packages/admin-tutorial/state.cjs');
const {deliverMeetingNotes}=require('../../../packages/admin-collaboration/meeting-mail.cjs');
const pro={id:'11111111-1111-4111-8111-111111111111',email:'manuel@project-robin.com',role:'admin'};
const other={id:'22222222-2222-4222-8222-222222222222',email:'noel@project-robin.com',role:'admin'};
const admin={id:'33333333-3333-4333-8333-333333333333',email:'ana@example.test',role:'admin',visible_tabs:['home.settings','home.students','platform.student_portal']};
const own={id:'44444444-4444-4444-8444-444444444444',role:'client',assigned_to:admin.email};
const client={id:'55555555-5555-4555-8555-555555555555',role:'client',nombre:'Lucía',assigned_to:pro.email};
function setup(){const db=memoryDatabase({users:[pro,other,admin,own,client]});return {db,getSource:()=>db};}
async function link(db,actor=pro){return changeCollaboration(db,actor,{action:'link',admin_id:admin.id});}
async function share(db,actor=pro){return changeCollaboration(db,actor,{action:'share',admin_id:admin.id,portal:'portal',client_id:client.id},()=>db);}

test('compartir conserva el responsable y permite simultáneamente clientes propios',async()=>{
  const {db}=setup();await link(db);await share(db);
  assert.equal(db.tables.users.find(row=>row.id===client.id).assigned_to,pro.email);
  assert.equal(await canManageClient(db,admin,client.id,'portal',{applicationDb:db}),true);
  assert.equal(await canManageClient(db,admin,own.id,'portal',{applicationDb:db}),true);
  assert.equal((await listCollaboration(db,pro,{admin_id:admin.id,portal:'portal'},()=>db)).clients.length,1);
});
test('varios PRO pueden vincularse y cada uno solo modifica su propia relación',async()=>{
  const {db}=setup();await link(db);await link(db,other);await share(db);
  await changeCollaboration(db,other,{action:'unlink',admin_id:admin.id,pro_admin_id:pro.id});
  assert.deepEqual(db.tables.admin_links.map(row=>row.pro_admin_id),[pro.id]);
  assert.equal(db.tables.admin_client_shares.length,1);
  await assert.rejects(share(db,other),/admin_not_linked/);
});
test('no puede compartir un cliente de otro PRO ni un usuario administrador',async()=>{
  const {db}=setup();await link(db,other);
  await assert.rejects(share(db,other),/client_not_owned/);
  await assert.rejects(changeCollaboration(db,pro,{action:'link',admin_id:client.id}),/admin_not_found/);
  await assert.rejects(changeCollaboration(db,admin,{action:'link',admin_id:admin.id}),/pro_admin_required/);
});
for(const portal of ['portal','robinjr','community'])test(`dos PRO comparten alumnos en ${portal} conservando responsable, cartera propia y vínculos independientes`,async()=>{
  const {db}=setup();
  const otherClient={...own,id:'77777777-7777-4777-8777-777777777777',assigned_to:other.email};
  const table=portal==='community'?'subscribers':'users';
  const source=portal==='portal'?db:memoryDatabase({[table]:[client,otherClient]});
  if(portal==='portal')db.tables.users.push(otherClient);
  const change=(actor,action,target,clientId)=>changeCollaboration(db,actor,{action,admin_id:target.id,portal,client_id:clientId},()=>source);
  await change(pro,'link',other);await change(other,'link',pro);
  await change(pro,'share',other,client.id);await change(pro,'share',other,client.id);
  await change(other,'share',pro,otherClient.id);
  const listed=await listCollaboration(db,pro,{admin_id:other.id,portal},()=>source);
  assert.deepEqual(listed.clients.map(row=>row.id),[client.id]);
  assert.deepEqual(listed.shared_ids,[client.id]);
  assert.equal(source.tables[table].find(row=>row.id===client.id).assigned_to,pro.email);
  const grants=await sharedGrants(other,portal,db);
  assert.equal(grants.length,1);
  assert.equal(hasClientManagement(other,client,grants,{allowPro:false}),true);
  assert.equal(hasClientManagement(other,otherClient,grants,{allowPro:false}),true);
  const calls=[];
  const query={eq:(...args)=>{calls.push(['eq',...args]);return query;},or:value=>{calls.push(['or',value]);return query;}};
  assert.equal((await scopeClients(query,other,portal,db)).query,query);
  assert.equal(calls[0][0],'or');
  assert.ok(calls[0][1].includes(`assigned_to.eq.${JSON.stringify(other.email)}`));
  assert.ok(calls[0][1].includes(`and(id.eq.${client.id},assigned_to.eq.${JSON.stringify(pro.email)})`));
  await change(pro,'unshare',other,client.id);
  assert.equal((await sharedGrants(other,portal,db)).length,0);
  assert.equal((await sharedGrants(pro,portal,db)).length,1);
  calls.length=0;await scopeClients(query,other,portal,db);
  assert.deepEqual(calls,[['eq','assigned_to',other.email]]);
  await change(pro,'share',other,client.id);await change(pro,'unlink',other);
  assert.equal((await sharedGrants(other,portal,db)).length,0);
  assert.equal((await sharedGrants(pro,portal,db)).length,1);
  assert.ok(db.tables.admin_links.some(row=>row.pro_admin_id===other.id&&row.admin_id===pro.id));
  assert.equal(source.tables[table].find(row=>row.id===client.id).assigned_to,pro.email);
});
test('compartir entre PRO exige vínculo, no permite compartir alumnos recibidos ni activar tutoriales a otro PRO',async()=>{
  const {db}=setup();
  await assert.rejects(listCollaboration(db,pro,{admin_id:other.id},()=>db),/admin_not_linked/);
  await assert.rejects(changeCollaboration(db,pro,{action:'share',admin_id:other.id,portal:'portal',client_id:client.id},()=>db),/admin_not_linked/);
  await changeCollaboration(db,pro,{action:'link',admin_id:other.id});await link(db,other);
  await changeCollaboration(db,pro,{action:'share',admin_id:other.id,portal:'portal',client_id:client.id},()=>db);
  await assert.rejects(share(db,other),/client_not_owned/);
  await assert.rejects(changeCollaboration(db,pro,{action:'tutorial',admin_id:other.id}),/pro_tutorial_not_allowed/);
  assert.equal(db.tables.admin_tutorials?.length||0,0);
  await assert.rejects(changeCollaboration(db,pro,{action:'link',admin_id:pro.id}),/invalid_admin/);
  await assert.rejects(listCollaboration(db,pro,{admin_id:pro.id}),/invalid_admin/);
  const grants=await sharedGrants(other,'portal',db);
  assert.equal(hasClientManagement(other,{...client,assigned_to:admin.email},grants,{allowPro:false}),false);
  assert.equal((await sharedGrants(other,'robinjr',db)).length,0);
});
test('retirar el vínculo revoca gestión y conserva clientes propios y consulta global',async()=>{
  const {db}=setup();await link(db);await share(db);
  await changeCollaboration(db,pro,{action:'unlink',admin_id:admin.id});
  assert.equal(await canManageClient(db,admin,client.id,'portal',{applicationDb:db}),false);
  assert.equal(await canManageClient(db,admin,own.id,'portal',{applicationDb:db}),true);
  assert.equal(db.tables.users.filter(row=>row.role==='client').length,2);
});
test('una asignación compartida no sobrevive al cambio de responsable ni se propaga entre portales',async()=>{
  const {db}=setup();await link(db);await share(db);
  assert.equal((await sharedGrants(admin,'robinjr',db)).length,0);
  db.tables.users.find(row=>row.id===client.id).assigned_to=other.email;
  assert.equal(await canManageClient(db,admin,client.id,'portal',{applicationDb:db}),false);
  assert.equal(hasClientManagement(admin,client,[]),false);
});
test('las cuentas existentes no reciben tutorial al vincularse y solo su PRO puede activarlo',async()=>{
  const {db}=setup();await link(db);
  assert.equal((await tutorialState(db,admin,{portal:'admin'})).required,false);
  await assert.rejects(changeCollaboration(db,other,{action:'tutorial',admin_id:admin.id}),/admin_not_linked/);
  await changeCollaboration(db,pro,{action:'tutorial',admin_id:admin.id});
  const state=await tutorialState(db,admin,{portal:'admin'});
  assert.equal(state.required,true);
  assert.equal(state.steps.some(step=>step.id==='analytics.sales'),false);
  assert.equal(state.steps.some(step=>step.id==='home.students'),true);
});
for(const portal of ['admin','portal','robinjr','community'])test(`el tutorial de ${portal} permite avanzar, volver, reanudar, completar y reactivarse sin saltar pasos`,async()=>{
  const {db}=setup();await link(db);await changeCollaboration(db,pro,{action:'tutorial',admin_id:admin.id});
  let state=await tutorialState(db,admin,{portal});
  await assert.rejects(tutorialState(db,admin,{portal,step:0,revision:state.revision,complete:true},true),/tutorial_incomplete/);
  state=await tutorialState(db,admin,{portal,step:0,revision:state.revision,direction:'next'},true);
  assert.equal((await tutorialState(db,admin,{portal})).step,1);
  await assert.rejects(tutorialState(db,admin,{portal,step:0,revision:state.revision},true),/tutorial_changed/);
  state=await tutorialState(db,admin,{portal,step:1,revision:state.revision,direction:'back'},true);
  assert.equal(state.step,0);
  assert.equal((await tutorialState(db,admin,{portal})).step,0);
  while(state.step<state.steps.length-1)state=await tutorialState(db,admin,{portal,step:state.step,revision:state.revision,direction:'next'},true);
  const completion={portal,step:state.step,revision:state.revision,direction:'next',complete:true};
  assert.equal((await tutorialState(db,admin,completion,true)).required,false);
  assert.equal((await tutorialState(db,admin,{portal})).required,false);
  // A retry after losing the completion response must also release the tour.
  assert.equal((await tutorialState(db,admin,completion,true)).required,false);
  await changeCollaboration(db,pro,{action:'tutorial',admin_id:admin.id});
  state=await tutorialState(db,admin,{portal});
  assert.equal(state.revision,2);
  assert.equal(state.step,0);
  assert.equal(state.required,true);
});
for(const recipient of [admin,other])test(`las notas se envían una vez a ${recipient===other?'otro PRO':'un administrador vinculado'} y nunca incluyen la transcripción bruta`,async()=>{
  const {db}=setup();
  await changeCollaboration(db,pro,{action:'link',admin_id:recipient.id});
  await changeCollaboration(db,pro,{action:'share',admin_id:recipient.id,portal:'portal',client_id:client.id},()=>db);
  db.tables.admin_client_shares[0].created_at=new Date(Date.now()-86400000).toISOString();
  db.tables.meeting_transcripts=[{id:'66666666-6666-4666-8666-666666666666',user_id:client.id,advisor_email:pro.email,title:'Seguimiento',meeting_at:new Date().toISOString(),completed_at:new Date().toISOString(),summary:'Notas de ejemplo',raw_text:'Texto completo privado',status:'completed'}];
  const sent=[];const deps={db,source:db,sendEmail:async message=>{sent.push(message);return {sent:true};}};
  await deliverMeetingNotes('portal',deps);await deliverMeetingNotes('portal',deps);
  assert.equal(sent.length,1);assert.equal(sent[0].to,recipient.email);assert.match(sent[0].text,/Notas de ejemplo/);assert.doesNotMatch(sent[0].text,/Texto completo privado/);
});
test('la cola reintenta el correo y comprueba revocaciones antes de enviarlo',async()=>{
  const {db}=setup();await link(db);await share(db);
  db.tables.admin_client_shares[0].created_at=new Date(Date.now()-86400000).toISOString();
  db.tables.meeting_transcripts=[{id:'66666666-6666-4666-8666-666666666666',user_id:client.id,advisor_email:pro.email,meeting_at:new Date().toISOString(),completed_at:new Date().toISOString(),summary:'Notas',status:'completed'}];
  await deliverMeetingNotes('portal',{db,source:db,sendEmail:async()=>({sent:false})});
  assert.equal(db.tables.admin_meeting_mail[0].status,'pending');
  db.tables.admin_meeting_mail[0].lease_until=null;
  await changeCollaboration(db,pro,{action:'unlink',admin_id:admin.id});
  let sent=0;await deliverMeetingNotes('portal',{db,source:db,sendEmail:async()=>{sent++;return {sent:true};}});
  assert.equal(sent,0);assert.equal(db.tables.admin_meeting_mail[0].status,'revoked');
});
