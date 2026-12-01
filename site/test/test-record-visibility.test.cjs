const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createRequire}=require('node:module');
const {memoryDatabase}=require('../../dev/fixtures/collaboration-db.cjs');

const actor={id:'admin',role:'admin',email:'manuel@project-robin.com',nombre:'Manuel'};
const ordinary={id:'real',role:'client',nombre:'Ana',email:'ana@example.test',lead_id:'real-lead',assigned_to:actor.email,contract_data:null};
const lookalike={...ordinary,id:'lookalike',nombre:'TEST Robin',lead_id:'real-2',email:'test@cliente.example'};
const release={...ordinary,id:'release',nombre:'TEST Robin',apellidos:'Pago Sandbox',lead_id:'ROBIN_RELEASE_TEST_fixture',email:'test-fixture@release-test.invalid'};
const simulated={...ordinary,id:'simulated',lead_id:'simulated-lead',contract_data:{simulated:true,test_run:'fixture'}};

// Projects selected columns as PostgREST does, so missing marker fields fail tests.
function database(seed){
  const db=memoryDatabase(seed),from=db.from;
  db.from=table=>{
    const q=from(table),then=q.then;let columns='*',contains;
    q.select=value=>{columns=value||'*';return q;};
    q.or=()=>q;
    q.contains=(key,value)=>{contains=[key,value];return q;};
    q.then=(done,reject)=>then(result=>{
      let data=result.data;
      if(Array.isArray(data)&&contains)data=data.filter(row=>Object.entries(contains[1]).every(([key,value])=>row[contains[0]]?.[key]===value));
      if(columns!=='*'){
        const project=row=>row&&Object.fromEntries(columns.split(',').map(key=>key.trim()).filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
        data=Array.isArray(data)?data.map(project):project(data);
      }
      return done({...result,data});
    },reject);
    return q;
  };
  return db;
}
function load(file,mocks,context={}){
  const filename=resolve(__dirname,'../..',file),localRequire=createRequire(filename),module={exports:{}};
  vm.runInNewContext(readFileSync(filename,'utf8'),{module,exports:module.exports,require:id=>mocks[id]||localRequire(id),console,process,Date,Map,Set,AbortSignal,...context},{filename});
  return module.exports;
}
function fixtures(){
  const users=[actor,ordinary,lookalike,release,simulated];
  return database({users,
    payments:[...users.slice(1).map(user=>({id:'pay-'+user.id,user_id:user.id,status:'paid',amount:100,paid_at:'2026-12-01T10:00:00Z',payment_data:{}})),{id:'sandbox-charge',user_id:ordinary.id,status:'paid',amount:10000,payment_data:{simulated:true}}],
    documents:users.slice(1).map(user=>({id:'doc-'+user.id,user_id:user.id,status:'pending_review',uploaded_at:'2026-12-01T10:00:00Z'})),
    bookings:users.slice(1).map(user=>({id:'call-'+user.id,user_id:user.id,status:'scheduled',start_at:'2026-12-02T10:00:00Z'})),
    admin_tasks:[{id:'real-task',admin_email:actor.email,user_id:ordinary.id},{id:'test-task',admin_email:actor.email,user_id:release.id},{id:'other-real-task',admin_email:actor.email,user_id:'another-real-client'}],
  });
}
function mocks(db){
  return {
    '../../lib/supabase':{getSupabase:()=>db},
    '../../lib/auth':{readSessionFromEvent:()=>({uid:actor.id})},
    '../../lib/session-user':{getSessionUser:async()=>({data:actor,error:null})},
    '../../lib/client-access':{scopeClients:async query=>({query})},
    '../../lib/student-phone':{attachStudentPhones:async(_db,rows)=>rows},
    '../../lib/admin-supabase':{getAdminSupabase:()=>database({crm_leads:[]})},
    '../../lib/stripe':{isConfigured:()=>false},'../../lib/holded':{isConfigured:()=>false},
    '../../lib/revolut':{isConfigured:()=>false},'../../lib/payment-provider':{name:()=> 'revolut'},
  };
}

for(const app of ['portal','robinjr','admin']){
  for(const name of ['admin-clients-all','admin-clients-list','admin-integration-snapshot'])test(`${app}/${name}: las pruebas siguen guardadas pero no se entregan a las pantallas`,async()=>{
    const db=fixtures(),before=structuredClone(db.tables);
    const {handler}=load(`apps/${app}/netlify/functions/${name}.js`,mocks(db));
    const response=await handler({httpMethod:'GET'});
    assert.equal(response.statusCode,200,response.body);
    const result=JSON.parse(response.body);
    assert.deepEqual(result.clients.map(row=>row.id),['real','lookalike']);
    if(result.payments)assert.deepEqual(result.payments.map(row=>row.id),['pay-real','pay-lookalike']);
    assert.deepEqual(db.tables.users,before.users);
    assert.deepEqual(db.tables.payments,before.payments);
  });
  test(`${app}/dashboard: sin pruebas en clientes, cuotas, documentos, actividad, llamadas ni recuentos`,async()=>{
    const db=fixtures();
    const {loadAdminDashboard}=load(`apps/${app}/lib/admin-dashboard.js`,{
      './client-access':{scopeClients:async query=>({query})},
      './student-phone':{attachStudentPhones:async(_db,rows)=>rows},
      './admins':{ADMIN_EMAILS:new Set([actor.email])},
    });
    const result=await loadAdminDashboard(db,actor,actor.email);
    for(const key of ['clients','payments','documents','bookings']){
      const ids=JSON.parse(JSON.stringify(result[key].map(row=>key==='clients'?row.id:row.user_id)));
      assert.deepEqual(ids,['real','lookalike'],key);
    }
    assert.ok(result.activity.every(row=>['real','lookalike'].includes(row.user_id)));
    assert.deepEqual(JSON.parse(JSON.stringify(result.tasks.map(row=>row.id))),['real-task','other-real-task']);
    assert.equal(result.team[0].clientCount,2);
    assert.equal(db.tables.users.length,5);
    assert.equal(db.tables.payments.length,5);
  });
  for(const name of ['payments-list','admin-payments-list'])test(`${app}/${name}: las cuotas simuladas se guardan pero no se muestran a la familia ni al asesor`,async()=>{
    const db=fixtures(),before=structuredClone(db.tables.payments);
    const overrides=mocks(db);
    if(name==='payments-list')overrides['../../lib/auth']={readSessionFromEvent:()=>({uid:ordinary.id})};
    overrides['../../lib/client-access']={canManageClient:async()=>true};
    overrides['../../lib/payments']={ensurePayments:async()=>db.tables.payments.filter(row=>row.user_id===ordinary.id),invoiceNumber:()=> 'invoice',isPaymentAnnulled:()=>false,effectivePaymentStatus:row=>row.status};
    const {handler}=load(`apps/${app}/netlify/functions/${name}.js`,overrides);
    const response=await handler({httpMethod:'GET',queryStringParameters:{user_id:ordinary.id}});
    assert.equal(response.statusCode,200,response.body);
    assert.deepEqual(JSON.parse(response.body).payments.map(row=>row.id),['pay-real']);
    assert.deepEqual(db.tables.payments,before);
  });
  test(`${app}/notificaciones: no expone nombres TEST ni los cuenta como destinatarios`,async()=>{
    const db=fixtures();
    db.tables.notifications=[{id:'mixed',title:'Aviso general'},{id:'test-only',title:'Aviso para TEST Robin'}];
    db.tables.notification_recipients=[{notification_id:'mixed',user_id:ordinary.id,status:'seen'},{notification_id:'mixed',user_id:release.id,status:'seen'},{notification_id:'test-only',user_id:release.id,status:'pending'}];
    const {handler}=load(`apps/${app}/netlify/functions/admin-notifications.js`,mocks(db));
    const response=await handler({httpMethod:'GET'});assert.equal(response.statusCode,200,response.body);
    const result=JSON.parse(response.body);
    assert.deepEqual(result.notifications.map(row=>row.id),['mixed']);
    assert.deepEqual(result.notifications[0].recipients.map(row=>row.user_id),['real']);
    assert.equal(result.notifications[0].total,1);
    assert.equal(db.tables.notifications.length,2);
    assert.equal(db.tables.notification_recipients.length,3);
  });
  if(app!=='admin')test(`${app}/cumpleaños: conservar cuentas TEST no genera avisos ni correos ficticios`,async()=>{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Madrid',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
    const birth=`2008-${parts.month}-${parts.day}`;
    const db=database({users:[{...release,fecha_nacimiento:birth},{...simulated,fecha_nacimiento:birth}]});
    const {handler}=load(`apps/${app}/netlify/functions/birthday-notifications.js`,{
      '../../lib/supabase':{getSupabase:()=>db},
      '../../lib/email':{sendEmail:async()=>{throw new Error('test_must_not_send_mail');}},
    });
    const response=await handler({body:JSON.stringify({next_run:'scheduled'})});
    assert.equal(response.statusCode,200,response.body);
    assert.deepEqual(JSON.parse(response.body),{ok:true,birthdays:0,notifications:0,advisor_emails:0,errors:0});
    assert.equal(db.tables.users.length,2);
    assert.equal(db.tables.notifications,undefined);
  });
}

test('las cuentas y pagos TEST no cambian las métricas de captación, contratación ni cobros',async()=>{
  const {buildSalesDashboard}=require('../../apps/admin/lib/sales-dashboard');
  const {buildFinanceDashboard}=require('../../apps/admin/lib/finance-dashboard');
  const date='2026-10-15T10:00:00Z';
  const users=[ordinary,release,simulated].map(user=>({...user,contract_signed:true,contract_signed_at:date}));
  const payments=users.map(user=>({id:'pay-'+user.id,user_id:user.id,status:'paid',amount:100,installment:1,paid_at:date,payment_data:{}}));
  const inputs={period:'custom',bounds:{start:new Date('2026-10-01'),end:new Date('2026-11-01'),granularity:'month'},users:users.slice(0,1),payments:payments.slice(0,1),leads:[],marketingExpense:0,marketingAvailable:false,metaCampaigns:[],metaAvailable:false,invoices:[],ledgerEntries:[],treasuryHistory:[]};
  const added={...inputs,users,payments:[...payments,{id:'sandbox-charge',user_id:ordinary.id,amount:9000,status:'paid',paid_at:date,payment_data:{simulated:true}}]};
  const {syncedAt: addedSalesSync,...addedSales}=buildSalesDashboard(added);
  const {syncedAt: baselineSalesSync,...baselineSales}=buildSalesDashboard(inputs);
  assert.deepEqual(addedSales,baselineSales);
  const {syncedAt: addedSync,...addedFinance}=await buildFinanceDashboard(added);
  const {syncedAt: baselineSync,...baselineFinance}=await buildFinanceDashboard(inputs);
  assert.deepEqual(addedFinance,baselineFinance);
});

test('Community excluye cuentas de prueba y sus solicitudes y entregas sin borrar nada',async()=>{
  const db=database({subscribers:[{...ordinary,role:'subscriber'},{...release,role:'subscriber'}],
    service_requests:[{id:'real-request',user_id:ordinary.id,status:'open'},{id:'test-request',user_id:release.id,status:'open'}],
    challenge_submissions:[{id:'real-submission',user_id:ordinary.id},{id:'test-submission',user_id:release.id}],
  });
  const {handler}=load('apps/community/backend/functions/sub-admin-data.js',{
    '../lib/supabase':{getSupabase:()=>db},'../lib/auth':{readSessionFromEvent:()=>({role:'subscriber_admin'})},
    '../lib/application-permissions':{readApplicationIdentity:async()=>actor,canUseRobinPlan:()=>true},
    '../lib/subscriber-avatars':{signedMentorPhotoPaths:async()=>new Map()},
    '../../../../packages/admin-collaboration/access.cjs':{sharedGrants:async()=>[],hasClientManagement:()=>true},
  });
  const response=await handler({httpMethod:'GET'});assert.equal(response.statusCode,200,response.body);
  const result=JSON.parse(response.body);
  assert.deepEqual(result.users.map(row=>row.id),['real']);
  assert.deepEqual(result.requests.map(row=>row.id),['real-request']);
  assert.deepEqual(result.submissions.map(row=>row.id),['real-submission']);
  assert.equal(result.counts.users,1);assert.equal(result.counts.requests,1);
  assert.equal(db.tables.subscribers.length,2);assert.equal(db.tables.service_requests.length,2);
});

test('cancelar un pago sandbox cierra la prueba conservando usuario, pagos e intentos',async()=>{
  const state={admin_id:actor.id,userId:release.id,leadId:release.lead_id,email:release.email,orderId:'sandbox-order'};
  const db=database({users:[release],payments:[{id:'payment',user_id:release.id}],payment_attempts:[{id:'attempt',user_id:release.id}],webhook_log:[{id:'state',source:'release_payment_state',result:'pending',payload:state}]});
  const before=structuredClone(db.tables);
  const {runProductionPaymentAction}=load('apps/admin/lib/release-payment-production.cjs',{
    '@supabase/supabase-js':{createClient:()=>db},
    '../../../site/app-env.cjs':{runInApp:(_app,fn)=>fn(),runInAppWithEnv:(_app,_env,fn)=>fn()},
  },{
    process:{env:{REVOLUT_SANDBOX_MERCHANT_SECRET_KEY:'fake-sandbox',HOLDED_DEMO_API_PAT:'fake-demo',HOLDED_API_PAT:'fake-real',SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-service'}},
    fetch:async url=>{assert.equal(url,'https://sandbox-merchant.revolut.com/api/orders/sandbox-order');return {ok:true,json:async()=>({state:'cancelled'})};},
  });
  const result=await runProductionPaymentAction('cleanup',actor.id);
  assert.equal(result.status,'cancelled');
  for(const table of ['users','payments','payment_attempts'])assert.deepEqual(db.tables[table],before[table]);
  assert.equal(db.tables.webhook_log[0].result,'closed');
});

test('las cuentas de diagnóstico se conservan tanto si la prueba termina bien como si falla',async()=>{
  const db=database({users:[]});
  const {withFixture}=load('apps/admin/lib/release-live-flow.cjs',{
    '@supabase/supabase-js':{createClient:()=>db},'../../../site/app-env.cjs':{runInApp:(_app,fn)=>fn()},
    '../../portal/lib/auth':{hashPassword:()=> 'test-hash'},
    ...Object.fromEntries(['onboarding-origin','onboarding-dni-save','onboarding-contract','onboarding-profile','onboarding-state','auth-login'].map(name=>[`../../portal/netlify/functions/${name}`,{handler:async()=>{throw new Error('not_called');}}])),
  },{process:{env:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-service'}}});
  assert.equal(await withFixture('portal',async()=> 'completed'),'completed');
  await assert.rejects(withFixture('portal',async()=>{throw new Error('test_failed');}),/test_failed/);
  assert.equal(db.tables.users.length,2);
  const {isReleaseTestUser}=require('../../packages/auth/release-test.cjs');
  assert.ok(db.tables.users.every(isReleaseTestUser));
});

test('detener una simulación comercial conserva sus leads, clientes, campañas y pagos',async()=>{
  const db=fixtures();
  db.tables.crm_leads=[{id:'test-lead',is_test:true,source_payload:{test_run:'run'}}];
  db.tables.sales_simulated_meta_campaigns=[{id:'test-campaign',test_run:'run'}];
  db.tables.sales_test_runs=[{test_run:'run',status:'active'}];
  const before=structuredClone(db.tables);
  const overrides=mocks(db);
  overrides['../../lib/admin-supabase']={getAdminSupabase:()=>db};
  overrides['../../lib/sales-test-mode']={activeSalesTestRun:async()=>({test_run:'run'})};
  const {handler}=load('apps/admin/netlify/functions/admin-sales-test.js',overrides);
  const response=await handler({httpMethod:'POST',body:JSON.stringify({action:'stop'})});
  assert.equal(response.statusCode,200,response.body);
  assert.equal(JSON.parse(response.body).preserved,true);
  for(const table of ['users','payments','crm_leads','sales_simulated_meta_campaigns'])assert.deepEqual(db.tables[table],before[table]);
  assert.equal(db.tables.sales_test_runs[0].status,'stopped');
});
