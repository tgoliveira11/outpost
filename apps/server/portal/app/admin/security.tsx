"use client";
import { signOut } from "next-auth/react";
import { useState, type FormEvent } from "react";

export function Logout() {
  return <button onClick={() => signOut({callbackUrl:"/signed-out"})}>Sign out</button>;
}

export function Enroll() {
  const [setup,setSetup] = useState<{qrCodeDataUrl:string;manualSetupKey:string}>();
  const [codes,setCodes] = useState<string[]>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get("code");
    setBusy(true);
    setError(false);
    try {
      const response = await fetch("/api/account/2fa/setup/"+(setup ? "verify" : "start"), {
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(setup ? {code} : {})
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (setup) {
        if (!result.success || !Array.isArray(result.backupCodes) || !result.backupCodes.length) throw Error();
        setSetup(undefined);
        setCodes(result.backupCodes);
      } else {
        if (!result.qrCodeDataUrl?.startsWith("data:image/png;base64,") || !result.manualSetupKey) throw Error();
        setSetup({qrCodeDataUrl:result.qrCodeDataUrl,manualSetupKey:result.manualSetupKey});
      }
    } catch { setError(true); } finally { setBusy(false); }
  }

  if (codes) return <>
    <h1>Save your backup codes</h1>
    <p>Each code works once. Store them in a password manager before leaving. You will not see them again.</p>
    <ul>{codes.map((code,i) => <li key={i}>{code}</li>)}</ul>
    <p>Enrollment ended your first session. Sign in again with your authenticator.</p>
    <button onClick={() => location.replace("/login")}>I saved the codes · Sign in</button>
  </>;
  return <>
    <h1>Set up your authenticator</h1>
    <p>Access requires a second factor. Open your authenticator app and add a new account.</p>
    {setup && <>
      <img src={setup.qrCodeDataUrl} alt="Scan this QR code in your authenticator" width="220" height="220"/>
      <details><summary>Enter a setup key instead</summary><code>{setup.manualSetupKey}</code></details>
      <p>Keep this setup private. Enter the six-digit code from your authenticator.</p>
    </>}
    {error && <p role="alert">Setup could not be confirmed. Try again or sign in again.</p>}
    <form onSubmit={submit} method="post">
      {setup && <label>Authenticator code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>}
      <button disabled={busy}>{busy ? "Please wait…" : setup ? "Verify code" : "Show setup code"}</button>
    </form>
    <nav><Logout /></nav>
  </>;
}
