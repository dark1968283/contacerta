/** Public browser configuration only. Supabase Auth remains the actual CAPTCHA verifier. */
export type CaptchaMode = "off" | "observe" | "enforce";
export function parseCaptchaMode(value: string | undefined): CaptchaMode {
  if (value === undefined || value === "" || value === "off") return "off";
  if (value === "observe") return "observe";
  // Explicit enforce, or any invalid nonempty mode: fail closed, never silently disable.
  return "enforce";
}
export const CAPTCHA_MODE = parseCaptchaMode(process.env.NEXT_PUBLIC_TURNSTILE_MODE);
export const CAPTCHA_SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
export const CAPTCHA_REQUIRED = CAPTCHA_MODE === "enforce";
export const CAPTCHA_WIDGET_ENABLED = CAPTCHA_MODE !== "off" && !!CAPTCHA_SITE_KEY;
export const MIN_PASSWORD_LENGTH = 8;
export const CAPTCHA_ERROR = "Confirme que não é um robô e tente novamente. Se não aparecer a verificação, actualize a página.";
export const CAPTCHA_CONFIG_ERROR = "A verificação de segurança está temporariamente indisponível. Actualize a página ou tente novamente mais tarde.";
export const PASSWORD_ERROR = "A palavra-passe deve ter pelo menos 8 caracteres.";
export type CaptchaInputResult = { ok: true; token?: string } | { ok: false; error: string };

export function captchaValue(value: unknown, mode = CAPTCHA_MODE, siteKey = CAPTCHA_SITE_KEY): CaptchaInputResult {
  if (mode === "off") return { ok: true };
  if (!siteKey) return mode === "enforce" ? { ok: false, error: CAPTCHA_CONFIG_ERROR } : { ok: true };
  const token = typeof value === "string" && value.length <= 2048 ? value.trim() : "";
  if (token) return { ok: true, token };
  // Observe is explicitly non-enforcing; only use while backend CAPTCHA is OFF.
  // If the backend demands a token, Supabase rejects this request; never retry without it.
  return mode === "observe" ? { ok: true } : { ok: false, error: CAPTCHA_ERROR };
}

export function captchaInput(formData: FormData, mode = CAPTCHA_MODE, siteKey = CAPTCHA_SITE_KEY): CaptchaInputResult {
  const entries = formData.getAll("captchaToken");
  return captchaValue(entries.length === 1 ? entries[0] : undefined, mode, siteKey);
}

export function isCaptchaError(error: { code?: string; message: string }) {
  return error.code === "captcha_failed" || /captcha|turnstile/i.test(error.message);
}
