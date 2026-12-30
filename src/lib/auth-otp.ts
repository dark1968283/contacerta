export type OtpState = { error: string | null; success?: boolean; nextPath?: string };
export const OTP_LENGTH = 8;
export function normalizeOtp(value: string) { return value.replace(/[^0-9]/g, "").slice(0, OTP_LENGTH); }
export function parseOtpForm(form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const token = String(form.get("code") ?? "").trim();
  if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !(token.length === OTP_LENGTH && /^\d+$/.test(token))) return null;
  return { email, token };
}
export type OtpPurpose = "email" | "recovery";
type VerifyResult = { data: { session: unknown | null; user: unknown | null }; error: unknown };
export async function verifyEmailOtp(form: FormData, purpose: OtpPurpose, verify: (params: {email:string; token:string; type:OtpPurpose}) => Promise<VerifyResult>): Promise<OtpState> {
  const parsed = parseOtpForm(form);
  if (!parsed) return { error: "Introduza um email válido e os oito dígitos do código." };
  try {
    const { data, error } = await verify({...parsed, type:purpose});
    if (error || !data?.session || !data?.user) return {error:"Código inválido ou expirado. Confirme o código ou peça um novo."};
    return {error:null,success:true};
  } catch { return {error:"Não foi possível verificar agora. Tente novamente."}; }
}
