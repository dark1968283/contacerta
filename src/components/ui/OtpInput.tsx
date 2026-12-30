"use client";
import { useId, useState } from "react";
import { normalizeOtp, OTP_LENGTH } from "@/lib/auth-otp";
export function OtpInput({ value, onChange, invalid = false, success = false, disabled = false, describedBy }: { value: string; onChange: (value: string) => void; invalid?: boolean; success?: boolean; disabled?: boolean; describedBy?: string }) {
  const id = useId();
  const [focused,setFocused] = useState(false);
  const [cursor,setCursor] = useState(0);
  return <div className="space-y-2">
    <label htmlFor={id} className="block text-sm font-medium text-dark-text">Código de verificação</label>
    <div data-otp-status={invalid?"error":success?"success":"idle"} className={"relative grid grid-cols-8 gap-1 sm:gap-2 "+(invalid?"cc-otp-error":success?"cc-otp-success":"")}>
      <input id={id} name="code" type="text" inputMode="numeric" autoComplete="one-time-code" autoCapitalize="off" spellCheck={false} autoCorrect="off" required disabled={disabled} minLength={OTP_LENGTH} maxLength={OTP_LENGTH} pattern={`[0-9]{${OTP_LENGTH}}`} value={value} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="absolute inset-0 z-10 h-full w-full cursor-text rounded-xl border-0 bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent focus-visible:outline-none" onChange={e=>{const next=normalizeOtp(e.currentTarget.value);onChange(next);setCursor(Math.min(next.length,OTP_LENGTH-1));}} onPaste={e=>{ const raw=e.clipboardData.getData("text"); const code=normalizeOtp(raw); if(code){e.preventDefault();onChange(code);setCursor(Math.min(code.length,OTP_LENGTH-1));}}} onFocus={e=>{setFocused(true);setCursor(Math.min(e.currentTarget.selectionStart??value.length,OTP_LENGTH-1));}} onBlur={()=>setFocused(false)} onSelect={e=>setCursor(Math.min(e.currentTarget.selectionStart??value.length,OTP_LENGTH-1))}/>
      {Array.from({length:OTP_LENGTH},(_,i)=> <span key={i} aria-hidden="true" className={"flex h-10 sm:h-12 min-w-0 items-center justify-center rounded-xl border bg-dark-bg font-mono text-base sm:text-xl font-semibold tabular-nums transition-colors "+(invalid?"border-danger bg-danger/10 text-danger":success?"border-brandGlow bg-brandGlow/10 text-brandGlow":focused&&cursor===i?"border-brandGlow ring-2 ring-brandGlow/25 text-dark-text":value[i]?"border-brandGlow/35 text-dark-text":"border-dark-border text-dark-muted")}>{value[i]??""}</span>)}
    </div>
  </div>;
}
