import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import { runRetention,resendRetentionProvider,type Candidate,type Claim,type RetentionDb,type RetentionKind } from "@/lib/retention-email";
import { reactivationMode,REACTIVATION_KINDS } from "@/lib/reactivation-consent";

export async function runScheduledReactivation(deadline:number,allowLive=true) {
  const mode=reactivationMode();
  if(mode==="off"||mode==="consent-only")return {mode};
  if(Date.now()>=deadline||(mode==="live"&&!allowLive))return {mode,blocked:true};
  const admin=createAdminClient() as unknown as SupabaseClient;
  if(mode==="dry-run"){
    const r=await admin.rpc("reactivation_email_due_counts");
    if(r.error||!Array.isArray(r.data))throw Error("reactivation dry-run unavailable");
    const eligible={welcome:0,inactive_7:0,inactive_21:0};
    for(const row of r.data) if(REACTIVATION_KINDS.includes(row.kind)&&Number.isInteger(row.eligible)&&row.eligible>=0)
      eligible[row.kind as RetentionKind]=row.eligible;
    return {mode,eligible};
  }
  const db:RetentionDb={
    async due(){
      const r=await admin.rpc("reactivation_email_due");
      if(r.error||!Array.isArray(r.data))throw Error("reactivation unavailable");
      return (r.data as Candidate[]).filter(c=>c.kind==="inactive_7"||c.kind==="inactive_21");
    },
    async claim(c,hash){
      const r=await admin.rpc("reactivation_email_claim",{p_user:c.user_id,p_email:c.email,p_kind:c.kind,p_episode:c.episode,p_token_hash:hash});
      if(r.error||!Array.isArray(r.data))throw Error("reactivation claim failed");
      return (r.data[0]??null) as Claim|null;
    },
    async finish(id,result){
      const r=await admin.rpc("retention_email_finish",{p_id:id,p_status:result.status,p_provider_id:result.providerId??null});
      if(r.error)throw Error("reactivation finish failed");
    }
  };
  const key=process.env.RESEND_API_KEY,from=process.env.RETENTION_EMAIL_FROM;
  const provider=key&&from?resendRetentionProvider(key,from):undefined;
  return runRetention(mode,db,provider,REACTIVATION_KINDS,deadline);
}
