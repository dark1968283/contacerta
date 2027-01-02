"use client";
import { useEffect,useRef } from "react";
import { usePathname } from "next/navigation";
import { recordReactivationActivity } from "@/app/(dashboard)/dashboard/configuracoes/reactivation-actions";
// Mounted only for independently consented, verified owners with the feature gate open.
export function ReactivationActivity() {
  const pathname=usePathname();
  const last=useRef(0);
  useEffect(()=>{
    const touch=()=>{
      if(document.visibilityState!=="visible"||Date.now()-last.current<30*60*1000)return;
      last.current=Date.now();
      void recordReactivationActivity().catch(()=>{/* optional only */});
    };
    touch();
    window.addEventListener("focus",touch);
    document.addEventListener("visibilitychange",touch);
    const timer=window.setInterval(touch,30*60*1000);
    return ()=>{window.removeEventListener("focus",touch);document.removeEventListener("visibilitychange",touch);window.clearInterval(timer)};
  },[pathname]);
  return null;
}
