"use client";

import { useState, useEffect, useCallback, type ReactNode } from "react";
import Link from "next/link";
import { PageShell } from "../../layouts/page-shell.js";
import { Button } from "../../primitives/button.js";
import { Alert } from "../../primitives/alert.js";
import { Badge } from "../../primitives/badge.js";
import { Card, CardHeader, CardTitle, CardDescription } from "../../primitives/card.js";
import { PageHeader } from "../../primitives/page-header.js";
import { LoadingState } from "../../primitives/loading-state.js";
import { Input } from "../../primitives/input.js";
import { useUiPaths } from "../use-page-ui.js";

export type ConfigKey = {
  key: string;
  source: "admin" | "env" | "default";
  value: unknown;
  secret?: boolean;
};

type AdminConfigPageProps = {
  apiBase?: string;
};

export type AdminConfigLoadState =
  | { status: "pending" }
  | { status: "ready"; configKeys: ConfigKey[] }
  | { status: "error"; message: string };

type AdminConfigLoadBoundaryProps = {
  state: AdminConfigLoadState;
  onRetry: () => void;
  children: (configKeys: ConfigKey[]) => ReactNode;
};

export function AdminConfigLoadBoundary({ state, onRetry, children }: AdminConfigLoadBoundaryProps) {
  if (state.status === "pending") {
    return <LoadingState label="Loading config" />;
  }

  if (state.status === "error") {
    return (
      <Alert variant="danger">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{state.message}</span>
          <Button variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        </div>
      </Alert>
    );
  }

  return children(state.configKeys);
}

function sourceBadge(source: ConfigKey["source"]) {
  if (source === "admin") return <Badge variant="info">admin</Badge>;
  if (source === "env") return <Badge variant="default">env</Badge>;
  return <Badge variant="muted">default</Badge>;
}

function valueDisplay(value: unknown, secret?: boolean): string {
  if (value === undefined || value === null) return "—";
  if (secret && typeof value === "string") return value;
  return String(value);
}

export function AdminConfigPage({ apiBase = "/api/outpost" }: AdminConfigPageProps) {
  const resolved = useUiPaths();
  const [loadState, setLoadState] = useState<AdminConfigLoadState>({ status: "pending" });
  const [actionError, setActionError] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadState({ status: "pending" });
    setActionError("");
    try {
      const res = await fetch(`${apiBase}/admin/config`);
      if (!res.ok) throw new Error("Failed to load");
      const data = await res.json();
      setLoadState({
        status: "ready",
        configKeys: Array.isArray(data.keys) ? data.keys : [],
      });
    } catch {
      setLoadState({ status: "error", message: "Failed to load configuration." });
    }
  }, [apiBase]);

  useEffect(() => {
    void load();
  }, [load]);

  function startEdit(ck: ConfigKey) {
    setEditingKey(ck.key);
    setEditValue(ck.secret ? "" : valueDisplay(ck.value));
  }

  function parseEditValue(raw: string): unknown {
    if (raw === "true") return true;
    if (raw === "false") return false;
    const n = Number(raw);
    if (!Number.isNaN(n) && raw.trim() !== "") return n;
    return raw;
  }

  async function saveEdit(key: string) {
    setSaving(true);
    setActionError("");
    try {
      const res = await fetch(`${apiBase}/admin/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value: parseEditValue(editValue) }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Save failed");
      }
      setEditingKey(null);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  }

  async function resetOverride(key: string) {
    setSaving(true);
    setActionError("");
    try {
      const res = await fetch(`${apiBase}/admin/config`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Reset failed");
      }
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to reset override.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageShell width="wide">
      <div className="mb-4 text-sm text-[var(--muted)]">
        <Link href={resolved.adminPanel} className="hover:underline">
          Admin
        </Link>
        <span className="mx-2">/</span>
        <span className="text-[var(--foreground)]">Configuration</span>
      </div>

      <PageHeader
        title="Configuration"
        description="Non-secret overrides are listed ahead of env.local. Secret keys are masked. A new secret value is refused. An older stored secret stays listed until it is deleted."
        action={
          <Button variant="secondary" onClick={load} disabled={loadState.status === "pending"}>
            {loadState.status === "pending" ? "Loading…" : "Refresh"}
          </Button>
        }
      />

      {actionError && (
        <Alert variant="danger" className="mb-4">
          {actionError}
        </Alert>
      )}

      <AdminConfigLoadBoundary state={loadState} onRetry={load}>
        {(configKeys) => (
          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle>Vault & environment settings</CardTitle>
              <CardDescription>
                Keys mirror `.env.example` and `createOutpost` options. Non-secret overrides persist in the database. A secret key is refused.
              </CardDescription>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--card-muted)]">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Key</th>
                    <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Source</th>
                    <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Value</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {configKeys.map((ck) => (
                    <tr key={ck.key} className="hover:bg-[var(--card-muted)]">
                      <td className="px-4 py-3 font-mono text-xs">{ck.key}</td>
                      <td className="px-4 py-3">{sourceBadge(ck.source)}</td>
                      <td className="px-4 py-3">
                        {editingKey === ck.key ? (
                          <Input
                            className="h-7 text-xs"
                            type={ck.secret ? "password" : "text"}
                            placeholder={ck.secret ? "Enter new value" : undefined}
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveEdit(ck.key);
                              if (e.key === "Escape") setEditingKey(null);
                            }}
                            autoFocus
                          />
                        ) : (
                          <span className="font-mono text-xs">{valueDisplay(ck.value, ck.secret)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {editingKey === ck.key ? (
                            <>
                              <Button
                                variant="primary"
                                className="text-xs"
                                disabled={saving}
                                onClick={() => saveEdit(ck.key)}
                              >
                                {saving ? "Saving…" : "Save"}
                              </Button>
                              <Button
                                variant="secondary"
                                className="text-xs"
                                onClick={() => setEditingKey(null)}
                              >
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button variant="secondary" className="text-xs" onClick={() => startEdit(ck)}>
                                Edit
                              </Button>
                              {ck.source === "admin" && (
                                <Button
                                  variant="danger"
                                  className="text-xs"
                                  disabled={saving}
                                  onClick={() => resetOverride(ck.key)}
                                >
                                  Reset
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </AdminConfigLoadBoundary>
    </PageShell>
  );
}
