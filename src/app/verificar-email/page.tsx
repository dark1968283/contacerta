import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { ResendConfirmationButton } from "@/components/auth/ResendConfirmationButton";
import { OtpCodeForm } from "@/components/auth/OtpCodeForm";
import { verifySignupCode } from "@/app/(auth)/actions";
export default function VerificarEmailPage({searchParams}: {searchParams:{email?:string}}) {
  const email = typeof searchParams.email === "string" ? searchParams.email.trim() : "";
  return <AuthCard title="Introduza o código" subtitle={email ? <span>Verifique o email enviado para <strong className="break-all font-semibold text-dark-text">{email}</strong>.</span> : "Confirme o endereço de email para continuar."}>
    {email ? <div className="space-y-4">
      <OtpCodeForm email={email} verify={verifySignupCode}/>
      <p className="text-xs text-dark-muted">Se recebeu apenas um link, abra-o para confirmar a conta.</p>
      <ResendConfirmationButton email={email} variant="secondary"/>
    </div> : <p className="text-sm text-dark-muted">Volte ao registo ou inicie sessão para pedir a confirmação.</p>}
    <Link href="/login" className="mt-5 block text-center text-xs font-medium text-dark-muted hover:text-dark-text">Voltar para entrar</Link>
  </AuthCard>;
}