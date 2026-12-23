"use client";

import { useEffect, useRef, useState } from "react";
import { observeFill } from "./autofill";
import { SubmitOnce } from "./submit-once";

const draft="outpost-server:login-email";

// The owner portal accepts only its guarded native credentials POST.
// Vault passkeys authorize operations separately from signing in.
export function Credentials({initialPasswordStep,failed}:{
  initialPasswordStep:boolean;failed:boolean;
}) {
  const [password,setPassword]=useState(initialPasswordStep);
  const [email,setEmail]=useState("");
  const restored=useRef(false);
  const ref=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    if (!initialPasswordStep || restored.current) return;
    restored.current=true;
    let saved;
    try {
      saved=sessionStorage.getItem(draft);
      sessionStorage.removeItem(draft);
    } catch { /* Fall back to manual entry. */ }
    if (saved) setEmail(saved);
    else setPassword(false);
  },[initialPasswordStep]);
  useEffect(()=>{
    if (!ref.current || failed || (password && !email)) return;
    return observeFill(ref.current,password?"password":"email");
  },[password,email,failed]);

  if (!password) return <form ref={ref} method="post" action="/login" autoComplete="on"
    onSubmit={event=>{
      event.preventDefault();
      const address=String(new FormData(event.currentTarget).get("email")??"").trim();
      if (!address) return;
      try {
        sessionStorage.setItem(draft,address);
        location.replace(failed ? "/login?step=password&manual=1" : "/login?step=password");
      } catch {
        setEmail(address);
        setPassword(true);
      }
    }}>
    <label>Email address<input type="email" name="email" required autoComplete="username" /></label>
    <button>Continue</button>
  </form>;

  return <SubmitOnce>
    <form ref={ref} action="/api/auth/login/start-form" method="post" autoComplete="on">
      <label>Email address<input type="email" name="email" value={email} readOnly autoComplete="username" /></label>
      <a href="/login">Use a different email</a>
      <label>Password<input type="password" name="password" required autoComplete="current-password" maxLength={128} /></label>
      <button disabled={!email}>Sign in</button>
    </form>
  </SubmitOnce>;
}
