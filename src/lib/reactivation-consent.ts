export const REACTIVATION_CONSENT_VERSION=1;
export const REACTIVATION_PURPOSE="reactivation_email_7_21_days" as const;
export const REACTIVATION_KINDS=["inactive_7","inactive_21"] as const;
export type ReactivationMode="off"|"consent-only"|"dry-run"|"live";
export function reactivationMode(env:Record<string,string|undefined>=process.env):ReactivationMode {
  if(env.RETENTION_REACTIVATION_MODE==="consent-only")return "consent-only";
  if(env.RETENTION_REACTIVATION_MODE==="dry-run")return "dry-run";
  if(env.RETENTION_REACTIVATION_MODE==="live" && env.RETENTION_REACTIVATION_APPROVED==="true" && env.VERCEL_ENV==="production")return "live";
  return "off";
}
export function reactivationConsentEnabled(env:Record<string,string|undefined>=process.env):boolean {
  return reactivationMode(env)!=="off";
}
export function maySaveReactivationConsent(value:unknown,env:Record<string,string|undefined>=process.env):value is boolean {
  return typeof value==="boolean" && (!value||reactivationConsentEnabled(env));
}
