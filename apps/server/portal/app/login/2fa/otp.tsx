"use client";

import {useEffect,useRef} from "react";
import {observeCode} from "../autofill";

export function Otp({email,failed}:{email?:string;failed:boolean}) {
  const ref=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    if (ref.current && email && !failed) return observeCode(ref.current,document.getElementById("backup-factor") as HTMLDetailsElement);
  },[email,failed]);
  return <form ref={ref} action="/api/auth/login/verify-2fa-form" method="post">
    {email && <label>Email address<input name="username" type="email" readOnly value={email} autoComplete="username" /></label>}
    <label>Authenticator code<input name="code" type="text" autoFocus inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required /></label>
    <button>Verify code</button>
  </form>;
}
