import type { createClient } from "./server";
// Shared by the existing email-link/Google callback and the email OTP path.
export async function postAuthPath(supabase: ReturnType<typeof createClient>) {
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return "/login";
  const { data: invitedBusinessId, error: inviteError } = await supabase.rpc("accept_pending_employee_invite");
  if (!inviteError && invitedBusinessId) return "/dashboard";
  const expected = ["valid_invite_not_found", "user_already_has_business"];
  if (inviteError && !expected.some(message => inviteError.message.includes(message))) return "/login?error=invite";
  const { data: membership, error: membershipError } = await supabase.from("business_users").select("business_id").eq("user_id", user.id).maybeSingle();
  if (membershipError) return "/login?error=invite";
  return membership ? "/dashboard" : "/onboarding";
}
