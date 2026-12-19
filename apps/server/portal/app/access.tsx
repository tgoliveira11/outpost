"use client";
import { useState, type FormEvent } from "react";

const flows = {
  register: ["Set up access", "Request verification for the invited email. After confirmation, you’ll receive instructions to set a password.", "Send verification link", "If the address is invited and unverified, check your inbox for a verification link."],
  "verify-email/confirm": ["Confirm your email", "Confirm ownership of your invited email before setting your password.", "Confirm email", "Email confirmed. Request a private link to set your password."],
  "forgot-password": ["Request a password link", "Enter your verified email to set your first password or replace an existing one.", "Send password link", "If the address is verified, check your inbox for a password link. Use the most recent link within an hour."],
  "reset-password": ["Set your password", "Use a unique password with at least 16 characters, uppercase and lowercase letters, numbers and symbols.", "Save password", "Password saved. Sign in to continue."]
};

export default function Access({flow}: {flow:keyof typeof flows}) {
  const [title,description,action,done] = flows[flow];
  const [state,setState] = useState("idle");
  const reset = flow === "reset-password";
  const verify = flow === "verify-email/confirm";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const token = new URLSearchParams(location.search).get("token");
    if (reset && values.get("password") !== values.get("repeat")) return setState("mismatch");
    setState("busy");
    try {
      const body = reset ? {token,newPassword:values.get("password")} :
        verify ? {token} : {email:values.get("email")};
      const res = await fetch("/api/auth/"+flow, {method:"POST", headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if (!res.ok) return setState(res.status === 429 ? "limited" : "failed");
      history.replaceState(null, "", location.pathname);
      setState("done");
    } catch { setState("failed"); }
  }
  if (state === "done") return <>
    <h1>{verify ? "Email confirmed" : reset ? "Password saved" : "Check your inbox"}</h1>
    <p role="status">{done}</p>
    <nav>{(verify || flow === "register") && <a href="/forgot-password">Set your password</a>}<a href="/login">Sign in</a></nav>
  </>;
  return <>
    <h1>{title}</h1><p>{description}</p>
    {state === "failed" && <p role="alert">Unable to continue. Check your details or request a fresh link.</p>}
    {state === "limited" && <p role="alert">Too many requests. Please wait before trying again.</p>}
    {state === "mismatch" && <p role="alert">Passwords do not match.</p>}
    <form onSubmit={submit} method="post">
      {reset ? <>
        <label>New password<input type="password" name="password" required autoComplete="new-password" minLength={16} maxLength={128} /></label>
        <label>Repeat password<input type="password" name="repeat" required autoComplete="new-password" minLength={16} maxLength={128} /></label>
      </> : !verify && <label>Email address<input type="email" name="email" required autoComplete="email" /></label>}
      <button disabled={state === "busy"}>{state === "busy" ? "Please wait…" : action}</button>
    </form>
    <nav><a href="/login">Sign in</a>{verify && <a href="/register">Request verification</a>}
      {reset && <a href="/forgot-password">Request a new link</a>}</nav>
  </>;
}
