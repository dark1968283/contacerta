import test from "node:test";
import assert from "node:assert/strict";
import { reactivationMode,reactivationConsentEnabled,maySaveReactivationConsent,REACTIVATION_KINDS } from "../../src/lib/reactivation-consent";
import { retentionMessage,runRetention,resendRetentionProvider,tokenHash,validToken,type Candidate,type RetentionDb,type RetentionProvider } from "../../src/lib/retention-email";

test("reactivation activation is independent and fail-closed in preview, consent-only, dry-run",()=>{
 assert.equal(reactivationMode({RETENTION_EMAIL_MODE:"live",RETENTION_EMAIL_APPROVED:"true",VERCEL_ENV:"production"}),"off");
 assert.equal(reactivationMode({RETENTION_REACTIVATION_MODE:"live",RETENTION_REACTIVATION_APPROVED:"true",VERCEL_ENV:"preview"}),"off");
 assert.equal(reactivationMode({RETENTION_REACTIVATION_MODE:"live",VERCEL_ENV:"production"}),"off");
 assert.equal(reactivationMode({RETENTION_REACTIVATION_MODE:"live",RETENTION_REACTIVATION_APPROVED:"true",VERCEL_ENV:"production"}),"live");
 assert.equal(reactivationMode({RETENTION_REACTIVATION_MODE:"dry-run"}),"dry-run");
 assert.ok(reactivationConsentEnabled({RETENTION_REACTIVATION_MODE:"consent-only"}));
 assert.equal(maySaveReactivationConsent(true,{}),false);assert.ok(maySaveReactivationConsent(false,{}));assert.equal(maySaveReactivationConsent("true",{}),false);
});
test("messages include separate one-click endpoint; welcome URL stays same",()=>{
 const token="aa".repeat(32);
 const a=retentionMessage("welcome",token),b=retentionMessage("inactive_7",token),c=retentionMessage("inactive_21",token);
 assert.match(a.headers["List-Unsubscribe"],/email-preferencias\?token=/);
 for(const m of [b,c]){assert.match(m.headers["List-Unsubscribe"],/email-preferencias-reactivacao\?token=/);assert.equal(m.headers["List-Unsubscribe-Post"],"List-Unsubscribe=One-Click");assert.match(m.text,/deixar de receber/i)}
});
test("reactivation dry-run no claim/provider; live uses only two opted-in kinds and deadline fails closed",async()=>{
 const c:Candidate={user_id:"11111111-1111-4111-8111-111111111111",email:"test@merchant.invalid",episode:"2026-12-01T00:00:00Z",kind:"inactive_7"};
 const claimId="22222222-2222-4222-8222-222222222222";let sends=0,claims=0,finished=0;
 const db:RetentionDb={due:async()=>[c,{...c,kind:"welcome"}],claim:async x=>{claims++;assert.equal(x.kind,"inactive_7");return {id:claimId,email:c.email}},finish:async()=>{finished++}};
 const provider:RetentionProvider={hasVerifiedSendingDomain:async()=>true,hasQuota:async()=>true,isSuppressed:async()=>false,send:async(_,kind,t)=>{assert.equal(kind,"inactive_7");assert.ok(validToken(t));sends++;return {status:"accepted"}}};
 const dry=await runRetention("dry-run",db,provider,REACTIVATION_KINDS);assert.equal(dry.eligible.inactive_7,1);assert.equal(dry.eligible.welcome,0);assert.equal(claims,0);assert.equal(sends,0);
 const blocked=await runRetention("live",db,provider,REACTIVATION_KINDS,Date.now()-1);assert.ok(blocked.blocked);assert.equal(claims,0);
 const r=await runRetention("live",db,provider,REACTIVATION_KINDS);assert.equal(r.accepted,1);assert.equal(claims,1);assert.equal(sends,1);assert.equal(finished,1);
});

test("inactive claims require domain verification and cannot consume claims on missing, rejected, or uncertain verification",async()=>{
 const c:Candidate={user_id:"11111111-1111-4111-8111-111111111111",email:"owner@merchant.invalid",episode:"2026-12-01T00:00:00Z",kind:"inactive_7"};
 const id="22222222-2222-4222-8222-222222222222";
 let events:string[]=[];
 let candidates=[c,{...c,kind:"inactive_21" as const}];
 const db:RetentionDb={
   due:async()=>candidates,
   claim:async x=>{events.push("claim");return {id,email:x.email}},
   finish:async()=>{events.push("finish")},
 };
 const provider:RetentionProvider={
   hasQuota:async()=>{events.push("quota");return true},
   isSuppressed:async()=>{events.push("suppression");return false},
   send:async()=>{events.push("send");return {status:"accepted"}},
 };
 assert.ok((await runRetention("live",db,provider,REACTIVATION_KINDS)).blocked);
 assert.equal(events.length,0);
 provider.hasVerifiedSendingDomain=async()=>{events.push("domain");return false};
 let response=await runRetention("live",db,provider,REACTIVATION_KINDS);
 assert.ok(response.blocked);assert.equal(response.eligible.inactive_7,1);assert.equal(response.eligible.inactive_21,1);assert.deepEqual(events,["domain"]);
 events=[];provider.hasVerifiedSendingDomain=async()=>{events.push("domain");throw Error("unavailable")};
 assert.ok((await runRetention("live",db,provider,REACTIVATION_KINDS)).blocked);assert.deepEqual(events,["domain"]);
 events=[];provider.hasVerifiedSendingDomain=async()=>{events.push("domain");return true};
 response=await runRetention("live",db,provider,REACTIVATION_KINDS);
 assert.equal(response.accepted,2);
 assert.deepEqual(events,["domain","quota","suppression","claim","send","finish","quota","suppression","claim","send","finish"]);
 // No domain request for dry-run, off, no eligible candidate, or exhausted deadline.
 events=[];await runRetention("dry-run",db,provider,REACTIVATION_KINDS);await runRetention("off",db,provider,REACTIVATION_KINDS);
 await runRetention("live",db,provider,REACTIVATION_KINDS,Date.now()-1);
 candidates=[];await runRetention("live",db,provider,REACTIVATION_KINDS);
 assert.equal(events.length,0);
 // Existing welcome behaviour is unchanged, even if the domain guard denies.
 candidates=[{...c,kind:"welcome"}];provider.hasVerifiedSendingDomain=async()=>{events.push("domain");return false};
 response=await runRetention("live",db,provider,["welcome"]);
 assert.equal(response.accepted,1);assert.deepEqual(events,["quota","suppression","claim","send","finish"]);
});

