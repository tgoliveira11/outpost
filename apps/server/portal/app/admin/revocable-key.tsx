"use client";

import { useId, useRef, useState } from "react";

type Props = { id: string; expiresAt: string; proof: string };

export function RevocableKey({ id, expiresAt, proof }: Props) {
  const label = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"ready" | "busy" | "revoked" | "unknown">("ready");

  async function confirm() {
    if (state !== "ready") return;
    setState("busy");
    dialog.current?.close();
    try {
      const response = await fetch("/api/control/revoke", {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        headers: { "Content-Type": "application/json", "X-Outpost-CSRF": proof },
        body: JSON.stringify({ id, confirmed: true }),
      });
      setState(response.status === 204 ? "revoked" : "unknown");
    } catch {
      setState("unknown");
    }
  }

  return <article style={{ marginBottom: 24 }}>
    <code>{id}</code>
    <p>Expires <time dateTime={expiresAt}>{new Date(expiresAt).toUTCString()}</time></p>
    <div role="status">
      {state === "revoked" && <p>Key revoked.</p>}
      {state === "busy" && <p>Revoking key…</p>}
      {state === "unknown" && <p>Revocation could not be confirmed. <a href="/admin">Reload the key list</a> before trying again.</p>}
    </div>
    {state === "ready" && <button type="button" onClick={() => dialog.current?.showModal()}
      aria-haspopup="dialog" aria-label={"Revoke key " + id}>Revoke key</button>}
    <dialog ref={dialog} aria-labelledby={label}
      style={{ margin:"auto", width:"min(92%, 400px)", border:"1px solid #96aca2", borderRadius:16, padding:24 }}>
      <h2 id={label}>Revoke this key?</h2>
      <code>{id}</code>
      <p>This permanently removes access for this key. The recorded reason is G2 validation.</p>
      <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
      <button type="button" style={{marginTop:12, background:"#922720"}} onClick={confirm}
        disabled={state !== "ready"}>Confirm revocation</button>
    </dialog>
  </article>;
}
