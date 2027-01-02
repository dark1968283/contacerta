import test from "node:test";
import assert from "node:assert/strict";
import { reactivationMode,reactivationConsentEnabled,maySaveReactivationConsent,REACTIVATION_KINDS } from "../../src/lib/reactivation-consent";
import { retentionMessage,runRetention,tokenHash,validToken,type Candidate,type RetentionDb,type RetentionProvider } from "../../src/lib/retention-email";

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
 const provider:RetentionProvider={hasQuota:async()=>true,isSuppressed:async()=>false,send:async(_,kind,t)=>{assert.equal(kind,"inactive_7");assert.ok(validToken(t));sends++;return {status:"accepted"}}};
 const dry=await runRetention("dry-run",db,provider,REACTIVATION_KINDS);assert.equal(dry.eligible.inactive_7,1);assert.equal(dry.eligible.welcome,0);assert.equal(claims,0);assert.equal(sends,0);
 const blocked=await runRetention("live",db,provider,REACTIVATION_KINDS,Date.now()-1);assert.ok(blocked.blocked);assert.equal(claims,0);
 const r=await runRetention("live",db,provider,REACTIVATION_KINDS);assert.equal(r.accepted,1);assert.equal(claims,1);assert.equal(sends,1);assert.equal(finished,1);
});
