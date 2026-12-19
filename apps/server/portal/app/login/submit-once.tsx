"use client";
import {useEffect, useRef, useState, type ReactNode} from "react";

// One lock per page, including both authenticator and backup-code forms.
// Never store credentials, disable successful input controls or retry a POST.
export function SubmitOnce({children}:{children:ReactNode}) {
  const busy=useRef(false);
  const [pending,setPending]=useState(false);
  useEffect(()=>{
    function restore(){
      busy.current=false;
      setPending(false);
    }
    window.addEventListener("pageshow",restore);
    return ()=>window.removeEventListener("pageshow",restore);
  },[]);
  return <div aria-busy={pending} onSubmitCapture={event=>{
    if(busy.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    busy.current=true;
    setPending(true);
  }}>
    <div inert={pending}>{children}</div>
    {pending && <p role="status">Verifying your sign-in…</p>}
  </div>;
}
