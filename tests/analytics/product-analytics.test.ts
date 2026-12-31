import { test } from "node:test";
import assert from "node:assert/strict";
import { captureProductEvent, captureMarketingPage } from "../../src/lib/product-analytics";
import { accountCookie, accountChoice, marketingSession, isPublicPage, validVisitId } from "../../src/lib/analytics-preferences";

test("disabled by default, reject other hosts, pseudonymous allow-listed payload and fail-open", async () => {
  const names = ["POSTHOG_ENABLED","POSTHOG_HASH_SECRET","POSTHOG_PROJECT_TOKEN","POSTHOG_HOST"] as const;
  const saved = names.map(n => process.env[n]);
  const oldFetch = globalThis.fetch;
  const requests: {url:string;body:Record<string,unknown>}[] = [];
  const args = {event:"sale_completed" as const,userId:"raw-user-id",businessId:"raw-business-id",entityId:"raw-sale-id",occurredAt:"2026-12-28T08:00:00.000Z",source:"online" as const};
  try {
    globalThis.fetch = async (url, init) => {
      requests.push({url:String(url),body:JSON.parse(String(init?.body))});
      return new Response("{}",{status:200});
    };
    delete process.env.POSTHOG_ENABLED;
    process.env.POSTHOG_HASH_SECRET = "test-only-synthetic-long-secret-0123456789";
    process.env.POSTHOG_PROJECT_TOKEN = "phc_test_only";
    process.env.POSTHOG_HOST = "https://eu.i.posthog.com";
    await captureProductEvent(args);
    assert.equal(requests.length,0);
    process.env.POSTHOG_ENABLED = "true";
    process.env.POSTHOG_HOST = "https://not-posthog.example";
    await captureProductEvent(args);
    assert.equal(requests.length,0);
    process.env.POSTHOG_HOST = "https://us.i.posthog.com";
    await captureProductEvent(args);
    assert.equal(requests.length,0);
    process.env.POSTHOG_HOST = "https://eu.i.posthog.com";
    await captureProductEvent(args);
    await captureProductEvent({...args,source:"offline_sync"});
    assert.equal(requests.length,2);
    const first=requests[0]!, second=requests[1]!;
    assert.equal(first.url,"https://eu.i.posthog.com/i/v0/e/");
    assert.equal(first.body.event,"sale_completed");
    assert.equal(first.body.uuid,second.body.uuid);
    assert.equal(first.body.distinct_id,second.body.distinct_id);
    assert.equal(first.body.timestamp,args.occurredAt);
    assert.doesNotMatch(JSON.stringify(first.body),/raw-user-id|raw-business-id|raw-sale-id/);
    assert.deepEqual(Object.keys(first.body.properties as object).sort(),["$geoip_disable","$process_person_profile","business_key","source"]);
    assert.equal((first.body.properties as Record<string,unknown>).$process_person_profile,false);
    assert.equal((first.body.properties as Record<string,unknown>).$geoip_disable,true);
    globalThis.fetch=async()=>{throw new Error("offline")};
    await assert.doesNotReject(captureProductEvent(args));
  } finally {
    globalThis.fetch=oldFetch;
    names.forEach((n,i)=>{const old=saved[i]; if(old===undefined) delete process.env[n]; else process.env[n]=old});
  }
});

test("account consent is bound to the exact account and declines are honoured", () => {
  const secret = "test-secret-for-analytics-000000000";
  const yes = accountCookie("owner-a","yes",secret);
  assert.equal(accountChoice(undefined,"owner-a",secret),null);
  assert.equal(accountChoice(yes,"owner-a",secret),"yes");
  assert.equal(accountChoice(yes,"owner-b",secret),null);
  assert.equal(accountChoice(accountCookie("owner-a","no",secret),"owner-a",secret),"no");
  assert.equal(accountChoice("yes","owner-a",secret),null);
  assert.equal(accountChoice(yes,"owner-a","changed-secret"),null);
});
test("public page allowlist excludes dynamic URLs, email hints, and financial paths", () => {
  assert.equal(isPublicPage("/signup"),true);
  assert.equal(isPublicPage("/verificar-email?email=private@example.com"),false);
  assert.equal(isPublicPage("/dashboard/vendas"),false);
  assert.equal(validVisitId("wrong"),false);
});
test("marketing session is UUIDv7 and rotates after inactivity or maximum age", () => {
  const start = Date.parse("2026-12-31T11:00:00Z");
  const created = marketingSession(undefined,start);
  const id = created.split(".")[0]!;
  assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const updated = marketingSession(created,start+10*60*1000);
  assert.equal(updated.split(".")[0],id);
  assert.notEqual(marketingSession(updated,start+40*60*1000).split(".")[0],id);
  assert.notEqual(marketingSession(id+"."+(start+24*60*60*1000-1000),start+24*60*60*1000).split(".")[0],id);
});
test("public page payload is canonical and no financial or auth information escapes", async () => {
  const names = ["POSTHOG_ENABLED","POSTHOG_HASH_SECRET","POSTHOG_PROJECT_TOKEN","POSTHOG_HOST"] as const;
  const saved = names.map(n=>process.env[n]); const oldFetch=globalThis.fetch;
  const bodies: any[]=[];
  try {
    globalThis.fetch=async (_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response("{}");};
    process.env.POSTHOG_ENABLED="true";process.env.POSTHOG_HOST="https://eu.i.posthog.com";
    process.env.POSTHOG_PROJECT_TOKEN="phc_test";process.env.POSTHOG_HASH_SECRET="test-only-synthetic-long-secret-1122334455";
    await captureMarketingPage("/signup","synthetic-visitor","session-id","visit-id");
    assert.equal(bodies.length,1);
    assert.equal(bodies[0].event,"$pageview");
    assert.equal(bodies[0].properties.$current_url,"https://contacertamz.site/signup");
    assert.equal(bodies[0].properties.$geoip_disable,true);
    assert.equal(bodies[0].properties.$process_person_profile,false);
    assert.doesNotMatch(JSON.stringify(bodies[0]),/synthetic-visitor|email|password|customer|amount/);
    await captureMarketingPage("/verificar-email?email=private@example.com" as any,"synthetic-visitor","session-id","visit-id");
    assert.equal(bodies.length,1);
    process.env.POSTHOG_ENABLED="false";
    await captureMarketingPage("/signup","synthetic-visitor","session-id","visit-id");
    assert.equal(bodies.length,1);
  } finally {globalThis.fetch=oldFetch;names.forEach((n,i)=>{const val=saved[i];if(val===undefined)delete process.env[n];else process.env[n]=val;});}
});