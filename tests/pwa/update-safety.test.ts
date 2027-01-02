import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { offlineQueueUpdateState } from "../../src/lib/offline-sales";
import { updateSafety, waitingUpdate } from "../../src/lib/pwa-update";

test("only a real waiting installed worker and existing controller show an update", () => {
  const pending = { state: "installed" };
  assert.equal(waitingUpdate(null, { waiting: pending }), null);
  assert.equal(waitingUpdate({}, undefined), null);
  assert.equal(waitingUpdate({}, { waiting: null }), null);
  assert.equal(waitingUpdate({}, { waiting: { state: "installing" } }), null);
  assert.equal(waitingUpdate({}, { waiting: { state: "activated" } }), null);
  assert.equal(waitingUpdate({}, { waiting: pending }), pending);
});

test("strict queue check is read-only; missing / empty vs pending, errors or corrupt storage", () => {
  const storage = (value: string | null) => ({ getItem(key: string) { assert.equal(key, "contacerta-offline-sales-v1"); return value; } });
  assert.equal(offlineQueueUpdateState(storage(null)), "empty");
  assert.equal(offlineQueueUpdateState(storage("[]")), "empty");
  for (const data of ["[{}]", '[{"status":"pending"}]', '[{"status":"error"}]', '[{"businessId":"other"}]'])
    assert.equal(offlineQueueUpdateState(storage(data)), "pending");
  for (const data of ["", "null", "{", "{}", '"[]"' ]) assert.equal(offlineQueueUpdateState(storage(data)), "unknown");
  assert.equal(offlineQueueUpdateState({ getItem() { throw Error("storage denied"); } }), "unknown");
});

test("no go-ahead on pending/unknown/offline/active edit or any non-root route", () => {
  const clean = { online: true, queue: "empty" as const, pathname: "/dashboard", editing: false };
  assert.equal(updateSafety(clean), "ready");
  assert.equal(updateSafety({ ...clean, queue: "unknown" }), "unknown");
  assert.equal(updateSafety({ ...clean, queue: "pending" }), "pending");
  assert.equal(updateSafety({ ...clean, online: false }), "offline");
  assert.equal(updateSafety({ ...clean, editing: true }), "editing");
  for (const pathname of ["/dashboard/vendas/nova", "/dashboard/produtos/new", "/dashboard/configuracoes", "/dashboard/dividas/1", "/dashboard/planos", "/other"])
    assert.equal(updateSafety({ ...clean, pathname }), "editing");
});

test("worker preserves caches across updates, never skips waiting, and keeps logout clearing", async () => {
  const listeners: Record<string, (event: any) => void> = {};
  const deletions: string[] = [];
  const opened: string[] = [];
  let skips = 0, claims = 0;
  const cache = { addAll: async () => {}, keys: async () => [] };
  const context = {
    self: {
      addEventListener(type: string, callback: (event: any) => void) { listeners[type] = callback; },
      skipWaiting: () => { skips++; },
      clients: { claim: async () => { claims++; } },
      location: { origin: "http://localhost" },
    },
    caches: {
      open: async (name: string) => { opened.push(name); return cache; },
      keys: async () => ["legacy-app", "contacerta-pages-v3", "unrelated-site-cache"],
      delete: async (name: string) => { deletions.push(name); return true; },
    },
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), context);
  const invoke = async (eventType: string, extra = {}) => {
    const promises: Promise<unknown>[] = [];
    assert.ok(listeners[eventType]); listeners[eventType]!({ ...extra, waitUntil(p: Promise<unknown>) { promises.push(p); } });
    await Promise.all(promises);
  };
  await invoke("install");
  assert.equal(skips, 0);
  assert.deepEqual(opened, ["contacerta-static-v3"]);
  await invoke("activate");
  assert.equal(claims, 1);
  assert.deepEqual(deletions, []);
  await invoke("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(skips, 0, "Even stale tabs cannot force activation");
  await invoke("message", { data: { type: "CLEAR_OFFLINE" } });
  assert.deepEqual(deletions, ["contacerta-pages-v3"], "Existing explicit logout behaviour preserved");
});

test("notice is passive, not a global maintenance redirect/reload or skipWaiting command", () => {
  const component = readFileSync("src/components/pwa/PwaUpdateNotice.tsx", "utf8");
  assert.match(component, /if \(!worker\) return null/);
  assert.match(component, /disabled=\{safety !== "ready"\}/);
  assert.match(component, /Não é possível confirmar o estado das outras abas/);
  assert.doesNotMatch(component, /\b(?:location\.reload|router\.refresh|client\.navigate|window\.close|\.postMessage|\.skipWaiting)\s*\(/);
});
