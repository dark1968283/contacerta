import { createHash, randomBytes } from "node:crypto";

export const RETENTION_KINDS = ["welcome", "inactive_7", "inactive_21"] as const;
export type RetentionKind = typeof RETENTION_KINDS[number];
export type RetentionMode = "off" | "dry-run" | "live";

export function retentionMode(env: Record<string,string|undefined> = process.env): RetentionMode {
  if (env.RETENTION_EMAIL_MODE === "dry-run") return "dry-run";
  return env.RETENTION_EMAIL_MODE === "live" && env.RETENTION_EMAIL_APPROVED === "true" && env.VERCEL_ENV === "production" ? "live" : "off";
}
export function tokenHash(token: string) { return createHash("sha256").update(token).digest("hex"); }
export function newUnsubscribeToken() { return randomBytes(32).toString("hex"); }
export const validToken = (token: string | null): token is string => !!token && /^[0-9a-f]{64}$/.test(token);
export function oneClickRequested(form: FormData) {
  return form.get("List-Unsubscribe") === "One-Click" || form.get("confirm") === "1";
}

const BRAND = "https://contacertamz.site";
const COPY = {
  welcome: {
    subject: "Bem-vindo ao ContaCerta!",
    title: "O teu negócio, mais organizado.",
    body: "Obrigado por começares a usar o ContaCerta. Regista uma venda, acompanha o stock e vê quem ainda te deve, tudo no mesmo lugar.",
    cta: "Começar a organizar",
  },
  inactive_7: {
    subject: "Sentimos a tua falta no ContaCerta",
    title: "Como está o teu negócio?",
    body: "Já faz algum tempo que não te vemos por aqui. Quando precisares, o ContaCerta está pronto para ajudar a organizar as vendas, o stock e as dívidas, sem depender do caderno.",
    cta: "Voltar ao ContaCerta",
  },
  inactive_21: {
    subject: "Vamos organizar o teu negócio?",
    title: "Um passo de cada vez.",
    body: "Se ainda não voltaste ao ContaCerta, uma pequena dica: começa por registar as vendas de hoje e actualizar o stock. O resto podes organizar aos poucos, ao teu ritmo.",
    cta: "Abrir o ContaCerta",
  },
} satisfies Record<RetentionKind, {subject:string; title:string; body:string; cta:string}>;

export function retentionMessage(kind: RetentionKind, token: string) {
  if (!validToken(token)) throw new Error("invalid token");
  const c = COPY[kind];
  const dashboard = BRAND + "/dashboard";
  const unsubscribe = BRAND + (kind === "welcome" ? "/email-preferencias?token=" : "/email-preferencias-reactivacao?token=") + token;
  const reason = kind === "welcome" ? "Recebeste este email porque aceitaste receber as boas-vindas." : "Recebeste este email porque aceitaste receber dicas e lembretes.";
  const text = [c.title, c.body, c.cta + ": " + dashboard, "O seu negócio. Sob controlo.", "" + reason + " Para deixar de receber: " + unsubscribe].join("\n\n");
  const html = '<!doctype html><html lang="pt"><body style="margin:0;background:#F2F5F2;color:#17231C;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:30px 14px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#fff;border:1px solid #DDE5DD;border-radius:24px"><tr><td style="padding:28px 24px"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="padding-right:10px"><img src="' + BRAND + '/icons/icon-192.png" width="40" height="40" alt="" style="display:block;border:0;border-radius:12px"></td><td style="font-size:21px;font-weight:700">ContaCerta</td></tr></table><p style="margin:24px 0 10px;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;font-weight:700;color:#1F6944">O teu negócio</p><h1 style="font-size:27px;line-height:1.2;margin:0 0 14px">' + c.title + '</h1><p style="font-size:15px;line-height:1.65;color:#4C5C51;margin:0 0 22px">' + c.body + '</p><a href="' + dashboard + '" style="display:inline-block;border-radius:12px;background:#166534;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 20px">' + c.cta + '</a><p style="font-size:12px;line-height:1.6;color:#5A665D;margin:26px 0 0">' + reason + ' <a href="' + unsubscribe + '" style="color:#18613B;text-decoration:underline">Deixar de receber</a>.</p></td></tr><tr><td style="border-top:1px solid #E4EAE4;padding:18px 24px;font-size:12px;font-weight:700;color:#283F31">ContaCerta · O seu negócio. Sob controlo.</td></tr></table></td></tr></table></body></html>';
  return {
    subject:c.subject, html, text,
    headers: {"List-Unsubscribe": "<"+unsubscribe+">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"},
  };
}

