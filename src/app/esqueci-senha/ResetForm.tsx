"use client";

import Link from "next/link";
import { useFormState, useFormStatus } from "react-dom";
import { requestPasswordReset, verifyRecoveryCode, type ResetState } from "@/app/(auth)/actions";
import { buttonClass, inputClass } from "@/components/auth/AuthCard";
import { OtpCodeForm } from "@/components/auth/OtpCodeForm";
import { CaptchaChallenge } from "@/components/auth/CaptchaChallenge";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={buttonClass}>
      {pending ? "A enviar…" : "Enviar código"}
    </button>
  );
}

export function ResetForm({ expired }: { expired: boolean }) {
  const [state, action] = useFormState<ResetState, FormData>(requestPasswordReset, { error: null });

  if (state.sent) {
    return (
      <div className="space-y-4 text-center">

        <p className="text-sm leading-relaxed text-dark-muted">Se existir uma conta com <span className="font-semibold text-dark-text">{state.email}</span>, receberá um email de recuperação. Introduza o código ou abra o link do email.</p>
        {state.email && <OtpCodeForm email={state.email} verify={verifyRecoveryCode}/>}

        <a href="/esqueci-senha" className="block text-xs font-medium text-dark-muted hover:text-dark-text">Não recebeu? Pedir outro código</a>
        <Link href="/login" className="block text-xs font-medium text-dark-muted hover:text-dark-text">
          Voltar para entrar
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      {expired && (
        <p className="rounded-xl bg-warning/10 px-3.5 py-2.5 text-sm text-dark-text">
          O código ou link já não é válido. Peça um novo email aqui.
        </p>
      )}
      <input
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        required
        placeholder="O seu email"
        aria-label="Email"
        className={inputClass}
      />
      {state.error && <p className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">{state.error}</p>}
      <CaptchaChallenge resetSignal={state} />
      <Submit />
      <Link href="/login" className="block text-center text-sm font-medium text-dark-muted hover:text-dark-text">
        Lembrei-me, voltar
      </Link>
    </form>
  );
}
