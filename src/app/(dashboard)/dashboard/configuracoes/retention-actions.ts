"use server";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { retentionMode } from "@/lib/retention-email";

export async function getRetentionPreference():Promise<boolean|null> {
  if(retentionMode()==="off") return null;
  const db=createClient() as unknown as SupabaseClient;
  const {data,error}=await db.rpc("retention_email_preference",{p_enabled:null});
  return error || typeof data!=="boolean" ? null : data;
}
export async function saveRetentionPreference(enabled:boolean) {
  // Disabling remains possible while off; no new opt-ins until the feature is enabled.
  if(typeof enabled!=="boolean" || (enabled && retentionMode()==="off")) return {ok:false};
  try {
    const db=createClient() as unknown as SupabaseClient;
    const {data,error}=await db.rpc("retention_email_preference",{p_enabled:enabled});
    return {ok:!error && data===enabled};
  } catch { return {ok:false}; }
}

export async function recordRetentionActivity() {
  if(retentionMode()==="off")return;
  try {
    const db=createClient() as unknown as SupabaseClient;
    await db.rpc("retention_email_touch");
  } catch { /* optional tracker never blocks the app */ }
}
