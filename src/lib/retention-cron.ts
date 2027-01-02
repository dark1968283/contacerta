import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import { retentionMode,runRetention,resendRetentionProvider,type Candidate,type Claim,type RetentionDb,type RetentionKind } from "@/lib/retention-email";

export async function runScheduledRetention(deadline = Date.now()+35_000) {
  const mode=retentionMode();
  if (mode==="off") return {mode};
  const admin=createAdminClient() as unknown as SupabaseClient;
  if (mode==="dry-run") {
    const r=await admin.rpc("retention_email_due_counts");
    if(r.error || !Array.isArray(r.data)) throw new Error("retention dry-run unavailable");
    const eligible={welcome:0,inactive_7:0,inactive_21:0};
    for(const row of r.data) if(row.kind === "welcome" && Number.isInteger(row.eligible) && row.eligible>=0) eligible[row.kind as RetentionKind]=row.eligible;
    return {mode,eligible};
  }
  const db:RetentionDb={
    async due() {
      const r=await admin.rpc("retention_email_due");
      if(r.error || !Array.isArray(r.data)) throw new Error("retention unavailable");
      return (r.data as Candidate[]).filter(c => c.kind === "welcome");
    },
    async claim(c,hash) {
      const r=await admin.rpc("retention_email_claim",{p_user:c.user_id,p_email:c.email,p_kind:c.kind,p_episode:c.episode,p_token_hash:hash});
      if(r.error || !Array.isArray(r.data)) throw new Error("retention claim failed");
      return (r.data[0]??null) as Claim|null;
    },
    async finish(id,result) {
      const r=await admin.rpc("retention_email_finish",{p_id:id,p_status:result.status,p_provider_id:result.providerId??null});
      if(r.error) throw new Error("retention finish failed");
    },
  };
  const key=process.env.RESEND_API_KEY,from=process.env.RETENTION_EMAIL_FROM;
  const provider=mode==="live" && key && from ? resendRetentionProvider(key,from) : undefined;
  return runRetention(mode,db,provider,["welcome"],deadline);
}
