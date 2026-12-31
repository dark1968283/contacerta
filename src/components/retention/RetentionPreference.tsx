"use client";
import { useState } from "react";
import { saveRetentionPreference } from "@/app/(dashboard)/dashboard/configuracoes/retention-actions";
export function RetentionPreference({initial}:{initial:boolean}) {
  const [saved,setSaved]=useState(initial);
  const [enabled,setEnabled]=useState(initial);
  const [pending,setPending]=useState(false);
  const [feedback,setFeedback]=useState("");
  async function save() {
    setPending(true);setFeedback("");
    try {
      const r=await saveRetentionPreference(enabled);
      if(r.ok){setSaved(enabled);setFeedback(enabled?"Preferência guardada.":"Preferência guardada. Não receberás esta mensagem.");}
      else setFeedback("Não foi possível guardar. Tenta novamente.");
    } catch { setFeedback("Não foi possível guardar. Tenta novamente."); }
    finally {setPending(false);}
  }
  return <section className="mt-6 rounded-2xl border border-dark-border bg-dark-surface p-4 sm:p-5" aria-labelledby="retention-title">
    <h2 id="retention-title" className="font-semibold text-dark-text">Boas-vindas por email</h2>
    <p className="mt-1 text-sm text-dark-muted">Recebe uma mensagem de boas-vindas com dicas para começar a organizar o negócio. Podes desactivar quando quiseres; isto não afecta os códigos de segurança.</p>
    <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-dark-border p-3 text-sm">
      <input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} disabled={pending} className="mt-1 h-5 w-5 shrink-0 accent-green-600"/>
      <span>Quero receber o email de boas-vindas do ContaCerta.</span>
    </label>
    <button type="button" onClick={save} disabled={pending||saved===enabled} className="mt-3 rounded-xl bg-brandGlow px-4 py-2 text-sm font-semibold text-[#0B1110] disabled:opacity-40">{pending?"A guardar…":"Guardar preferência"}</button>
    {!!feedback&&<p role="status" className="mt-2 text-sm text-dark-muted">{feedback}</p>}
  </section>;
}
