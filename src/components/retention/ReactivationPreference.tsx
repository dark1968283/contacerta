"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveReactivationPreference } from "@/app/(dashboard)/dashboard/configuracoes/reactivation-actions";

export function ReactivationPreference({initial,initialValid,canEnable}:{initial:boolean;initialValid:boolean;canEnable:boolean}) {
  const router=useRouter();
  const [saved,setSaved]=useState(initial);
  const [savedValid,setSavedValid]=useState(initialValid);
  const [enabled,setEnabled]=useState(initial);
  const [pending,setPending]=useState(false);
  const [feedback,setFeedback]=useState("");
  async function save() {
    if(pending || (enabled && !canEnable))return;
    setPending(true);setFeedback("");
    try {
      const result=await saveReactivationPreference(enabled);
      if(result.ok){setSaved(enabled);setSavedValid(enabled);setFeedback(enabled?"Preferência guardada.":"Preferência desactivada. Os emails de boas-vindas e segurança não mudam.");router.refresh();}
      else setFeedback("Não foi possível guardar. Tenta novamente.");
    } catch {setFeedback("Não foi possível guardar. Tenta novamente.");}
    finally {setPending(false);}
  }
  return <section className="mt-6 rounded-2xl border border-dark-border bg-dark-surface p-4 sm:p-5" aria-labelledby="reactivation-title">
    <h2 id="reactivation-title" className="font-semibold text-dark-text">Dicas e lembretes por email</h2>
    <p className="mt-1 text-sm text-dark-muted">Opção independente das boas-vindas. Quando a funcionalidade estiver disponível, poderás receber até dois lembretes por ciclo de inactividade, após 7 e 21 dias. Para decidir se deve enviar, o ContaCerta utiliza a última actividade na conta e no negócio. Não inclui valores financeiros nas mensagens. Podes retirar o consentimento a qualquer momento, sem afectar os códigos de segurança.</p>
    <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-dark-border p-3 text-sm">
      <input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)} disabled={pending||(!canEnable&&!enabled)} className="mt-1 h-5 w-5 shrink-0 accent-green-600"/>
      <span>Quero receber dicas e lembretes quando ficar 7 ou 21 dias sem actividade no ContaCerta.</span>
    </label>
    {saved && !savedValid && <p className="mt-2 text-sm text-warning">O email ou acesso anterior deixou de corresponder. A preferência não é válida para enviar; confirma de novo se a opção estiver disponível, ou cancela.</p>}
    {!canEnable&&<p className="mt-2 text-sm text-dark-muted">Esta opção está desactivada; podes cancelar uma preferência anteriormente guardada.</p>}
    <button type="button" onClick={save} disabled={pending||(saved===enabled&&(!enabled||savedValid))||(enabled&&!canEnable)} className="mt-3 rounded-xl bg-brandGlow px-4 py-2 text-sm font-semibold text-[#0B1110] disabled:opacity-40">{pending?"A guardar…":"Guardar preferência"}</button>
    {!!feedback&&<p role="status" className="mt-2 text-sm text-dark-muted">{feedback}</p>}
  </section>;
}
