"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSiteURL } from "@/lib/site-url";
import { verifyEmailOtp, type OtpState } from "@/lib/auth-otp";
import { postAuthPath } from "@/lib/supabase/post-auth";
import { captchaInput, isCaptchaError, CAPTCHA_ERROR, MIN_PASSWORD_LENGTH, PASSWORD_ERROR } from "@/lib/auth-security";

export type AuthActionState = {
  error: string | null;
  emailNotConfirmed?: boolean;
  email?: string;
};

export async function signUp(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!name || !email || !password) {
    return { error: "Preencha nome, email e palavra-passe." };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: PASSWORD_ERROR };
  }

  const supabase = createClient();
  const captcha = captchaInput(formData);
  if (!captcha.ok) return { error: captcha.error };
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name },
      captchaToken: captcha.token,
      emailRedirectTo: `${getSiteURL()}/auth/callback`,
    },
  });

  if (error) {
    if (isCaptchaError(error)) return { error: CAPTCHA_ERROR };
    return { error: traduzErroAuth(error.message) };
  }

  redirect(`/verificar-email?email=${encodeURIComponent(email)}`);
}

export async function signIn(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Preencha email e palavra-passe." };
  }

  const supabase = createClient();
  const captcha = captchaInput(formData);
  if (!captcha.ok) return { error: captcha.error };
  const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken: captcha.token } });

  if (error) {
    if (isCaptchaError(error)) return { error: CAPTCHA_ERROR };
    if (error.message.includes("Email not confirmed")) {
      return {
        error:
          "A sua conta ainda não foi ativada. Verifique o seu email e clique no link de confirmação antes de iniciar sessão.",
        emailNotConfirmed: true,
        email,
      };
    }
    return { error: traduzErroAuth(error.message) };
  }

  redirect("/dashboard");
}

export async function signInWithGoogle() {
  const supabase = createClient();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${getSiteURL()}/auth/callback`,
    },
  });

  if (error || !data.url) {
    redirect("/login?error=google");
  }

  redirect(data.url);
}

export async function signOut() {
  const supabase = createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

function traduzErroAuth(message: string): string {
  if (message.includes("Invalid login credentials")) {
    return "Email ou palavra-passe incorretos.";
  }
  if (message.includes("already registered")) {
    return "Já existe uma conta com este email.";
  }
  return "Não foi possível concluir. Tente novamente.";
}

export type ResetState = { error: string | null; sent?: boolean; email?: string };

/** Envia o email com o link para criar uma nova palavra-passe. */
export async function requestPasswordReset(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { error: "Escreva o seu email." };
  }

  const supabase = createClient();
  const captcha = captchaInput(formData);
  if (!captcha.ok) return { error: captcha.error };
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    captchaToken: captcha.token,
    redirectTo: `${getSiteURL()}/auth/callback?next=/nova-senha`,
  });

  // Por segurança, não dizemos se o email existe ou não.
  if (error && isCaptchaError(error)) return { error: CAPTCHA_ERROR };
  if (error && /rate|too many|seconds/i.test(error.message)) {
    return { error: "Já pedimos um email há pouco. Espere um minuto e tente de novo." };
  }
  if (error && (!error.status || error.status >= 500)) return { error: "Não foi possível pedir a recuperação agora. Verifique a ligação e tente novamente." };
  return { error: null, sent: true, email };
}

export type NewPasswordState = { error: string | null };

/** Guarda a nova palavra-passe (o utilizador entrou pelo link do email). */
export async function setNewPassword(_prev: NewPasswordState, formData: FormData): Promise<NewPasswordState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) return { error: PASSWORD_ERROR };
  if (password !== confirm) return { error: "As duas palavras-passe não são iguais." };

  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "O link expirou. Peça um link novo." };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (isCaptchaError(error)) return { error: CAPTCHA_ERROR };
    if (/different from the old|same/i.test(error.message)) {
      return { error: "Escolha uma palavra-passe diferente da antiga." };
    }
    return { error: traduzErroAuth(error.message) };
  }
  redirect("/dashboard?senha=nova");
}

/** Codes are validated by Supabase Auth, never generated or matched in the browser. */
export async function verifyRecoveryCode(_prev: OtpState, formData: FormData): Promise<OtpState> {
  const supabase = createClient();
  const result = await verifyEmailOtp(formData, "recovery", params => supabase.auth.verifyOtp(params));
  if (!result.success) return result;
  return {error:null,success:true,nextPath:"/nova-senha"};
}
export async function verifySignupCode(_prev: OtpState, formData: FormData): Promise<OtpState> {
  const supabase = createClient();
  const result = await verifyEmailOtp(formData, "email", params => supabase.auth.verifyOtp(params));
  if (!result.success) return result;
  return {error:null,success:true,nextPath:await postAuthPath(supabase)};
}
