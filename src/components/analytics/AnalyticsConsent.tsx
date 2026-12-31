"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { getAnalyticsPreference, saveAnalyticsPreference, trackPublicPage, trackConsentedScreen } from "@/app/analytics-preference-actions";

type Screen = Parameters<typeof getAnalyticsPreference>[0];
type Choice = Awaited<ReturnType<typeof getAnalyticsPreference>>;
function screenFor(path: string): Screen | null {
  if (path === "/politica-de-privacidade") return "privacy";
  if (path === "/onboarding" || path.startsWith("/onboarding/")) return "onboarding";
  if (path === "/dashboard" || path.startsWith("/dashboard/")) return "dashboard";
  if (path === "/" || path === "/signup" || path === "/login" || path === "/verificar-email") return path;
  return null;
}

export default function AnalyticsConsent() {
  const screen = screenFor(usePathname() ?? "");
  const request = useRef<{screen: Screen | null; id: string}>({screen:null,id:""});
  const sent = useRef("");
  const [preference,setPreference] = useState<{screen:Screen | null; value:Choice}>({screen:null,value:"disabled"});
  const choice = preference.screen === screen ? preference.value : "disabled";
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  // Only run on changes between the allow-listed stages, not every dashboard subroute.
  useEffect(() => {
    setPreference({screen:null,value:"disabled"}); setFailed(false);
    if (!screen) { request.current = {screen:null,id:""}; return; }
    if (request.current.screen !== screen) request.current = {screen,id: typeof crypto.randomUUID === "function" ? crypto.randomUUID() : ""};
    let active = true;
    void getAnalyticsPreference(screen).then(next => { if (active) setPreference({screen,value:next}); }).catch(() => {});
    return () => {active=false;};
  },[screen]);

  useEffect(() => {
    if (!screen || choice !== "yes" || request.current.screen !== screen || sent.current === request.current.id || screen === "privacy") return;
    const id = request.current.id;
    sent.current=id;
    if (screen === "dashboard" || screen === "onboarding") void trackConsentedScreen(screen).catch(() => {});
    else if (id) void trackPublicPage(screen,id).catch(() => {});
  },[screen,choice]);

  async function change(value: "yes" | "no") {
    if (!screen || busy) return;
    setBusy(true); setFailed(false);
    try {
      if (await saveAnalyticsPreference(screen,value)) setPreference({screen,value});
      else setFailed(true);
    } catch { setFailed(true); }
    finally {setBusy(false);}
  }
  if (!screen || choice === "disabled" || (choice !== "unknown" && screen !== "privacy") || screen === "/verificar-email") return null;
  return (
    <aside aria-label="Preferências de análise de utilização" className="fixed z-[70] inset-x-3 bottom-3 sm:inset-x-auto sm:right-5 sm:w-[390px] rounded-2xl border border-[#D9E5DD] bg-white text-[#173D2A] shadow-xl p-4 pb-[max(16px,env(safe-area-inset-bottom))]">
      <p className="font-semibold text-sm">Ajude-nos a melhorar o ContaCerta</p>
      <p className="mt-1 text-xs leading-5 text-[#41604B]">Podemos medir as páginas que visita e etapas da aplicação, sem gravar ecrãs nem enviar dados financeiros. É opcional. Pode alterar a sua escolha na <Link href="/politica-de-privacidade" className="underline">Política de Privacidade</Link>.</p>
      {screen === "privacy" && <p className="text-xs mt-1">Preferência actual: {choice === "yes" ? "permitida" : choice === "no" ? "recusada" : "por escolher"}.</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={() => void change("no")} className="min-h-[42px] rounded-xl border border-[#166C4E] font-medium text-sm">Não permitir</button>
        <button type="button" disabled={busy} onClick={() => void change("yes")} className="min-h-[42px] rounded-xl border border-[#166C4E] bg-[#166C4E] text-white font-medium text-sm">Permitir</button>
      </div>
      {failed && <p role="alert" className="mt-2 text-xs">Não foi possível guardar a preferência. Pode continuar a utilizar a app.</p>}
    </aside>
  );
}