export type Candidate = { user_id: string; email: string; kind: RetentionKind; episode: string };
export type Claim = { id: string; email: string };
export type SendResult = { status: "accepted" | "failed" | "unknown"; providerId?: string; stop?: boolean };
export interface RetentionDb {
  due(): Promise<Candidate[]>;
  claim(candidate: Candidate, hash: string): Promise<Claim | null>;
  finish(id: string, result: SendResult): Promise<void>;
}
export interface RetentionProvider {
  /** Required for reactivation claims; welcome never uses this extra check. */
  hasVerifiedSendingDomain?(deadline: number): Promise<boolean>;
  hasQuota(): Promise<boolean>;
  isSuppressed(email: string): Promise<boolean | null>;
  send(claim: Claim, kind: RetentionKind, token: string): Promise<SendResult>;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validCandidate(c: Candidate) {
  return UUID.test(c.user_id) && RETENTION_KINDS.includes(c.kind) && Number.isFinite(Date.parse(c.episode))
    && /^[^@\s,<>]+@[^@\s,<>]+\.[^@\s,<>]+$/.test(c.email);
}

export async function runRetention(mode: RetentionMode, db: RetentionDb, provider?: RetentionProvider, allowedKinds: readonly RetentionKind[] = RETENTION_KINDS, deadline = Date.now()+35_000) {
  const summary = { mode, eligible: {welcome:0,inactive_7:0,inactive_21:0}, accepted:0, skipped:0, unresolved:0, blocked:false };
  if (mode === "off") return summary;
  const candidates = (await db.due()).filter(c => validCandidate(c) && allowedKinds.includes(c.kind)).slice(0,50);
  for (const c of candidates) summary.eligible[c.kind]++;
  if (mode === "dry-run") return summary;
  if (!provider) { summary.blocked=true; return summary; }
  let claimed = 0;
  let domainVerified = false;
  for (const candidate of candidates.slice(0,10)) {
    if (Date.now()>=deadline) { summary.blocked=true; break; }
    if (claimed >= 5) break;
    // A verified, sending-enabled domain is necessary before any reactivation
    // claim. One GET per live eligible run; no recipient data, no welcome change.
    if (candidate.kind !== "welcome" && !domainVerified) {
      try { domainVerified = await provider.hasVerifiedSendingDomain?.(deadline) === true; }
      catch { domainVerified = false; }
      if (!domainVerified || Date.now()>=deadline) { summary.blocked=true; break; }
    }
    if (!await provider.hasQuota()) { summary.blocked=true; break; }
    const suppressed = await provider.isSuppressed(candidate.email);
    if (suppressed === null) { summary.blocked=true; break; }
    if (suppressed) { summary.skipped++; continue; }
    if (Date.now()>=deadline) { summary.blocked=true; break; }
    const token = newUnsubscribeToken();
    const claim = await db.claim(candidate, tokenHash(token));
    // A concurrent visit/opt-out, existing claim or cap stops this recipient at the database.
    if (!claim) { summary.skipped++; continue; }
    claimed++;
    if (!UUID.test(claim.id) || claim.email !== candidate.email) { summary.unresolved++; summary.blocked=true; break; }
    let result: SendResult;
    try { result = Date.now()>=deadline ? {status:"failed",stop:true} : await provider.send(claim, candidate.kind, token); }
    catch { result = {status:"unknown",stop:true}; }
    try { await db.finish(claim.id,result); }
    catch { summary.unresolved++; summary.blocked=true; break; }
    if (result.status === "accepted") summary.accepted++;
    else summary.unresolved++;
    // Never automatically resend claimed or unknown work, including after 24 h.
    if (result.stop) { summary.blocked=true; break; }
  }
  return summary;
}

// Reserve capacity for login/OTP and keep the optional flow within the published free limits.
// Unknown plan/usage fails closed; we never create a paid subscription or enable overage.
export function quotaHasRoom(usage: unknown): boolean {
  const e = (usage as {emails?: {daily?: {used?:number;limit?:number};monthly?:{used?:number;limit?:number}}})?.emails;
  return !!e?.daily && !!e?.monthly && e.daily.limit===100 && e.monthly.limit===3000
    && Number.isInteger(e.daily.used) && e.daily.used!>=0 && e.daily.used!<75
    && Number.isInteger(e.monthly.used) && e.monthly.used!>=0 && e.monthly.used!<2700;
}

export function resendRetentionProvider(key: string, from: string, fetcher: typeof fetch = fetch): RetentionProvider {
  if (!key || !/^ContaCerta <[^@\s<>]+@(?:auth\.)?contacertamz\.site>$/.test(from)) throw new Error("retention not configured");
  const request = (path: string, init?: RequestInit, timeoutMs = 4000) => fetcher("https://api.resend.com"+path, {
    ...init, redirect:"error", cache:"no-store",
    headers:{Authorization:"Bearer "+key,...init?.headers},
    signal:AbortSignal.timeout(timeoutMs),
  });
  return {
    async hasVerifiedSendingDomain(deadline) {
      // Reactivation uses the same confirmed auth sending subdomain. Do not
      // guess that verification of the apex or a receiving-only domain suffices.
      const domain = /@([^>]+)>$/.exec(from)?.[1];
      const budget = Math.floor(Math.min(4000,deadline-Date.now()));
      if (domain !== "auth.contacertamz.site" || !Number.isFinite(budget) || budget<=0) return false;
      try {
        const r=await request("/domains",{method:"GET"},budget);
        if (!r.ok) return false;
        const body=await r.json();
        if (!Array.isArray(body?.data)) return false;
        const matches=body.data.filter((d: {name?:string} | null)=>d?.name === domain);
        return matches.length===1 && matches[0]?.status==="verified" && matches[0]?.capabilities?.sending==="enabled";
      } catch { return false; }
    },
    async hasQuota() {
      try { const r=await request("/usage"); return r.ok && quotaHasRoom(await r.json()); }
      catch { return false; }
    },
    async isSuppressed(email) {
      try {
        const r=await request("/suppressions/"+encodeURIComponent(email));
        if (r.ok) return true; // found = never send, regardless of origin
        if (r.status===404) {
          const err=await r.json();
          if (err?.name==="not_found" || err?.name==="not_found_error") return false;
        }
        return null; // missing access or uncertain response: stop, don't guess
      } catch { return null; }
    },
    async send(claim,kind,token) {
      try {
        const message=retentionMessage(kind,token);
        const r=await request("/emails",{
          method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":"contacerta-retention/"+claim.id},
          body:JSON.stringify({from,to:[claim.email],...message}),
        });
        if (!r.ok) return {status:r.status>=500?"unknown":"failed",stop:true};
        const data=await r.json();
        return typeof data?.id==="string" && UUID.test(data.id) ? {status:"accepted",providerId:data.id} : {status:"unknown",stop:true};
      } catch { return {status:"unknown",stop:true}; }
    },
  };
}
