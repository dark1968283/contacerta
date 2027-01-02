"use server";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { REACTIVATION_CONSENT_VERSION,reactivationConsentEnabled,maySaveReactivationConsent } from "@/lib/reactivation-consent";

export async function getReactivationPreference():Promise<{enabled:boolean;valid:boolean;canEnable:boolean}|null> {
  try {
    const featureCanEnable=reactivationConsentEnabled();
    const db=createClient() as unknown as SupabaseClient;
    const {data,error}=await db.rpc("reactivation_email_preference",{p_enabled:null,p_consent_version:REACTIVATION_CONSENT_VERSION});
    if(error || data?.ok!==true || typeof data.enabled!=="boolean" || typeof data.valid!=="boolean" || typeof data.eligible!=="boolean")return null;
    const canEnable=featureCanEnable && data.eligible;
    return canEnable || data.enabled ? {enabled:data.enabled,valid:data.valid,canEnable} : null;
  } catch { return null; } // No dependency of dashboard or welcome email.
}
export async function saveReactivationPreference(enabled:boolean) {
  if(!maySaveReactivationConsent(enabled))return {ok:false};
  try {
    const db=createClient() as unknown as SupabaseClient;
    const {data,error}=await db.rpc("reactivation_email_preference",{p_enabled:enabled,p_consent_version:REACTIVATION_CONSENT_VERSION});
    return {ok:!error && data?.ok===true && data.enabled===enabled};
  } catch {return {ok:false};}
}

export async function recordReactivationActivity() {
  if(!reactivationConsentEnabled())return;
  try { const db=createClient() as unknown as SupabaseClient;await db.rpc("reactivation_email_touch"); }
  catch { /* optional tracking never blocks the app */ }
}
