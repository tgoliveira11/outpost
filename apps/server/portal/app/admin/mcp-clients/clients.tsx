"use client";

import { useEffect, useState } from "react";
import { scopes } from "./scopes";

type Inventory = {
  projects: { grantId: string; applicationId: string; environment: string; namespace: string }[];
  clients: { id: string; grantId: string; label: string; scopes: string[]; expiresAt: string }[];
};

async function request(proof: string, body: object): Promise<Inventory & { secret?: string }> {
  const response = await fetch("/api/control/mcp-clients", {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", "X-Outpost-CSRF": proof },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}

export function Clients({ proof }: { proof: string }) {
  const [inventory, setInventory] = useState<Inventory>();
  const [secret, setSecret] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    request(proof, { action: "list" }).then(
      result => { if (live) setInventory(result); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [proof]);

  useEffect(() => {
    if (!secret) return;
    const clear = () => setSecret(undefined);
    const timer = window.setTimeout(clear, 60000);
    window.addEventListener("pagehide", clear);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", clear);
    };
  }, [secret]);

  async function change(input: { action: "create"; grantId: string; label: string; scopes: string[] }
    | { action: "revoke"; id: string }, question: string) {
    if (busy || !window.confirm(question)) return;
    setBusy(true);
    try {
      const { projects, clients, secret } = await request(proof, { ...input, confirmed: true });
      if (input.action === "create" && !secret) throw Error("Unconfirmed");
      setInventory({ projects, clients });
      setSecret(secret);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (failed) return <p role="alert">Could not confirm the result. <a href="/admin/mcp-clients">Reload</a> and check existing clients before retrying.</p>;
  if (!inventory) return <p>Loading clients…</p>;
  if (secret) return <>
    <h2>Client credential</h2>
    <p>Save this in the client’s secret manager now. It disappears after one minute and cannot be shown again.</p>
    <code>{secret}</code>
    <button onClick={() => setSecret(undefined)}>Dismiss credential</button>
  </>;

  const { projects, clients } = inventory;
  const name = (p: Inventory["projects"][number]) =>
    [p.applicationId, p.environment, p.namespace, p.grantId].join(" · ");
  return <div className="mcp">
    <h2>Create a client</h2>
    {!projects.length ? <p>No eligible project grants.</p> :
      <form onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const grantId = String(data.get("grantId"));
        const label = String(data.get("label"));
        const selected = data.getAll("scope").map(String);
        if (!selected.length) return window.alert("Choose at least one scope.");
        const project = projects.find(p => p.grantId === grantId);
        if (project) void change({ action: "create", grantId, label, scopes: selected },
          "Issue a credential for " + label + " on " + name(project) + " with " + selected.join(", ") + "?");
      }}>
        <label>Project grant
          <select required name="grantId" defaultValue="">
            <option value="" disabled>Select a project</option>
            {projects.map(p => <option value={p.grantId} key={p.grantId}>{name(p)}</option>)}
          </select>
        </label>
        <label>Client name
          <input required name="label" maxLength={48} pattern="[A-Za-z0-9_\-]{1,48}" autoComplete="off" />
          Use letters, numbers, underscores and hyphens.
        </label>
        <fieldset><legend>Scopes</legend>
          {scopes.map(scope => <label key={scope}><input type="checkbox" name="scope" value={scope} /> {scope}</label>)}
        </fieldset>
        <small>Credentials expire within 30 days or when the project grant expires, whichever comes first.</small>
        <button disabled={busy}>Create client</button>
      </form>}
    <h2>Clients</h2>
    {!clients.length && <p>No clients found.</p>}
    {clients.map(client => {
      const project = projects.find(p => p.grantId === client.grantId);
      return <details key={client.id}>
        <summary>{client.label} · {client.id}</summary>
        <p>{project ? name(project) : client.grantId}</p>
        <p>{client.scopes.join(", ")}</p>
        <p>Expires {new Date(client.expiresAt).toUTCString()}</p>
        <button disabled={busy} onClick={() => void change({ action: "revoke", id: client.id },
          "Revoke " + client.label + " (" + client.id + ")?")}>Revoke client</button>
      </details>;
    })}
  </div>;
}
