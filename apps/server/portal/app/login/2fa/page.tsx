import {SubmitOnce} from "../submit-once";
export default async function Factor({searchParams}: {searchParams: Promise<{error?:string}>}) {
  return <>
    <h1>Verify your sign-in</h1><p>Enter the six-digit code from your authenticator or use one backup code.</p>
    {(await searchParams).error && <p role="alert">Verification failed. Try a fresh code.</p>}
    <SubmitOnce>
    <form action="/api/auth/login/verify-2fa-form" method="post">
      <label>Authenticator code<input name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required /></label>
      <button>Verify code</button>
    </form>
    <details><summary>Use a backup code</summary>
      <form action="/api/auth/login/verify-2fa-form" method="post">
        <label>Backup code<input name="backupCode" autoComplete="off" required /></label>
        <button>Verify backup code</button>
      </form>
    </details>
    </SubmitOnce>
    <nav><a href="/login">Start over</a></nav>
  </>;
}
