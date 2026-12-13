const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const sql = readFileSync(resolve(__dirname,'../../portal/supabase/migrations/202612130004_student_referral_credits.sql'),'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function setup({ third = true, paid = false, custom = false } = {}) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table users(id uuid primary key,email text,lead_id text,role text,contract_data jsonb);
    create table payments(id uuid primary key default gen_random_uuid(),user_id uuid references users,installment integer,amount numeric,currency text default 'EUR',status text default 'locked',paid_at timestamptz,payment_data jsonb,unique(user_id,installment));
    create table payment_attempts(id uuid primary key default gen_random_uuid(),user_id uuid,payment_id uuid,kind text,amount_minor bigint,currency text,status text default 'created');
    grant select,insert,update on users,payments,payment_attempts to service_role;
  `);
  await db.query('insert into users(id,email) values($1,$2)',[id(1),'student@example.test']);
  await db.query("insert into payments(user_id,installment,amount,status) values($1,1,700,'paid'),($1,2,1000,'locked')",[id(1)]);
  if(third)await db.query('insert into payments(id,user_id,installment,amount,status,payment_data) values($1,$2,3,1000,$3,$4)',[id(3),id(1),paid?'paid':'locked',custom?{amount_custom:true}:null]);
  await db.exec(sql); await db.exec(sql);
  const grant = (lead,student=id(1)) => db.query('select grant_student_referral_credit($1,$2,$3) as result',[id(lead),student,'advisor@example.test']).then(r=>r.rows[0].result);
  const thirdPayment = () => db.query('select amount::float8 as amount,status,payment_data from payments where installment=3').then(r=>r.rows[0]);
  return { db, grant, thirdPayment };
}
test('acumula 150 EUR por lead una sola vez y conserva el descuento tras recalcular precios',async t=>{
  const {db,grant,thirdPayment}=await setup();t.after(()=>db.close());
  assert.equal((await grant(10)).third_payment_amount,850);
  assert.equal((await grant(10)).third_payment_amount,850);
  assert.equal((await grant(11)).third_payment_amount,700);
  await db.exec('update payments set amount=1000 where installment=3');
  assert.equal((await thirdPayment()).amount,700);
  assert.deepEqual((await db.query('select amount::float8 as amount from payments where installment<3 order by installment')).rows,[{amount:700},{amount:1000}]);
  assert.equal((await db.query('select count(*)::int as n from student_referral_credits')).rows[0].n,2);
});
test('respeta importes personalizados y acumula nuevos referidos sobre el saldo correcto',async t=>{
  const {db,grant,thirdPayment}=await setup({custom:true});t.after(()=>db.close());
  await grant(10);
  await db.exec("update payments set amount=600,payment_data=payment_data||'{\"amount_custom\":true}' where installment=3");
  assert.equal((await thirdPayment()).amount,600);
  await grant(11);assert.equal((await thirdPayment()).amount,450);
});
test('un pago cobrado queda intacto y un tercer pago futuro recibe el crédito al crearse',async t=>{
  const paid=await setup({paid:true});t.after(()=>paid.db.close());
  assert.equal((await paid.grant(10)).pending,true);
  assert.equal((await paid.thirdPayment()).amount,1000);
  const missing=await setup({third:false});t.after(()=>missing.db.close());
  assert.equal((await missing.grant(10)).pending,true);
  await missing.db.query('insert into payments(user_id,installment,amount) values($1,3,1000)',[id(1)]);
  assert.equal((await missing.thirdPayment()).amount,850);
});
test('una cuota cubierta queda en cero y saldada sin generar un cobro ni importes negativos',async t=>{
  const {db,grant,thirdPayment}=await setup();t.after(()=>db.close());
  for(let n=10;n<17;n++)await grant(n);
  const p=await thirdPayment();assert.equal(p.amount,0);assert.equal(p.status,'paid');assert.equal(p.payment_data.settled_by,'referral_discount');
  assert.equal(p.payment_data.referral_discount_amount,1000);
});
test('protege un checkout abierto, aplica el crédito al cancelarlo y rechaza precios obsoletos',async t=>{
  const {db,grant,thirdPayment}=await setup();t.after(()=>db.close());
  await db.query("insert into payment_attempts(user_id,payment_id,kind,amount_minor,currency,status) values($1,$2,'installment',100000,'EUR','pending')",[id(1),id(3)]);
  assert.equal((await grant(10)).pending,true);assert.equal((await thirdPayment()).amount,1000);
  await db.exec("update payment_attempts set status='cancelled'");
  assert.equal((await thirdPayment()).amount,850);
  await assert.rejects(db.query("insert into payment_attempts(user_id,payment_id,kind,amount_minor,currency) values($1,$2,'installment',100000,'EUR')",[id(1),id(3)]),e=>e.code==='40001');
});
test('rechaza administradores, cambios de alumno y accesos públicos a los créditos',async t=>{
  const {db,grant}=await setup();t.after(()=>db.close());
  await db.query("insert into users(id,email,role) values($1,'admin@example.test','admin'),($2,'other@example.test',null)",[id(2),id(4)]);
  await assert.rejects(grant(10,id(2)),e=>e.code==='22023');
  await grant(10);
  await assert.rejects(grant(10,id(4)),e=>e.code==='22023');
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from student_referral_credits'),e=>e.code==='42501');
  await assert.rejects(grant(11),e=>e.code==='42501');
  await db.exec('reset role');
});
test('el alta por grupo aplica todos los créditos en una transacción y revierte un grupo inválido',async t=>{
  const {db,thirdPayment}=await setup();t.after(()=>db.close());
  const batch=rows=>db.query('select grant_student_referral_credits($1,$2) as result',[JSON.stringify(rows),'advisor@example.test']);
  await assert.rejects(batch([{crm_lead_id:id(10),student_id:id(1)},{crm_lead_id:id(11),student_id:id(999)}]));
  assert.equal((await thirdPayment()).amount,1000);
  assert.equal((await db.query('select count(*)::int as n from student_referral_credits')).rows[0].n,0);
  const rows=[{crm_lead_id:id(10),student_id:id(1)},{crm_lead_id:id(11),student_id:id(1)}];
  await batch(rows);await batch(rows);assert.equal((await thirdPayment()).amount,700);
});
