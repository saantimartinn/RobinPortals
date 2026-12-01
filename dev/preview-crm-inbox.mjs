// CRM preview backed by isolated, in-memory PostgreSQL and the real return RPC.
// It never loads environment files or connects to production or mail providers.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(import.meta.url);
const {createCrmInboxDatabase,seedCrmInboxPreview,actor}=require('./fixtures/crm-inbox-db.cjs');
const db=await createCrmInboxDatabase();
await seedCrmInboxPreview(db);
const port=Number(process.env.ROBIN_CRM_INBOX_PREVIEW_PORT||8897);
const dist=resolve(root,'apps/admin/dist');
const start='/admin/bandeja-leads?view=lost&section=definitive';
const filename=resolve(root,'apps/admin/netlify/functions/admin-crm-leads.js');
const localRequire=createRequire(filename),module={exports:{}};
const mocks={
  '../../lib/supabase':{getSupabase:()=>({})},
  '../../lib/admin-supabase':{getAdminSupabase:()=>({async rpc(name,args){
    if(name!=='return_crm_lead_to_inbox')throw new Error('preview_rpc_not_allowed');
    try{
      const {rows}=await db.query('select return_crm_lead_to_inbox($1,$2,$3) as lead',[args.p_lead_id,args.p_from_future,args.p_actor_id]);
      return {data:rows[0].lead,error:null};
    }catch(error){return {data:null,error:{code:error.code,message:error.message}};}
  }})},
  '../../lib/auth':{readSessionFromEvent:()=>({uid:actor.id})},
  '../../lib/admin-auth':{findAdminForSession:async()=>actor},
  '../../lib/crm-identity':{syncCrmIdentity:async()=>({available:true})},
};
vm.runInNewContext(await readFile(filename,'utf8'),{module,exports:module.exports,console,process,URL,require:id=>mocks[id]||localRequire(id)},{filename});

function json(res,data,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function body(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536)throw new Error('preview_request_too_large');}return raw;}
const banner='<div style="position:fixed;bottom:76px;right:12px;max-width:calc(100vw - 24px);z-index:20;display:flex;align-items:center;gap:12px;padding:8px 12px;background:white;border:1px solid #2d3a64;border-radius:8px;font:12px Arial;color:#2d3a64">Preview local · datos ficticios<form method="post" action="/__preview/reset"><button style="font:inherit;cursor:pointer">Reiniciar ejemplos</button></form></div>';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.jpg':'image/jpeg','.woff2':'font/woff2'};

const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,`http://localhost:${port}`),path=url.pathname;
    if(path==='/'){res.writeHead(302,{Location:start});return res.end();}
    if(path==='/__preview/reset'&&req.method==='POST'){
      await db.exec('truncate crm_future_leads,crm_leads,crm_users cascade;alter sequence robin_crm_display_id_seq restart with 1;');
      await seedCrmInboxPreview(db);res.writeHead(303,{Location:start});return res.end();
    }
    if(path==='/__preview/status')return json(res,{production:false,leads:(await db.query('select * from crm_leads order by name')).rows,futureLeads:(await db.query('select * from crm_future_leads order by name')).rows});
    if(path==='/portal/api/me'||path==='/api/me')return json(res,actor);
    if(path==='/api/admin/users')return json(res,{users:[actor],current_is_pro:true});
    if(path==='/api/admin/tutorial')return json(res,{required:false});
    if(path==='/api/admin/crm/heartbeat')return json(res,{ok:true});
    if(path==='/api/admin/holded/snapshot')return json(res,null);
    if(path==='/api/admin/integration-snapshot')return json(res,{admin:actor,clients:[],payments:[],connections:{stripe:false,holded:false,email:false},portalUrl:`http://localhost:${port}`});
    if(path==='/api/admin/crm/leads'){
      if(req.method==='GET')return json(res,{leads:(await db.query('select * from crm_leads order by source_created_at desc')).rows});
      const raw=await body(req),input=JSON.parse(raw||'{}');
      if(req.method!=='POST'||input.action!=='return_to_inbox')return json(res,{error:'preview_write_not_allowed',detail:'Esta preview solo permite devolver los leads de ejemplo a la bandeja.'},405);
      const result=await module.exports.handler({httpMethod:'POST',headers:req.headers,body:raw});
      return json(res,JSON.parse(result.body),result.statusCode);
    }
    if(path==='/api/admin/crm/future-leads'&&req.method==='GET')return json(res,{leads:(await db.query('select * from crm_future_leads order by moved_at desc')).rows});
    if(path==='/api/admin/crm/lead-notes'&&req.method==='GET'){
      const {rows}=await db.query("select id,lead_id,metadata,created_at from crm_lead_events where lead_id=$1 and event_type='team_note' order by created_at",[url.searchParams.get('leadId')]);
      return json(res,{notes:rows.map(row=>({id:row.id,leadId:row.lead_id,body:row.metadata.body,authorName:row.metadata.author_name,createdAt:row.created_at}))});
    }
    if(path==='/api/admin/crm/lead-calls'&&req.method==='GET'){
      const {rows}=await db.query('select * from crm_lead_calls where lead_id=$1 order by occurred_at desc',[url.searchParams.get('leadId')]);
      return json(res,{calls:rows.map(row=>({id:row.id,leadId:row.lead_id,kind:row.kind,durationMinutes:row.duration_minutes,notes:row.notes,authorName:row.author_name,occurredAt:row.occurred_at}))});
    }
    if(path==='/api/admin/crm/recommender'&&req.method==='GET')return json(res,{count:0,latest:null});
    if(path==='/api/admin/crm/reactivation'&&req.method==='GET')return json(res,{enabled:false,enrollment:null,count:0,templates:[],messages:[],testTo:'demo@example.test'});
    if(path.startsWith('/api/')||path.startsWith('/portal/api/'))return json(res,{error:'preview_not_connected',detail:'Esta función no está conectada en la preview local.'},503);
    if(!/^\/admin(?:\/|$)/.test(path))return json(res,{error:'not_found'},404);
    const relative=decodeURIComponent(path.replace(/^\/admin\/?/,''));
    let file=resolve(dist,relative||'index.html');
    if(file!==dist&&!file.startsWith(dist+sep))return json(res,{error:'not_found'},404);
    if(!extname(relative))file=resolve(dist,'index.html');
    let content=await readFile(file);
    if(extname(file)==='.html')content=Buffer.from(content.toString().replace('</body>',banner+'</body>'));
    res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'none'"});res.end(content);
  }catch(error){json(res,{error:error.code||'preview_error',detail:error.message},500);}
});
server.listen(port,'127.0.0.1',()=>console.log(`Preview local de Lost: http://localhost:${port}${start}`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(async()=>{await db.close();process.exit(0);}));
