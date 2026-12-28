import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveGlassMode } from "../../src/components/ui/liquid-glass";

test("mobile/touch uses frost and wide Chromium desktop keeps refraction", () => {
  assert.equal(resolveGlassMode("chromium", true), "frost");
  assert.equal(resolveGlassMode("chromium", false), "refract");
  // A resize back to mobile cannot retain a cached previous mode.
  assert.equal(resolveGlassMode("chromium", true), "frost");
  for (const engine of ["webkit", "gecko"] as const) {
    assert.equal(resolveGlassMode(engine, false), "frost");
    assert.equal(resolveGlassMode(engine, true), "frost");
  }
});
