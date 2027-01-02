"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ShieldCheck, ChevronDown, ChevronUp } from "lucide-react";
import { offlineQueueUpdateState, OFFLINE_SALES_EVENT } from "@/lib/offline-sales";
import { updateSafety, waitingUpdate, type UpdateSafety } from "@/lib/pwa-update";

const COPY: Record<UpdateSafety, { status: string; guidance: string }> = {
  pending: { status: "Há vendas por sincronizar", guidance: "Mantenha o ContaCerta aberto, ligue-se à internet e resolva as vendas pendentes ou com erro, sem perder registos." },
  unknown: { status: "Não foi possível verificar a fila", guidance: "Continue a trabalhar. Não feche a app para actualizar enquanto não conseguir confirmar que os registos estão guardados." },
  offline: { status: "Sem ligação à internet", guidance: "Continue a trabalhar na versão actual. Aguarde pela ligação antes de preparar a actualização." },
  editing: { status: "Conclua o trabalho em curso", guidance: "Guarde as alterações e volte ao Início antes de preparar a actualização. Não iremos fechar nem recarregar a sua página." },
  ready: { status: "Nova versão pronta", guidance: "Verifique se todos os registos e alterações foram guardados, incluindo nas outras abas ou janelas abertas." },
};

/**
 * A nonblocking notice, not a maintenance mode. It never commands the waiting
 * worker to skip waiting and never redirects, closes or reloads a client.
 * The browser will naturally activate after the last old controlled page closes.
 */
