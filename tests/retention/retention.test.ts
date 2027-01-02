import test from "node:test";
import assert from "node:assert/strict";
import { newUnsubscribeToken,tokenHash,validToken,retentionMessage,retentionMode,oneClickRequested,quotaHasRoom,runRetention,resendRetentionProvider,type Candidate,type RetentionDb,type RetentionProvider } from "../../src/lib/retention-email";
const candidate:Candidate={user_id:"11111111-1111-4111-8111-111111111111",kind:"inactive_7",episode:"2026-12-01T00:00:00Z",email:"owner@merchant.invalid"};
const claimId="22222222-2222-4222-8222-222222222222";
test("feature off by default; live requires explicit gate; dry-run never claims or sends",async()=>{
 assert.equal(retentionMode({}),"off");assert.equal(retentionMode({RETENTION_EMAIL_MODE:"live"}),"off");
 assert.equal(retentionMode({RETENTION_EMAIL_MODE:"dry-run"}),"dry-run");
 assert.equal(retentionMode({RETENTION_EMAIL_MODE:"live",RETENTION_EMAIL_APPROVED:"true",VERCEL_ENV:"preview"}),"off");
 assert.equal(retentionMode({RETENTION_EMAIL_MODE:"live",RETENTION_EMAIL_APPROVED:"true",VERCEL_ENV:"production"}),"live");
 let calls=0;
 const db:RetentionDb={due:async()=>{calls++;return [candidate]},claim:async()=>{throw Error("claim")},finish:async()=>{throw Error("finish")}};
 await runRetention("off",db);assert.equal(calls,0);
 const r=await runRetention("dry-run",db);assert.equal(calls,1);assert.equal(r.eligible.inactive_7,1);assert.equal(r.accepted,0);assert.ok(!JSON.stringify(r).includes(candidate.email));
});
test("all templates include real brand, safe link, visible and one-click app-level opt-out, no merchant data",()=>{
 const token=newUnsubscribeToken();assert.ok(validToken(token));assert.notEqual(tokenHash(token),token);assert.equal(validToken("x"),false);
 for(const kind of ["welcome","inactive_7","inactive_21"] as const){const m=retentionMessage(kind,token);assert.match(m.html,/https:\/\/contacertamz\.site\/icons\/icon-192\.png/);assert.match(m.html,/https:\/\/contacertamz\.site\/dashboard/);assert.ok(m.html.includes("Deixar de receber"));assert.ok(m.text.includes(token));assert.equal(m.headers["List-Unsubscribe-Post"],"List-Unsubscribe=One-Click");assert.ok(m.headers["List-Unsubscribe"].includes(token));}
 const form=new FormData();assert.equal(oneClickRequested(form),false);form.set("List-Unsubscribe","One-Click");assert.equal(oneClickRequested(form),true);
 assert.throws(()=>retentionMessage("welcome","invalid"));
});
test("quota reserve fails closed unknown/paid/busy",()=>{
 const q=(d:number,m:number)=>({emails:{daily:{used:d,limit:100},monthly:{used:m,limit:3000}}});
 assert.ok(quotaHasRoom(q(74,2699)));assert.equal(quotaHasRoom(q(75,0)),false);assert.equal(quotaHasRoom(q(0,2700)),false);assert.equal(quotaHasRoom({}),false);assert.equal(quotaHasRoom({emails:{daily:{used:1,limit:null},monthly:{used:1,limit:100000}}}),false);
});
test("suppressed or quota uncertain prevent claim; rechecked stale candidate never sends; unknown attempt is not retried",async()=>{
 let claims=0,sends=0,finishes=0;let alreadyClaimed=false;
 const db:RetentionDb={due:async()=>[candidate],claim:async()=>{claims++;if(alreadyClaimed)return null;alreadyClaimed=true;return {id:claimId,email:candidate.email}},finish:async(_,res)=>{assert.equal(res.status,"unknown");finishes++}};
 const provider:RetentionProvider={hasVerifiedSendingDomain:async()=>true,hasQuota:async()=>true,isSuppressed:async()=>true,send:async()=>{sends++;throw Error("timeout")}};
 const s=await runRetention("live",db,provider);assert.equal(s.skipped,1);assert.equal(claims,0);
 provider.isSuppressed=async()=>null;assert.ok((await runRetention("live",db,provider)).blocked);assert.equal(claims,0);
 provider.isSuppressed=async()=>false;const r=await runRetention("live",db,provider);assert.equal(r.unresolved,1);assert.equal(sends,1);assert.equal(finishes,1);
 await runRetention("live",db,provider);assert.equal(sends,1);assert.equal(claims,2);
});
test("mock Resend usage, suppression lookup and send with idempotency/one-click; unknown API response never authorizes",async()=>{
 let calls:string[]=[]; const mock:typeof fetch=async(url,init)=>{calls.push(String(url));
 if(String(url).endsWith("/usage"))return Response.json({emails:{daily:{used:3,limit:100},monthly:{used:30,limit:3000}}});
 if(String(url).includes("/suppressions/"))return Response.json({name:"not_found"},{status:404});
 assert.equal((init?.headers as Record<string,string>)["Idempotency-Key"],"contacerta-retention/"+claimId);
 const body=JSON.parse(String(init?.body));assert.equal(body.to[0],candidate.email);assert.ok(body.headers["List-Unsubscribe"].includes("token="));return Response.json({id:claimId});};
 const provider=resendRetentionProvider("fake-key","ContaCerta <equipa@auth.contacertamz.site>",mock);
 assert.ok(await provider.hasQuota());assert.equal(await provider.isSuppressed(candidate.email),false);
 assert.equal((await provider.send({id:claimId,email:candidate.email},candidate.kind,newUnsubscribeToken())).status,"accepted");
 assert.equal(calls.length,3);
 const bad=resendRetentionProvider("fake-key","ContaCerta <equipa@auth.contacertamz.site>",async()=>new Response("network",{status:500}));
 assert.equal(await bad.hasQuota(),false);assert.equal(await bad.isSuppressed(candidate.email),null);
});

test("welcome-only production runner excludes reactivation even if DB returns it",async()=>{
 let claims=0,sends=0;
 const db:RetentionDb={due:async()=>[candidate,{...candidate,kind:"inactive_21"},{...candidate,kind:"welcome"}],claim:async c=>{assert.equal(c.kind,"welcome");claims++;return {id:claimId,email:c.email}},finish:async()=>{}};
 const provider:RetentionProvider={hasQuota:async()=>true,isSuppressed:async()=>false,send:async(_,kind)=>{assert.equal(kind,"welcome");sends++;return {status:"accepted"}}};
 const r=await runRetention("live",db,provider,["welcome"]);assert.equal(r.eligible.inactive_7,0);assert.equal(r.eligible.inactive_21,0);assert.equal(claims,1);assert.equal(sends,1);
});
