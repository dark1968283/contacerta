"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { CAPTCHA_SITE_KEY } from "@/lib/auth-security";

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
function provider() {
  return (window as Window & { turnstile?: Turnstile }).turnstile;
}

export function CaptchaChallenge({
  resetSignal,
  onToken,
}: {
  resetSignal: unknown;
  onToken?: (token: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const lastReset = useRef(resetSignal);
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!CAPTCHA_SITE_KEY || !ready || !root.current) return;
    const api = provider();
    if (!api) { setFailed(true); return; }
    const update = (value: string) => { setToken(value); onToken?.(value); };
    let id: string;
    try {
      id = api.render(root.current, {
        sitekey: CAPTCHA_SITE_KEY,
        theme: "dark",
        size: "flexible",
        language: "pt",
        "response-field": false,
        callback: (value: string) => { setFailed(false); update(value); },
        "expired-callback": () => { update(""); setFailed(true); },
        "error-callback": () => { update(""); setFailed(true); },
      });
    } catch { setFailed(true); return; }
    widget.current = id;
    return () => { widget.current = null; api.remove(id); };
  }, [ready, onToken]);

  function reset() {
    setToken("");
    onToken?.("");
    setFailed(false);
    if (widget.current !== null) {
      try { provider()?.reset(widget.current); } catch { setFailed(true); }
    } else {
      setFailed(true);
    }
  }

  useEffect(() => {
    if (lastReset.current === resetSignal) return;
    lastReset.current = resetSignal;
    reset();
    // Reset the one-use token whenever the server returns a submission outcome.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  if (!CAPTCHA_SITE_KEY) return null;
  return (
    <div className="space-y-2">
      <Script id="contacerta-turnstile" src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive" onReady={() => setReady(true)} onError={() => setFailed(true)} />
      <div ref={root} className="w-full min-w-0" />
      <input type="hidden" name="captchaToken" value={token} />
      {failed && <p role="alert" className="text-sm text-dark-muted">
        Não foi possível confirmar a verificação.{" "}
        <button type="button" className="underline" onClick={() => widget.current !== null ? reset() : window.location.reload()}>Tentar novamente</button>
      </p>}
      {!ready && !failed && <p role="status" className="text-xs text-dark-muted">A carregar verificação de segurança…</p>}
    </div>
  );
}
