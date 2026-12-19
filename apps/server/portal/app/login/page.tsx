import {SubmitOnce} from "./submit-once";
export default async function Login({searchParams}: {searchParams: Promise<{error?:string}>}) {
  return <>
    <h1>Sign in</h1><p>Use the email address invited to manage this server.</p>
    {(await searchParams).error && <p role="alert">Sign-in failed. Check your credentials and email verification, then try again.</p>}
    <SubmitOnce>
    <form action="/api/auth/login/start-form" method="post">
      <label>Email address<input type="email" name="email" required autoComplete="username" /></label>
      <label>Password<input type="password" name="password" required autoComplete="current-password" maxLength={128} /></label>
      <button>Sign in</button>
    </form>
    </SubmitOnce>
    <nav><a href="/register">Set up access</a><a href="/forgot-password">Forgot password?</a></nav>
  </>;
}
