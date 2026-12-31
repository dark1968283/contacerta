"use client";
import { useEffect,useRef } from "react";
import { usePathname } from "next/navigation";
import { recordRetentionActivity } from "@/app/(dashboard)/dashboard/configuracoes/retention-actions";
export function RetentionActivity() {
  const pathname=usePathname();
  const last=useRef(0);
  useEffect(()=>{
    const touch=()=>{
      if(document.visibilityState!=="visible"||Date.now()-last.current<30*60*1000)return;
      last.current=Date.now();
      void recordRetentionActivity();
    };
    touch();
    window.addEventListener("focus",touch);
    document.addEventListener("visibilitychange",touch);
    const timer=window.setInterval(touch,30*60*1000);
    return ()=>{window.removeEventListener("focus",touch);document.removeEventListener("visibilitychange",touch);window.clearInterval(timer);};
  },[pathname]);
  return null;
}
