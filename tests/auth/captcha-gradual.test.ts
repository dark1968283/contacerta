import { test } from "node:test";
import assert from "node:assert/strict";
import { captchaInput, captchaValue, parseCaptchaMode, isCaptchaError, CAPTCHA_ERROR, CAPTCHA_CONFIG_ERROR } from "../../src/lib/auth-security";
const key = "synthetic-sitekey-local-only";
const token = "synthetic-token";
function form(...tokens: Array<string | Blob>) {
  const f = new FormData();
  for (const t of tokens) f.append("captchaToken", t);
  return f;
}

test("Turnstile off is explicit default; unknown configured mode fails closed", () => {
  assert.equal(parseCaptchaMode(undefined), "off");
  assert.equal(parseCaptchaMode(""), "off");
  assert.equal(parseCaptchaMode("off"), "off");
  assert.equal(parseCaptchaMode("observe"), "observe");
  assert.equal(parseCaptchaMode("enforce"), "enforce");
  assert.equal(parseCaptchaMode("ON"), "enforce");
  assert.deepEqual(captchaInput(form(token), "off", key), {ok:true});
});

test("observe permits older no-token clients, forwards a valid token once and omits malformed inputs", () => {
  assert.deepEqual(captchaInput(form(), "observe", key), {ok:true});
  assert.deepEqual(captchaInput(form(token), "observe", key), {ok:true,token});
  assert.deepEqual(captchaInput(form(token,token), "observe", key), {ok:true});
  assert.deepEqual(captchaInput(form("x".repeat(2049)), "observe", key), {ok:true});
  assert.deepEqual(captchaValue(token,"observe",""), {ok:true});
});

test("enforce never accepts missing key, missing/expired/duplicate/malformed token or fallback override", () => {
  assert.deepEqual(captchaInput(form(token),"enforce",""), {ok:false,error:CAPTCHA_CONFIG_ERROR});
  for (const input of [form(),form(""),form(" "),form(token,token),form("x".repeat(2049)),form(new Blob([token]))]) {
    input.set("captchaMode","observe");
    assert.deepEqual(captchaInput(input,"enforce",key), {ok:false,error:CAPTCHA_ERROR});
  }
  assert.deepEqual(captchaValue(token,"enforce",key), {ok:true,token});
  assert.deepEqual(captchaValue("","enforce",key), {ok:false,error:CAPTCHA_ERROR});
});

test("backend CAPTCHA failure remains a user-visible rejection, never a fallback success", () => {
  assert.equal(isCaptchaError({code:"captcha_failed",message:"invalid"}),true);
  assert.equal(isCaptchaError({message:"Turnstile validation failed"}),true);
  assert.equal(isCaptchaError({message:"Invalid login credentials"}),false);
  assert.match(CAPTCHA_ERROR,/actualize a página/);
});