test("Resend domain preflight accepts only exact verified sending-enabled auth subdomain and fails closed by default",async()=>{
 const domain="auth.contacertamz.site", valid={name:domain,status:"verified",capabilities:{sending:"enabled"}};
 const from="ContaCerta <convites@auth.contacertamz.site>";
 let calls=0,response:unknown={data:[valid]},status=200;
 const provider=resendRetentionProvider("synthetic-key",from,async (url,init)=>{
   calls++;
   assert.equal(String(url),"https://api.resend.com/domains");
   assert.equal(init?.method,"GET");assert.equal(init?.body,undefined);
   assert.equal(init?.cache,"no-store");assert.equal(init?.redirect,"error");assert.ok(init?.signal);
   assert.equal((init?.headers as Record<string,string>).Authorization,"Bearer synthetic-key");
   return Response.json(response,{status});
 });
 const verify=()=>provider.hasVerifiedSendingDomain!(Date.now()+1000);
 assert.equal(await verify(),true);
 for (const bad of [{},null,{data:[]},{data:[{...valid,name:"contacertamz.site"}]},{data:[{...valid,status:"pending"}]},{data:[{...valid,capabilities:{sending:"disabled"}}]},{data:[{name:domain,status:"verified"}]},{data:[valid,valid]},{data:[null]}]) {
   response=bad;assert.equal(await verify(),false);
 }
 response={data:[valid]};
 for (const badStatus of [401,403,429,500]){status=badStatus;assert.equal(await verify(),false);}
 status=200;
 const count=calls;assert.equal(await provider.hasVerifiedSendingDomain!(Date.now()-10),false);assert.equal(calls,count);
 const apex=resendRetentionProvider("synthetic-key","ContaCerta <convites@contacertamz.site>",async()=>{throw Error("mustn't query")});
 assert.equal(await apex.hasVerifiedSendingDomain!(Date.now()+1000),false);
 const corrupt=resendRetentionProvider("synthetic-key",from,async()=>new Response("not JSON"));
 assert.equal(await corrupt.hasVerifiedSendingDomain!(Date.now()+1000),false);
 const unavailable=resendRetentionProvider("synthetic-key",from,async()=>{throw Error("timeout")});
 assert.equal(await unavailable.hasVerifiedSendingDomain!(Date.now()+1000),false);
});

test("domain check passes only then quota, suppression and final atomic claim can authorize a reactivation",async()=>{
 const c:Candidate={user_id:"11111111-1111-4111-8111-111111111111",email:"owner@merchant.invalid",episode:"2026-12-01T00:00:00Z",kind:"inactive_21"};
 const id="22222222-2222-4222-8222-222222222222";
 let actions:string[]=[];let consentStillValid=true,quota=true,suppression:boolean|null=false;
 const db:RetentionDb={due:async()=>[c],claim:async()=>{actions.push("claim");return consentStillValid?{id,email:c.email}:null},finish:async()=>{actions.push("finish")}};
 const provider:RetentionProvider={hasVerifiedSendingDomain:async()=>{actions.push("domain");return true},hasQuota:async()=>{actions.push("quota");return quota},isSuppressed:async()=>{actions.push("suppression");return suppression},send:async()=>{actions.push("send");return {status:"accepted"}}};
 quota=false;assert.ok((await runRetention("live",db,provider,REACTIVATION_KINDS)).blocked);assert.deepEqual(actions,["domain","quota"]);
 actions=[];quota=true;suppression=null;assert.ok((await runRetention("live",db,provider,REACTIVATION_KINDS)).blocked);assert.deepEqual(actions,["domain","quota","suppression"]);
 actions=[];suppression=true;assert.equal((await runRetention("live",db,provider,REACTIVATION_KINDS)).skipped,1);assert.deepEqual(actions,["domain","quota","suppression"]);
 actions=[];suppression=false;consentStillValid=false;assert.equal((await runRetention("live",db,provider,REACTIVATION_KINDS)).skipped,1);assert.deepEqual(actions,["domain","quota","suppression","claim"]);
 actions=[];consentStillValid=true;assert.equal((await runRetention("live",db,provider,REACTIVATION_KINDS)).accepted,1);assert.deepEqual(actions,["domain","quota","suppression","claim","send","finish"]);
 const seven=retentionMessage("inactive_7","ab".repeat(32)),twentyone=retentionMessage("inactive_21","ab".repeat(32));
 assert.equal(seven.subject,"Sentimos a tua falta no ContaCerta");assert.match(seven.text,/Como está o teu negócio\?/);
 assert.equal(twentyone.subject,"Vamos organizar o teu negócio?");assert.match(twentyone.text,/Um passo de cada vez\./);
 for(const m of [seven,twentyone])assert.match(m.headers["List-Unsubscribe"],/email-preferencias-reactivacao\?token=/);
});
