"use client";
import { useEffect, useId, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { OtpInput } from "@/components/ui/OtpInput";
import { OTP_LENGTH, type OtpState } from "@/lib/auth-otp";
import "./otp-feedback.css";
type VerifyAction = (previous:OtpState, form:FormData)=>Promise<OtpState>;
function AutoField({value,onChange,state,invalid,form,submitted,hintId}: {value:string;onChange:(v:string)=>void;state:OtpState;invalid:boolean;form:RefObject<HTMLFormElement>;submitted:MutableRefObject<string|null>;hintId:string}) {
  const {pending}=useFormStatus();
  useEffect(()=>{if(value.length===OTP_LENGTH && !pending && !state.success && submitted.current!==value) form.current?.requestSubmit();},[value,pending,state.success,submitted,form]);
  return <>
    <OtpInput value={value} onChange={onChange} invalid={invalid} success={!!state.success} disabled={pending||invalid||!!state.success} describedBy={hintId}/>
    {pending&&<p role="status" className="text-sm text-dark-muted">A verificar…</p>}
  </>;
}
export function OtpCodeForm({email, verify}: {email:string; verify:VerifyAction}) {
  const [value,setValue]=useState(""); const [state,action]=useFormState(verify,{error:null}); const hintId=useId();
  const form=useRef<HTMLFormElement>(null);const submitted=useRef<string|null>(null);const stateAtSubmit=useRef<OtpState|null>(null);const router=useRouter();
  const invalid=!!state.error && state!==stateAtSubmit.current && value.length===OTP_LENGTH && submitted.current===value;
  useEffect(()=>{if(!invalid) return;const timer=setTimeout(()=>{submitted.current=null;setValue("");requestAnimationFrame(()=>form.current?.querySelector<HTMLInputElement>("input[name=code]")?.focus());},550);return ()=>clearTimeout(timer);},[invalid,state]);
  useEffect(()=>{if(!state.success||!state.nextPath)return;const allowed=["/nova-senha","/dashboard","/onboarding","/login","/login?error=invite"];if(!allowed.includes(state.nextPath))return;const path=state.nextPath;const timer=setTimeout(()=>router.replace(path),550);return ()=>clearTimeout(timer);},[state.success,state.nextPath,router]);
  return <form ref={form} action={action} onSubmit={event=>{if(value.length!==OTP_LENGTH||submitted.current===value||state.success){event.preventDefault();return;}submitted.current=value;stateAtSubmit.current=state;}} className="space-y-3 text-left">
    <input type="hidden" name="email" value={email}/>
    <AutoField value={value} onChange={setValue} state={state} invalid={invalid} form={form} submitted={submitted} hintId={hintId}/>
    <p id={hintId} className="text-xs leading-relaxed text-dark-muted">O código é verificado automaticamente.</p>
    {state.error&&<p role="alert" className="rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-sm text-[#FFAAA2]">{state.error}</p>}
    {state.success&&<p role="status" className="flex items-center gap-2 text-sm font-medium text-brandGlow"><CheckCircle2 className="h-4 w-4" aria-hidden/> Código aceite.</p>}
  </form>;
}
