import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

const migration=readFileSync("supabase/migrations/20261231125724_retention_email_opt_in.sql","utf8");
async function setup() {
  const db=new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role; create schema auth;"+
    "create table auth.users (id uuid primary key,email text,email_confirmed_at timestamptz,last_sign_in_at timestamptz,banned_until timestamptz);"+
    "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;"+
    "create function auth.role() returns text language sql stable as $$ select current_setting('request.jwt.claim.role',true) $$;"+
    "create table public.users(id uuid primary key);"+
    "create table public.businesses(id uuid primary key,owner_id uuid references public.users(id),name text,created_at timestamptz);"+
    "create table public.business_users(id uuid primary key default gen_random_uuid(),business_id uuid,user_id uuid,role text);"+
    "create table public.subscriptions(id uuid primary key default gen_random_uuid(),business_id uuid,status text,current_period_end timestamptz);"+
    "create table public.sales(business_id uuid,created_at timestamptz);create table public.stock_movements(business_id uuid,created_at timestamptz);"+
    "create table public.debt_payments(business_id uuid,created_at timestamptz);create table public.expenses(business_id uuid,created_at timestamptz);"+
    "create table public.products(business_id uuid,created_at timestamptz,updated_at timestamptz);create table public.customers(business_id uuid,created_at timestamptz,updated_at timestamptz);");
  await db.exec(migration);return db;
}
async function auth(db:PGlite,role:"authenticated"|"service_role"|"anon",id="") {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[id,role]);
  await db.exec("set role "+role);
}
async function fixture(db:PGlite,opts:{email?:string;confirmed?:boolean;owner?:boolean;valid?:boolean;days?:number;operated?:boolean}={}){
  await db.exec("reset role");
  const uid=randomUUID(),bid=randomUUID(),email=opts.email??"owner-"+uid+"@merchant.invalid",days=opts.days??10;
  await db.query("insert into auth.users(id,email,email_confirmed_at,last_sign_in_at) values($1,$2,case when $3 then now()-interval '60 days' else null end,now()-interval '1 day'*$4)",[uid,email,opts.confirmed!==false,days]);
  await db.query("insert into public.users values($1)",[uid]);
  await db.query("insert into public.businesses values($1,$2,'Mercearia',now()-interval '1 day'*$3)",[bid,uid,days]);
  await db.query("insert into public.business_users(business_id,user_id,role) values($1,$2,$3)",[bid,uid,opts.owner===false?"funcionario":"admin"]);
  if(opts.valid!==false)await db.query("insert into public.subscriptions(business_id,status,current_period_end) values($1,'active',now()+interval '30 days')",[bid]);
  else await db.query("insert into public.subscriptions(business_id,status,current_period_end) values($1,'active',now()-interval '1 day')",[bid]);
  if(opts.operated!==false)await db.query("insert into public.sales values($1,now()-interval '1 day'*$2)",[bid,days]);
  return {uid,bid,email};
}
async function optIn(db:PGlite,x:{uid:string},days:number) {
  await auth(db,"authenticated",x.uid);
  const result=await db.query<{enabled:boolean}>("select public.retention_email_preference(true) as enabled");
  await db.exec("reset role");
  // Time-travel only synthetic rows, keep the DB's actual now() fixed.
  if(result.rows[0]!.enabled)await db.query("update public.retention_email_preferences set consent_at=now()-interval '1 day'*$2,last_seen_at=now()-interval '1 day'*$2 where user_id=$1",[x.uid,days]);
  return result.rows[0]!.enabled;
}
type Due={user_id:string;email:string;kind:string;episode:string|Date};
async function due(db:PGlite){await auth(db,"service_role");return (await db.query<Due>("select * from public.retention_email_due()")).rows;}
async function claim(db:PGlite,d:Due,hash="a".repeat(64)){await auth(db,"service_role");return (await db.query<{id:string;email:string}>("select * from public.retention_email_claim($1,$2,$3,$4,$5)",[d.user_id,d.email,d.kind,d.episode,hash])).rows[0];}

