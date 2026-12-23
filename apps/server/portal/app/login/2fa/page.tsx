import {getLoginTwoFactorInitialUsernameEmail} from "@tgoliveira/secure-auth/next";
import {secureAuth} from "@/lib/secure";
import {Otp} from "./otp";
import {SubmitOnce} from "../submit-once";
export default async function Factor({searchParams}: {searchParams: Promise<{error?:string}>}) {
  const email=await getLoginTwoFactorInitialUsernameEmail(secureAuth.getServices);
  const failed=(await searchParams).error!==undefined;
  return <>
    <h1>Verify your sign-in</h1><p>Enter the six-digit code from your authenticator or use one backup code.</p>
    {failed && <p role="alert">Verification failed. Try a fresh code.</p>}
    <SubmitOnce>
    <Otp email={email} failed={failed} />
    <details id="backup-factor"><summary>Use a backup code</summary>
      <form action="/api/auth/login/verify-2fa-form" method="post">
        <label>Backup code<input name="backupCode" autoComplete="off" required /></label>
        <button>Verify backup code</button>
      </form>
    </details>
    </SubmitOnce>
    <nav><a href="/login">Start over</a></nav>
  </>;
}