export function PwaUpdateNotice() {
  const pathname = usePathname();
  const [worker, setWorker] = useState<ServiceWorker | null>(null);
  const [safety, setSafety] = useState<UpdateSafety>("unknown");
  const [collapsed, setCollapsed] = useState(false);
  const [instructions, setInstructions] = useState(false);
  const dirty = useRef(false);

  useEffect(() => {
    dirty.current = false;
    setInstructions(false);
    // Fail closed immediately on transition; the effect will read actual storage.
    setSafety("unknown");
  }, [pathname]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const serviceWorker = navigator.serviceWorker;
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    let installing: ServiceWorker | null = null;
    let waiting: ServiceWorker | null = null;
    let timer: number | undefined;

    function reconcile() {
      if (!disposed) setWorker(waitingUpdate(serviceWorker.controller, registration));
      const next = registration?.waiting ?? null;
      if (waiting !== next) {
        waiting?.removeEventListener("statechange", onStateChange);
        waiting = next;
        waiting?.addEventListener("statechange", onStateChange);
      }
    }

    function onStateChange() {
      // The browser may update registration.waiting just after statechange.
      reconcile();
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(reconcile, 0);
    }

    function onUpdateFound() {
      installing?.removeEventListener("statechange", onStateChange);
      installing = registration?.installing ?? null;
      installing?.addEventListener("statechange", onStateChange);
      reconcile();
    }

    function bind(next: ServiceWorkerRegistration | undefined) {
      if (disposed || !next || registration === next) return;
      registration?.removeEventListener("updatefound", onUpdateFound);
      registration = next;
      registration.addEventListener("updatefound", onUpdateFound);
      onUpdateFound();
    }

    // Root service worker registration may not have run yet. ready handles
    // first installs without showing a false update notice.
    void serviceWorker.getRegistration().then(bind).catch(() => {});
    void serviceWorker.ready.then(bind).catch(() => {});
    serviceWorker.addEventListener("controllerchange", onStateChange);
    let lastCheck = 0;
    function check() {
      reconcile();
      // A background check downloads an update only; it does not activate it.
      if (!registration || !navigator.onLine || Date.now()-lastCheck < 5*60*1000) return;
      lastCheck = Date.now();
      void registration.update().catch(() => {});
    }
    function visible() { if (document.visibilityState === "visible") check(); }
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", visible);
    const interval = window.setInterval(check, 30*60*1000);
    return () => {
      disposed = true;
      registration?.removeEventListener("updatefound", onUpdateFound);
      installing?.removeEventListener("statechange", onStateChange);
      waiting?.removeEventListener("statechange", onStateChange);
      serviceWorker.removeEventListener("controllerchange", onStateChange);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", visible);
      if (timer !== undefined) window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (worker) {
      setCollapsed(false);
      setInstructions(false);
    }
    const inspect = () => {
      if (!worker) return;
      const active = document.activeElement;
      const activeEditor = active?.matches("input:not([type=button]):not([type=submit]),textarea,select,[contenteditable=true]");
      const hasModal = Boolean(document.querySelector("dialog[open],[aria-modal=true]"));
      const next = updateSafety({ online: navigator.onLine, queue: offlineQueueUpdateState(), pathname, editing: dirty.current || Boolean(activeEditor) || hasModal });
      setSafety(next);
      if (next !== "ready") setInstructions(false);
    };
    // Once a form/input is touched, stay conservative until a route change.
    // We must not assume a form submit completed or has been saved.
    const markEdit = () => { dirty.current = true; inspect(); };
    inspect();
    window.addEventListener(OFFLINE_SALES_EVENT, inspect);
    window.addEventListener("storage", inspect);
    window.addEventListener("online", inspect);
    window.addEventListener("offline", inspect);
    document.addEventListener("input", markEdit, true);
    document.addEventListener("change", markEdit, true);
    document.addEventListener("submit", markEdit, true);
    document.addEventListener("focusin", inspect);
    document.addEventListener("focusout", inspect);
    document.addEventListener("visibilitychange", inspect);
    const interval = worker ? window.setInterval(inspect, 2000) : undefined;
    return () => {
      window.removeEventListener(OFFLINE_SALES_EVENT, inspect);
      window.removeEventListener("storage", inspect);
      window.removeEventListener("online", inspect);
      window.removeEventListener("offline", inspect);
      document.removeEventListener("input", markEdit, true);
      document.removeEventListener("change", markEdit, true);
      document.removeEventListener("submit", markEdit, true);
      document.removeEventListener("focusin", inspect);
      document.removeEventListener("focusout", inspect);
      document.removeEventListener("visibilitychange", inspect);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, [worker, pathname]);

  if (!worker) return null;
  const copy = COPY[safety];
  return (
    <section aria-labelledby="pwa-update-heading" className="mx-4 mt-4 rounded-[1.25rem] border border-[#294538] bg-[#0B1610] text-[#F5F8F5] shadow-sm sm:mx-6">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          {/* Official already-cached logo; never request a new sign-in or external asset. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={44} height={44} className="shrink-0 rounded-xl" />
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#79DA9B]">A melhorar a sua experiência</p>
            <h2 id="pwa-update-heading" className="mt-1 text-base font-semibold leading-tight sm:text-lg">Estamos a actualizar o ContaCerta.</h2>
          </div>
        </div>
        <button type="button" aria-expanded={!collapsed} aria-controls="pwa-update-details" onClick={() => setCollapsed((v) => !v)} className="flex items-center gap-1 rounded-lg border border-[#345844] px-3 py-2 text-xs font-medium text-[#A8DDB9]">
          {collapsed ? <>Ver actualização <ChevronDown size={14} aria-hidden /></> : <>Minimizar <ChevronUp size={14} aria-hidden /></>}
        </button>
      </div>
      {!collapsed && (
        <div id="pwa-update-details" className="border-t border-[#24372C] px-4 pb-4 pt-3 sm:px-6 sm:pb-5">
          <p className="max-w-xl text-sm leading-relaxed text-[#B3C4B8]">Há uma nova versão à espera. A versão actual continua disponível enquanto trabalha.</p>
          <div role="status" aria-live="polite" className="mt-3 rounded-xl border border-[#294538] bg-[#102219] p-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#9AE6B0]">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[#79DA9B]" />{copy.status}
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#2A4937]" aria-hidden="true"><div className="h-full w-1/3 rounded-full bg-[#79DA9B]" /></div>
          </div>
          <div className="mt-3 flex items-start gap-3 rounded-xl border border-[#24372C] p-3">
            <ShieldCheck size={22} aria-hidden className="mt-0.5 shrink-0 text-[#79DA9B]" />
            <div><p className="text-sm font-semibold">O seu negócio vem primeiro.</p><p className="mt-1 text-xs leading-relaxed text-[#B3C4B8]">{copy.guidance}</p></div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => setCollapsed(true)} className="min-h-11 grow rounded-xl border border-[#345844] px-4 py-2 text-sm font-semibold text-[#A8DDB9] sm:grow-0">Continuar a trabalhar</button>
            <button type="button" disabled={safety !== "ready"} aria-expanded={instructions} aria-controls="pwa-update-instructions" onClick={() => setInstructions((v) => !v)} className="min-h-11 grow rounded-xl bg-[#79DA9B] px-4 py-2 text-sm font-semibold text-[#09130D] disabled:cursor-not-allowed disabled:opacity-50 sm:grow-0">Como actualizar</button>
          </div>
          {instructions && safety === "ready" && (
            <div id="pwa-update-instructions" className="mt-3 rounded-xl border border-[#345844] p-3 text-sm leading-relaxed text-[#B3C4B8]">
              <p><strong className="text-[#F5F8F5]">Quando decidir actualizar:</strong></p>
              <ol className="ml-5 mt-2 list-decimal space-y-1">
                <li>Confirme que as vendas estão sincronizadas e guarde todas as alterações, também noutras abas.</li>
                <li>Feche voluntariamente todas as abas e janelas do ContaCerta.</li>
                <li>Abra a app novamente com internet. O navegador poderá concluir a actualização.</li>
              </ol>
              <p className="mt-2 text-xs">Não é possível confirmar o estado das outras abas. Nada será fechado ou recarregado automaticamente.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
