"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { CaptchaChallenge } from "@/components/auth/CaptchaChallenge";
import { CAPTCHA_REQUIRED, CAPTCHA_ERROR, captchaValue, isCaptchaError } from "@/lib/auth-security";

const COOLDOWN_SECONDS = 60;

type Status = "idle" | "sending" | "sent" | "error";

export function ResendConfirmationButton({
  email,
  variant = "primary",
}: {
  email: string;
  variant?: "primary" | "secondary";
}) {
  const [status, setStatus] = useState<Status>("idle");
  const [cooldown, setCooldown] = useState(COOLDOWN_SECONDS);
  const [captchaToken, setCaptchaToken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((c) => c - 1), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  async function handleResend() {
    if (cooldown > 0 || status === "sending") return;
    const captcha = captchaValue(captchaToken);
    if (!captcha.ok) { setErrorMessage(captcha.error); setStatus("error"); return; }

    setStatus("sending");
    setErrorMessage(null);

    const supabase = createClient();
    const { error } = await supabase.auth.resend({ type: "signup", email, options: { captchaToken: captcha.token } }).catch(() => ({ error: { message: "network" } }));
    setAttempt(n => n + 1);
    setCaptchaToken("");

    if (error) {
      setStatus("error");
      setErrorMessage(isCaptchaError(error) ? CAPTCHA_ERROR : "Não foi possível reenviar o email. Tente novamente dentro de alguns minutos.");
      return;
    }

    setStatus("sent");
    setCooldown(COOLDOWN_SECONDS);
  }

  const disabled = status === "sending" || cooldown > 0 || (CAPTCHA_REQUIRED && !captchaToken);
  const className =
    variant === "primary"
      ? "btn-primary"
      : "block mx-auto min-h-[44px] px-3 text-xs font-medium text-brandGlow disabled:text-dark-muted";

  return (
    <div className="space-y-2">
      {cooldown <= 0 && <CaptchaChallenge resetSignal={attempt} onToken={setCaptchaToken} />}
      <button type="button" onClick={handleResend} disabled={disabled} className={className}>
        {status === "sending"
          ? "A enviar…"
          : cooldown > 0
          ? `Reenviar código em ${cooldown}s`
          : "Reenviar código"}
      </button>

      {status === "sent" && (
        <p className="text-sm text-brand">✓ Enviámos um novo email de confirmação.</p>
      )}
      {status === "error" && errorMessage && <p className="error-text">{errorMessage}</p>}
    </div>
  );
}