test("migration starts empty, denies client data/cron access, allows only own confirm owner opt-in",async()=>{
  const db=await setup();try{
    const legit=await fixture(db,{days:0.5}), pending=await fixture(db,{confirmed:false}), staff=await fixture(db,{owner:false});
    assert.equal((await due(db)).length,0);
    await auth(db,"authenticated",legit.uid);
    assert.equal((await db.query<{enabled:boolean}>("select public.retention_email_preference(null) as enabled")).rows[0]!.enabled,false);
    await assert.rejects(db.query("select * from public.retention_email_preferences"),/permission denied/);
    await assert.rejects(db.query("select * from public.retention_email_due()"),/permission denied/);
    await auth(db,"anon"); await assert.rejects(db.query("select public.retention_email_preference(true)"),/permission denied/);
    assert.equal(await optIn(db,pending,10),false);
    assert.equal(await optIn(db,staff,10),false);
    assert.equal(await optIn(db,legit,0.25),true);
    const list=await due(db);assert.equal(list.length,1);assert.equal(list[0]!.user_id,legit.uid);assert.equal(list[0]!.kind,"welcome");
    assert.deepEqual((await db.query("select * from public.retention_email_due_counts()")).rows,[{kind:"welcome",eligible:1}]);
  }finally{await db.close();}
});

test("welcome once after onboarding+consent; opted-in active merchant only and excludes QA, expired, no usage, changed email",async()=>{
  const db=await setup();try{
    const welcome=await fixture(db,{days:1,operated:false}), invalid=await fixture(db,{valid:false}), qa=await fixture(db,{email:"owner+contacerta-otp-qa-20261230@gmail.com"}), noUsage=await fixture(db,{operated:false}), changed=await fixture(db);
    // consent after onboarding, within 24h. Real clock slightly after yesterday: use setting now.
    await auth(db,"authenticated",welcome.uid); await db.query("select public.retention_email_preference(true)");
    await db.exec("reset role");await db.query("update public.retention_email_preferences set consent_at=(select created_at+interval '1 hour' from public.businesses where id=$2) where user_id=$1",[welcome.uid,welcome.bid]);
    for(const x of [invalid,qa,noUsage,changed])assert.equal(await optIn(db,x,10),true);
    await db.exec("reset role"); await db.query("update auth.users set email='changed@merchant.invalid' where id=$1",[changed.uid]);
    const list=await due(db);assert.deepEqual(list.map(x=>[x.user_id,x.kind]),[[welcome.uid,"welcome"]]);
    const c=await claim(db,list[0]!);assert.ok(c);assert.equal((await due(db)).length,0);
  }finally{await db.close();}
});


test("inactive reminders remain unavailable; welcome claim/opt-out durable and scoped",async()=>{
 const db=await setup();try{
  const old=await fixture(db,{days:10}), a=await fixture(db,{days:0.5}), b=await fixture(db,{days:0.5});
  await optIn(db,old,10);await optIn(db,a,0.25);await optIn(db,b,0.25);
  const list=await due(db);assert.equal(list.length,2);assert.ok(list.every(x=>x.kind==="welcome"));
  const first=list.find(x=>x.user_id===a.uid)!;assert.ok(first);
  assert.equal(await claim(db,{...first,kind:"inactive_7"},"b".repeat(64)),undefined);
  const c=await claim(db,first);assert.ok(c);assert.equal(await claim(db,first,"c".repeat(64)),undefined);
  await db.query("select public.retention_email_unsubscribe($1)",["d".repeat(64)]);
  await db.exec("reset role");assert.equal((await db.query<{enabled:boolean}>("select enabled from public.retention_email_preferences where user_id=$1",[a.uid])).rows[0]!.enabled,true);
  await auth(db,"service_role");await db.query("select public.retention_email_unsubscribe($1)",["a".repeat(64)]);
  await db.query("select public.retention_email_unsubscribe($1)",["a".repeat(64)]);
  await db.exec("reset role");assert.deepEqual((await db.query<{enabled:boolean}>("select enabled from public.retention_email_preferences where user_id in ($1,$2) order by enabled",[a.uid,b.uid])).rows.map(x=>x.enabled),[false,true]);
 }finally{await db.close();}
});
test("opt-out after listing prevents welcome claim; global rolling cap is durable",async()=>{
 const db=await setup();try{
  const a=await fixture(db,{days:0.5});await optIn(db,a,0.25);
  const list=await due(db);assert.equal(list.length,1);
  await auth(db,"authenticated",a.uid);await db.query("select public.retention_email_preference(false)");
  assert.equal(await claim(db,list[0]!,"f".repeat(64)),undefined);
  for(let i=0;i<6;i++){const x=await fixture(db,{days:0.5});await optIn(db,x,0.25);}
  const eligible=await due(db);assert.equal(eligible.length,6);
  let accepted=0;for(let i=0;i<eligible.length;i++){if(await claim(db,eligible[i]!,String(i).repeat(64)))accepted++;}
  assert.equal(accepted,5);
 }finally{await db.close();}
});
