"use client";

import { useState } from "react";
import { startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

type Status = { enrolled: number; authorized: boolean; delivery: false };
type Action = "enroll" | "add" | "authorize" | "revoke";
type Challenge = {
  ceremonyId: string;
  options: PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON;
};
const labels = {
  enroll: "Register first passkey", add: "Add a backup passkey",
  authorize: "Authorize Outpost Worker", revoke: "Revoke worker access",
};

export function ServiceVault({ initial, proof }: { initial: Status | null; proof: string }) {
  const [status, setStatus] = useState(initial);
  const [pending, setPending] = useState<{ action: Action; challenge: Challenge } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function submit(action: Action, step?: Challenge) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = step && ("user" in step.options
        ? await startRegistration({ optionsJSON: step.options })
        : await startAuthentication({ optionsJSON: step.options }));
      const res = await fetch("/api/control/vault", {
        method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Outpost-CSRF": proof },
        body: JSON.stringify(step
          ? { action, phase: "finish", ceremonyId: step.ceremonyId, response }
          : { action, phase: "begin" }),
      });
      if (!res.ok) throw Error("Unavailable");
      const next: Status | Challenge = await res.json();
      if ("options" in next) {
        setPending({ action, challenge: next });
      } else {
        setPending(null);
        setStatus(next);
        setNotice("Service Vault updated.");
      }
    } catch {
      setPending(null);
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  return <article style={{ marginBottom: 28 }}>
    <h2>Service Vault</h2>
    {!status ? <p role="alert">Vault status unavailable. <a href="/admin">Reload</a> before continuing.</p> : <>
      <dl>
        <dt>Owner passkeys</dt><dd>{status.enrolled}</dd>
        <dt>Worker access</dt><dd>{status.authorized ? "Authorized" : "Blocked"}</dd>
      </dl>
      <p>Showcase delivery also requires a valid per-message decision. Worker authorization alone cannot enable delivery.</p>
      <div style={{ display: "grid", gap: 10 }} aria-busy={busy}>
        {pending ? <>
          <strong>{labels[pending.action]}</strong>
          <p role="status">{"user" in pending.challenge.options
            ? "Create a passkey for the Service Vault on this device or a security key."
            : "Verify an existing owner passkey to confirm this action."}</p>
          <button disabled={busy} onClick={() => submit(pending.action, pending.challenge)}>
            {"user" in pending.challenge.options ? "Create passkey" : "Verify passkey"}
          </button>
          <button disabled={busy} onClick={() => setPending(null)}>Cancel</button>
        </> : status.enrolled === 0
          ? <button disabled={busy} onClick={() => submit("enroll")}>{labels.enroll}</button>
          : <>
            <button disabled={busy} onClick={() => submit("add")}>{labels.add}</button>
            {status.authorized
              ? <button disabled={busy} onClick={() => submit("revoke")}>{labels.revoke}</button>
              : <button disabled={busy} onClick={() => submit("authorize")}>{labels.authorize}</button>}
          </>}
      </div>
      <p role="status">{busy ? "Contacting the Service Vault…" : notice}</p>
    </>}
  </article>;
}
