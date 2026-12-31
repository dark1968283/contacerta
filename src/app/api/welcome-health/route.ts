import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { retentionMode, resendRetentionProvider } from "@/lib/retention-email";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function result(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {status, headers: {"Cache-Control": "private, no-store"}});
}

// Only read-only provider checks. Disabled automatically when welcome goes live.
export async function GET() {
  if (retentionMode() !== "dry-run") return result({error:"not_found"},404);
  try {
    const db = createClient();
    const {data:{user},error:authError} = await db.auth.getUser();
    if (authError || !user) return result({error:"unauthorized"},401);
    const {data:admin,error:adminError} = await db.rpc("is_platform_admin");
    if (adminError || admin !== true) return result({error:"forbidden"},403);
    const key = process.env.RESEND_API_KEY, from = process.env.RETENTION_EMAIL_FROM;
    if (!key || !from) return result({configured:false},503);
    const provider = resendRetentionProvider(key, from);
    const response = await fetch("https://api.resend.com/domains",{
      headers:{Authorization:"Bearer "+key},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000)
    });
    const domains = response.ok ? await response.json() : null;
    const senderDomain = /@([^>]+)>$/.exec(from)?.[1];
    const domainVerified = Array.isArray(domains?.data) && domains.data.some((item:{name?: string;status?:string;capabilities?:{sending?:string}}) => item.name === senderDomain && item.status === "verified" && (item.capabilities?.sending === undefined || item.capabilities.sending === "enabled"));
    const quotaOk = await provider.hasQuota();
    const suppressionLookupOk = (await provider.isSuppressed("delivered@resend.dev")) !== null;
    return result({mode:"dry-run",configured:true,domainVerified,quotaOk,suppressionLookupOk,ready:domainVerified && quotaOk && suppressionLookupOk});
  } catch {
    return result({error:"preflight_unavailable"},503);
  }
}
