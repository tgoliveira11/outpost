"use client";
import { useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";

export default function Complete() {
  const started = useRef(false);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    async function finish() {
      const response = await fetch("/api/auth/login/complete", {method:"POST"});
      if (!response.ok) throw Error();
      const {loginToken} = await response.json();
      if (!loginToken) throw Error();
      const result = await signIn("login-token", {loginToken, redirect:false, callbackUrl:"/admin"});
      if (!result?.ok || result.error) throw Error();
      location.replace("/admin");
    }
    finish().catch(() => setFailed(true));
  }, []);
  return failed ? <><h1>Sign-in expired</h1><nav><a href="/login">Sign in again</a></nav></> :
    <h1 role="status">Completing sign-in…</h1>;
}
