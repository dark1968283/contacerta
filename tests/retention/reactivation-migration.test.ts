import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID,randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
const migrations=["20261231125724_retention_email_opt_in.sql","20261231125745_retention_welcome_disable_activity_touch.sql","20270102001304_reactivation_email_consent.sql"].map(f=>readFileSync("supabase/migrations/"+f,"utf8"));
async function setup(){
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,last_sign_in_at timestamptz,banned_until timestamptz);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;
 CREATE TABLE public.users(id uuid PRIMARY KEY);
 CREATE TABLE public.businesses(id uuid PRIMARY KEY,owner_id uuid REFERENCES public.users(id),name text,created_at timestamptz);
 CREATE TABLE public.business_users(business_id uuid,user_id uuid,role text);
 CREATE TABLE public.subscriptions(business_id uuid,status text,current_period_end timestamptz);
 CREATE TABLE public.platform_admins(auth_user_id uuid,email text,active boolean);
 CREATE TABLE public.sales(business_id uuid,created_at timestamptz);
 CREATE TABLE public.stock_movements(business_id uuid,created_at timestamptz);
 CREATE TABLE public.debt_payments(business_id uuid,created_at timestamptz);
 CREATE TABLE public.expenses(business_id uuid,created_at timestamptz);
 CREATE TABLE public.products(business_id uuid,created_at timestamptz,updated_at timestamptz);
 CREATE TABLE public.customers(business_id uuid,created_at timestamptz,updated_at timestamptz);`);
 for(const migration of migrations)await db.exec(migration);
 return db;
}
async function as(db:PGlite,role:"anon"|"authenticated"|"service_role",id=""){
 await db.exec("RESET ROLE");
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[id,role]);
 await db.exec("SET ROLE "+role);
}
async function gates(db:PGlite,consent:boolean,send:boolean){
 await db.exec("RESET ROLE");
 await db.query("UPDATE retention_private.reactivation_consent_control SET consent_open=$1,send_open=$2",[consent,send]);
}
type Fixture={uid:string,bid:string,email:string,days:number};
async function fixture(db:PGlite,opts:{days?:number;email?:string;name?:string;staff?:boolean;confirmed?:boolean;banned?:boolean;valid?:boolean;operated?:boolean;platform?:boolean;duplicateSub?:boolean;multipleBusiness?:boolean}={}):Promise<Fixture>{
 await db.exec("RESET ROLE");
 const uid=randomUUID(),bid=randomUUID(),email=opts.email??"owner-"+uid+"@merchant.invalid",days=opts.days??10;
 await db.query("INSERT INTO auth.users VALUES($1,$2,CASE WHEN $3 THEN now()-interval '60 days' ELSE null END,now()-interval '1 day'*$4,CASE WHEN $5 THEN now()+interval '2 days' ELSE null END)",[uid,email,opts.confirmed!==false,days,!!opts.banned]);
 await db.query("INSERT INTO public.users VALUES($1)",[uid]);
 await db.query("INSERT INTO public.businesses VALUES($1,$2,$3,now()-interval '1 day'*$4)",[bid,uid,opts.name??"Mercearia",days+2]);
 await db.query("INSERT INTO public.business_users VALUES($1,$2,$3)",[bid,uid,opts.staff?"funcionario":"admin"]);
 await db.query("INSERT INTO public.subscriptions VALUES($1,'active',CASE WHEN $2 THEN now()+interval '30 days' ELSE now()-interval '1 day' END)",[bid,opts.valid!==false]);
 if(opts.duplicateSub)await db.query("INSERT INTO public.subscriptions VALUES($1,'active',now()+interval '2 days')",[bid]);
 if(opts.multipleBusiness)await db.query("INSERT INTO public.businesses VALUES($1,$2,'Outra',now()-interval '1 day')",[randomUUID(),uid]);
 if(opts.platform)await db.query("INSERT INTO public.platform_admins VALUES($1,$2,true)",[uid,email]);
 if(opts.operated!==false)await db.query("INSERT INTO public.sales VALUES($1,now()-interval '1 day'*$2)",[bid,days]);
 return {uid,bid,email,days};
}
type Status={ok:boolean;enabled:boolean;valid:boolean;eligible:boolean};
async function pref(db:PGlite,x:Fixture,value:boolean|null,version=1){
 await as(db,"authenticated",x.uid);
 return (await db.query<{v:Status}>("SELECT public.reactivation_email_preference($1::boolean,$2::int) AS v",[value,version])).rows[0]!.v;
}
async function optIn(db:PGlite,x:Fixture){
 const p=await pref(db,x,true);
 await db.exec("RESET ROLE");
 if(p.ok)await db.query("UPDATE retention_private.reactivation_email_consent SET consented_at=now()-interval '1 day'*$2,last_seen_at=now()-interval '1 day'*$2 WHERE user_id=$1",[x.uid,x.days+1]);
 return p;
}
type Due={user_id:string;email:string;kind:"inactive_7"|"inactive_21";episode:string|Date};
async function due(db:PGlite){await as(db,"service_role");return (await db.query<Due>("SELECT * FROM public.reactivation_email_due()")).rows;}
async function counts(db:PGlite){await as(db,"service_role");return (await db.query("SELECT * FROM public.reactivation_email_due_counts()")).rows;}
const token=()=>randomBytes(32).toString("hex");
async function claim(db:PGlite,d:Due,t=token()){
 await as(db,"service_role");
 return (await db.query<{id:string;email:string}>("SELECT * FROM public.reactivation_email_claim($1,$2,$3,$4,$5)",[d.user_id,d.email,d.kind,d.episode,t])).rows[0];
}
async function record(db:PGlite,x:Fixture){
 await db.exec("RESET ROLE");return (await db.query<{enabled:boolean;digest:string|null;consented_at:string;last_seen_at:string|null;revoked_at:string|null}>("SELECT enabled,encode(email_sha256,'hex') AS digest,consented_at::text,last_seen_at::text,revoked_at::text FROM retention_private.reactivation_email_consent WHERE user_id=$1",[x.uid])).rows[0];
}

test("new RPC ACL and default-off gates, welcome preference is not reactivation consent",async()=>{
 const db=await setup();try{
  const x=await fixture(db);
  await as(db,"authenticated",x.uid);await db.query("SELECT public.retention_email_preference(true)");
  assert.deepEqual(await pref(db,x,null),{ok:true,enabled:false,valid:false,eligible:false});
  assert.equal((await pref(db,x,true)).ok,false);assert.equal(await record(db,x),undefined);
  await as(db,"anon");await assert.rejects(db.query("SELECT public.reactivation_email_preference(true,1)"),/permission denied/);
  await as(db,"authenticated",x.uid);
  await assert.rejects(db.query("SELECT * FROM public.reactivation_email_due()"),/permission denied/);
  await assert.rejects(db.query("SELECT * FROM retention_private.reactivation_email_consent"),/permission denied/);
  await as(db,"service_role");await assert.rejects(db.query("SELECT public.reactivation_email_preference(true,1)"),/permission denied/);
  await db.exec("RESET ROLE");
  const acl=(await db.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='retention_private' AND c.relname IN ('reactivation_email_consent','reactivation_consent_control') AND c.relrowsecurity")).rows[0];assert.deepEqual(acl,{n:2});
  const anon=(await db.query("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'reactivation_email_%' AND has_function_privilege('anon',p.oid,'EXECUTE')")).rows[0];assert.deepEqual(anon,{n:0});
  assert.deepEqual(await counts(db),[]);assert.deepEqual(await due(db),[]);
 }finally{await db.close()}
});
test("separate versioned opt-in permits only confirmed owner; hash and cancellation work after authority/email change",async()=>{
 const db=await setup();try{
  await gates(db,true,false);
  const x=await fixture(db),staff=await fixture(db,{staff:true}),unconfirmed=await fixture(db,{confirmed:false}),banned=await fixture(db,{banned:true});
  for(const f of [staff,unconfirmed,banned]){assert.equal((await pref(db,f,true)).ok,false);assert.equal(await record(db,f),undefined)}
  assert.equal((await pref(db,x,true,99)).ok,false);
  assert.deepEqual(await pref(db,x,true),{ok:true,enabled:true,valid:true,eligible:true});
  const saved=(await record(db,x))!;assert.match(saved.digest!,/^[a-f0-9]{64}$/);
  assert.equal((await pref(db,x,true)).ok,true);assert.equal((await record(db,x))!.consented_at,saved.consented_at);
  await db.exec("RESET ROLE");await db.query("UPDATE auth.users SET email='changed@merchant.invalid' WHERE id=$1",[x.uid]);
  assert.deepEqual(await pref(db,x,null),{ok:true,enabled:true,valid:false,eligible:true});
  assert.equal((await pref(db,x,true)).ok,true);assert.notEqual((await record(db,x))!.digest,saved.digest);
  await gates(db,false,false);await db.exec("RESET ROLE");await db.query("DELETE FROM public.business_users WHERE user_id=$1",[x.uid]);
  assert.deepEqual(await pref(db,x,null),{ok:true,enabled:true,valid:false,eligible:false});
  assert.equal((await pref(db,x,false,0)).ok,true);
  const revoked=(await record(db,x))!;assert.equal(revoked.enabled,false);assert.equal(revoked.digest,null);assert.equal(revoked.last_seen_at,null);assert.ok(revoked.revoked_at);
 }finally{await db.close()}
});
test("dry-run aggregate only and live due closed; excludes QA, platform admin, expired, ambiguous, no real operation, changed email, recent",async()=>{
 const db=await setup();try{
  await gates(db,true,false);
  const good=await fixture(db),recent=await fixture(db,{days:2}),qa=await fixture(db,{email:"owner+qa@merchant.invalid"}),named=await fixture(db,{name:"Demo Shop"}),admin=await fixture(db,{platform:true}),expired=await fixture(db,{valid:false}),ambiguous=await fixture(db,{duplicateSub:true}),multi=await fixture(db,{multipleBusiness:true}),noUsage=await fixture(db,{operated:false}),changed=await fixture(db);
  for(const x of [good,recent,qa,named,admin,expired,ambiguous,multi,noUsage,changed])assert.equal((await optIn(db,x)).ok,true);
  await db.exec("RESET ROLE");await db.query("UPDATE auth.users SET email='different@merchant.invalid' WHERE id=$1",[changed.uid]);
  assert.deepEqual(await counts(db),[{kind:"inactive_7",eligible:1}]);assert.deepEqual(await due(db),[]);
  await gates(db,true,true);const list=await due(db);assert.equal(list.length,1);assert.equal(list[0]!.user_id,good.uid);
  await gates(db,true,false);assert.equal(await claim(db,list[0]!),undefined);
 }finally{await db.close()}
});
test("heartbeat updates only consented account, throttle; visit or opt-out after listing cancels claim",async()=>{
 const db=await setup();try{
  await gates(db,true,true);
  const a=await fixture(db),b=await fixture(db),other=await fixture(db);await optIn(db,a);await optIn(db,b);
  const list=await due(db);assert.equal(list.length,2);
  await as(db,"authenticated",other.uid);await db.query("SELECT public.reactivation_email_touch()");assert.equal(await record(db,other),undefined);
  await as(db,"authenticated",a.uid);await db.query("SELECT public.reactivation_email_touch()");const time=(await record(db,a))!.last_seen_at;
  await as(db,"authenticated",a.uid);await db.query("SELECT public.reactivation_email_touch()");assert.equal((await record(db,a))!.last_seen_at,time);
  assert.equal(await claim(db,list.find(c=>c.user_id===a.uid)!),undefined);
  await pref(db,b,false);assert.equal(await claim(db,list.find(c=>c.user_id===b.uid)!),undefined);assert.deepEqual(await due(db),[]);
 }finally{await db.close()}
});
test("durable at-most-once; 21-day reminder requires same-episode accepted first; purpose-specific opt-out",async()=>{
 const db=await setup();try{
  await gates(db,true,true);
  const a=await fixture(db),b=await fixture(db,{days:22}),c=await fixture(db,{days:22});
  for(const x of [a,b,c])await optIn(db,x);
  await as(db,"authenticated",a.uid);await db.query("SELECT public.retention_email_preference(true)");
  const one=(await due(db))[0]!;assert.equal(one.user_id,a.uid);assert.equal(one.kind,"inactive_7");
  const h=token(),claimed=await claim(db,one,h);assert.ok(claimed);
  await db.query("SELECT public.retention_email_finish($1,'unknown',null)",[claimed!.id]);
  assert.equal(await claim(db,one),undefined);
  await db.query("SELECT public.retention_email_unsubscribe($1)",[h]); // wrong purpose must not touch welcome
  await db.exec("RESET ROLE");assert.equal((await db.query<{enabled:boolean}>("SELECT enabled FROM public.retention_email_preferences WHERE user_id=$1",[a.uid])).rows[0]!.enabled,true);
  await as(db,"service_role");await db.query("SELECT public.reactivation_email_unsubscribe($1)",[h]); assert.equal((await record(db,a))!.enabled,false);
  assert.deepEqual(await due(db),[]);
  // Synthetic historical first emails: accepted vs ambiguous. Exact last_activity episode from fixture fields.
  await db.exec("RESET ROLE");
  for(const [x,state] of [[b,"accepted"],[c,"unknown"]] as const){
   await db.query(`INSERT INTO public.retention_email_events(user_id,kind,episode,token_hash,claimed_at,status)
     SELECT $1,'inactive_7',greatest(c.consented_at,c.last_seen_at,u.last_sign_in_at,bb.created_at,(SELECT max(s.created_at) FROM public.sales s WHERE s.business_id=bb.id)),$2,now()-interval '15 days',$3
     FROM retention_private.reactivation_email_consent c JOIN auth.users u ON u.id=c.user_id JOIN public.businesses bb ON bb.owner_id=c.user_id WHERE c.user_id=$1`,[x.uid,token(),state]);
  }
  const second=await due(db);assert.equal(second.length,1);assert.equal(second[0]!.user_id,b.uid);assert.equal(second[0]!.kind,"inactive_21");
  const last=await claim(db,second[0]!);assert.ok(last);assert.equal(await claim(db,second[0]!),undefined);
  await db.exec("RESET ROLE");const welcomeHash=token();
  await db.query("INSERT INTO public.retention_email_events(user_id,kind,episode,token_hash,claimed_at,status) VALUES($1,'welcome',now()-interval '30 days',$2,now()-interval '30 days','accepted')",[b.uid,welcomeHash]);
  await as(db,"service_role");await db.query("SELECT public.reactivation_email_unsubscribe($1)",[welcomeHash]);assert.equal((await record(db,b))!.enabled,true);
 }finally{await db.close()}
});
test("global cap shared across welcome and reactivation",async()=>{
 const db=await setup();try{
  await gates(db,true,true);
  for(let i=0;i<4;i++){const x=await fixture(db);await db.exec("RESET ROLE");await db.query("INSERT INTO public.retention_email_events(user_id,kind,episode,token_hash,status) VALUES($1,'welcome',now(),$2,'accepted')",[x.uid,token()])}
  const a=await fixture(db),b=await fixture(db);await optIn(db,a);await optIn(db,b);
  const list=await due(db);assert.equal(list.length,2);assert.ok(await claim(db,list[0]!));assert.equal(await claim(db,list[1]!),undefined);
 }finally{await db.close()}
});
