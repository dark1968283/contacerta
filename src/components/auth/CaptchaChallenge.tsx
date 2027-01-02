"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { CAPTCHA_MODE, CAPTCHA_SITE_KEY, CAPTCHA_WIDGET_ENABLED, CAPTCHA_REQUIRED, CAPTCHA_CONFIG_ERROR } from "@/lib/auth-security";

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
const LOAD_TIMEOUT_MS = 12_000;
// Turnstile tokens are single-use and valid for at most five minutes.
const TOKEN_LIFETIME_MS = 290_000;
function provider() {
  return (window as Window & { turnstile?: Turnstile }).turnstile;
}

export function CaptchaChallenge({ resetSignal, onToken }: { resetSignal: unknown; onToken?: (token: string) => void; }) {
  const root = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const lastReset = useRef(resetSignal);
  const callback = useRef(onToken);
  const expiration = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [ready, setReady] = useState(false);
  const [retry, setRetry] = useState(0);
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => { callback.current = onToken; }, [onToken]);

  const clearToken = useCallback(() => {
    if (expiration.current) clearTimeout(expiration.current);
    expiration.current = null;
    setToken("");
    callback.current?.("");
  }, []);
  const fail = useCallback(() => {
    clearToken();
    setFailed(true);
  }, [clearToken]);

  useEffect(() => {
    if (!CAPTCHA_WIDGET_ENABLED || ready || failed) return;
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ready, failed, fail]);

  useEffect(() => {
    if (!CAPTCHA_WIDGET_ENABLED || !ready || !root.current) return;
    const api = provider();
    if (!api) { fail(); return; }
    let alive = true;
    let id: string;
    const invalidate = () => { if (alive) fail(); };
    try {
      id = api.render(root.current, {
        sitekey: CAPTCHA_SITE_KEY,
        theme: "dark",
        size: "flexible",
        language: "pt",
        "response-field": false,
        callback: (value: string) => {
          if (!alive) return;
          clearToken();
          if (typeof value !== "string" || !value.trim() || value.length > 2048) { fail(); return; }
          setFailed(false);
          setToken(value);
          callback.current?.(value);
          expiration.current = setTimeout(invalidate, TOKEN_LIFETIME_MS);
        },
        "expired-callback": invalidate,
        "error-callback": invalidate,
        "timeout-callback": invalidate,
        "unsupported-callback": invalidate,
      });
    } catch { fail(); return; }
    widget.current = id;
    window.addEventListener("offline", invalidate);
    return () => {
      alive = false;
      if (expiration.current) clearTimeout(expiration.current);
      expiration.current = null;
      widget.current = null;
      window.removeEventListener("offline", invalidate);
      callback.current?.("");
      try { api.remove(id); } catch { /* Widget failure must not crash the form. */ }
    };
  }, [ready, retry, clearToken, fail]);

  const reset = useCallback(() => {
    clearToken();
    if (widget.current !== null) {
      try {
        const api = provider();
        if (!api) { fail(); return; }
        setFailed(false);
        api.reset(widget.current);
      } catch { fail(); }
    } else if (provider()) {
      setFailed(false);
      setReady(true);
      setRetry(n => n + 1);
    } else {
      fail();
    }
  }, [clearToken, fail]);

  useEffect(() => {
    if (lastReset.current === resetSignal) return;
    lastReset.current = resetSignal;
    if (CAPTCHA_WIDGET_ENABLED) reset();
  }, [resetSignal, reset]);

  if (!CAPTCHA_WIDGET_ENABLED) {
    return CAPTCHA_REQUIRED ? <p role="alert" className="error-text">{CAPTCHA_CONFIG_ERROR}</p> : null;
  }
  return (
    <div className="space-y-2" data-captcha-mode={CAPTCHA_MODE}>
      <Script id="contacerta-turnstile" src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive" onReady={() => { setFailed(false); setReady(true); }} onError={fail} />
      <div ref={root} className="w-full min-w-0" />
      <input type="hidden" name="captchaToken" value={token} />
      <p className="text-xs text-dark-muted">Verificação de segurança Cloudflare Turnstile. <a href="/politica-de-privacidade" target="_blank" rel="noreferrer" className="underline">Política de privacidade</a>.</p>
      {CAPTCHA_MODE === "observe" && <p role="status" className="text-xs text-dark-muted">Verificação de segurança em teste. Nesta fase pode tentar continuar mesmo que não carregue.</p>}
      {failed && <p role="alert" className="text-sm text-dark-muted">
        {CAPTCHA_REQUIRED ? "Não foi possível confirmar a verificação. É necessária para continuar." : "Não foi possível confirmar a verificação em teste."}{" "}
        <button type="button" className="underline" onClick={() => provider() ? reset() : window.location.reload()}>Tentar novamente</button>
      </p>}
      {!ready && !failed && <p role="status" className="text-xs text-dark-muted">A carregar verificação de segurança.</p>}
    </div>
  );
}
