// Isolated PostgreSQL fixtures for the CRM inbox preview and regression tests.
// No environment files, credentials, or remote databases are used.
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createRequire}=require('node:module');
const root=resolve(__dirname,'../..');
const {PGlite}=createRequire(resolve(root,'apps/admin/package.json'))('@electric-sql/pglite');
const actor={id:'11111111-1111-4111-8111-111111111111',nombre:'Manuel',email:'manuel@project-robin.com',role:'admin',is_application_admin:true,is_pro_admin:true};
const ids={lost:'22222222-2222-4222-8222-222222222222',overdue:'33333333-3333-4333-8333-333333333333',future:'44444444-4444-4444-8444-444444444444',active:'55555555-5555-4555-8555-555555555555'};

async function createCrmInboxDatabase(){
  const db=new PGlite();
  try{
    await db.exec('create role anon;create role authenticated;create role service_role;create publication supabase_realtime;');
    for(const file of [
      'migrations/20260923120000_create_crm_leads.sql',
      'migrations/20260923150000_connect_crm_frontend.sql',
      'admin-migrations/202609300001_create_crm_performance_history.sql',
      'admin-migrations/202610130001_create_crm_call_history.sql',
      'admin-migrations/202610130002_create_crm_future_leads.sql',
      'admin-migrations/202610190003_add_crm_leads_display_id.sql',
      'admin-migrations/202611040001_add_crm_lead_messages.sql',
      'admin-migrations/202612010001_return_crm_leads_to_inbox.sql',
      'admin-migrations/202612040001_add_robin_jr_lead_type.sql',
    ]){
      const sql=readFileSync(resolve(root,'apps/admin/supabase',file),'utf8').replace(/create extension if not exists pgcrypto;/g,'');
      await db.exec(sql);
    }
    return db;
  }catch(error){await db.close();throw error;}
}

async function seedCrmInboxPreview(db){
  await db.query('insert into crm_users(id,name,email,role) values($1,$2,$3,$4)',[actor.id,'Manuel',actor.email,'admin']);
  for(const [key,name,age,stage,owner,campaign]of [
    ['lost','Lucía Martín',85,'Lost','Manuel','Campaña continua Candela'],
    ['overdue','Diego López',45,'Por contactar',null,'PORTUGAL II'],
    ['future','Sofía Ruiz',110,'Contactado','Manuel','Webinar 21-11'],
    ['active','Ana Vega',2,'Por contactar',null,'Campaña continua Candela'],
  ]){
    const enteredAt=new Date(Date.now()-age*86400000).toISOString();
    const payload={source:'meta',campaign_name:campaign,external_id:`meta-${key}`,ad_id:`ad-${key}`,utm_source:'facebook',utm_campaign:campaign,course:'2º de Bachillerato',field_data:{pais:'España',interes:'Business'},crm_notes:[{id:`note-${key}`,kind:'note',body:'Conservar esta nota comercial original.',authorName:'Manuel',createdAt:enteredAt}],...(stage==='Lost'?{lost_reason:'price',lost_reason_detail:'Presupuesto del curso anterior'}:{})};
    await db.query(`insert into crm_leads(id,name,email,phone,crm_stage,owner_names,owner_id,updated_by_user_id,source_payload,campaign_notion_urls,source_created_at,created_at,source_updated_at,comment,heat,contact_role,lost_at)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$11,$12,68,'madre',$13)`,
      [ids[key],name,`${key}@example.test`,'+34 600 000 000',stage,owner?[owner]:[],owner?actor.id:null,actor.id,JSON.stringify(payload),[campaign],enteredAt,'Datos del formulario original. País: España',stage==='Lost'?enteredAt:null]);
    await db.query("insert into crm_lead_events(lead_id,user_id,actor_id,event_type,metadata,created_at) values($1,$2,$2,'team_note',$3,$4)",[ids[key],actor.id,JSON.stringify({body:'Retomar el contacto según lo hablado con la familia.',author_name:'Manuel'}),enteredAt]);
    await db.query("insert into crm_lead_calls(lead_id,actor_id,author_name,duration_minutes,notes,occurred_at) values($1,$2,'Manuel',12,'Llamada de orientación original',$3)",[ids[key],actor.id,enteredAt]);
  }
  await db.query("select move_crm_lead_to_future($1,'2027-28',$2,'Manuel')",[ids.future,actor.id]);
}

module.exports={createCrmInboxDatabase,seedCrmInboxPreview,actor,ids};
