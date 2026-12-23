import {Credentials} from "./credentials";

export default async function Login({searchParams}: {
  searchParams: Promise<{error?:string;step?:string;manual?:string}>
}) {
  const params=await searchParams;
  const failed=params.error!==undefined;
  return <>
    <h1>Sign in</h1><p>Use the email address invited to manage this server.</p>
    {failed && <p role="alert">Sign-in failed. Check your credentials and email verification, then try again.</p>}
    <Credentials initialPasswordStep={params.step==="password"} failed={failed || params.manual==="1"} />
    <nav><a href="/register">Set up access</a><a href="/forgot-password">Forgot password?</a></nav>
  </>;
}
