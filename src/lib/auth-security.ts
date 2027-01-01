/** Browser site key is public. Supabase Auth is the verifier; no secret belongs here. */
export const CAPTCHA_SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
export const MIN_PASSWORD_LENGTH = 8;
export const CAPTCHA_ERROR = "Confirme que não é um robô e tente novamente.";
export const PASSWORD_ERROR = "A palavra-passe deve ter pelo menos 8 caracteres.";
export function captchaInput(formData: FormData, siteKey = CAPTCHA_SITE_KEY):
  { ok: true; token?: string } | { ok: false; error: string } {
  if (!siteKey) return { ok: true };
  const value = formData.get("captchaToken");
  if (typeof value !== "string" || !value.trim() || value.length > 2048) {
    return { ok: false, error: CAPTCHA_ERROR };
  }
  return { ok: true, token: value.trim() };
}
export function isCaptchaError(error: { code?: string; message: string }) {
  return error.code === "captcha_failed" || /captcha|turnstile/i.test(error.message);
}
