import { createAdminClient } from "@/lib/supabase/server";
import { validToken,tokenHash,oneClickRequested } from "@/lib/retention-email";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic="force-dynamic";
const headers={"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
function page(title:string,body:string,status=200) {
  return new Response('<!doctype html><html lang="pt"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ContaCerta — Preferências de email</title><body style="font-family:system-ui;background:#F2F5F2;color:#17231C;margin:0;padding:24px"><main style="max-width:440px;margin:56px auto;background:white;border:1px solid #DDE5DD;border-radius:24px;padding:24px"><p style="font-weight:700;color:#166534">ContaCerta</p><h1 style="font-size:24px">'+title+'</h1>'+body+'</main></body></html>',{status,headers});
}
export function GET(req:Request) {
  const token=new URL(req.url).searchParams.get("token");
  if(!validToken(token))return page("Link inválido","<p>Podes gerir as preferências de email na tua conta.</p>",400);
  // GET must not change the preference: link scanners may open it automatically.
  return page("Deixar de receber dicas?","<p>As boas-vindas e os emails de segurança e confirmação da conta continuarão a funcionar.</p><form method='POST'><button type='submit' name='confirm' value='1' style='background:#166534;color:white;padding:12px 18px;border:0;border-radius:10px;font-weight:700'>Deixar de receber</button></form>");
}
export async function POST(req:Request) {
  const token=new URL(req.url).searchParams.get("token");
  if(!validToken(token))return page("Link inválido","<p>Podes gerir as preferências na tua conta.</p>",400);
  if(!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))return page("Pedido inválido","<p>Usa o formulário para confirmar.</p>",400);
  let form:FormData;
  try {
    const reader=req.body?.getReader();
    if(!reader)throw new Error("missing body");
    let total=0,body="";const decoder=new TextDecoder();
    while(true){const r=await reader.read();if(r.done)break;total+=r.value.byteLength;if(total>1024){await reader.cancel();throw new Error("too long");}body+=decoder.decode(r.value,{stream:true});}
    body+=decoder.decode();form=new FormData();for(const [k,v] of new URLSearchParams(body))form.append(k,v);
  }catch{return page("Pedido inválido","<p>Usa o formulário para confirmar.</p>",400);}
  if(!oneClickRequested(form))return page("Pedido inválido","<p>Usa o formulário para confirmar.</p>",400);
  try {
    const db=createAdminClient() as unknown as SupabaseClient;
    const {error}=await db.rpc("reactivation_email_unsubscribe",{p_token_hash:tokenHash(token)});
    if(error)throw new Error("unsubscribe unavailable");
    return page("Pedido processado","<p>Se este link corresponder à tua preferência, as dicas e lembretes foram desactivados. As boas-vindas e os emails de segurança não são afectados.</p>");
  } catch { return page("Não foi possível guardar","<p>Tenta novamente mais tarde ou altera nas Configurações.</p>",503); }
}
