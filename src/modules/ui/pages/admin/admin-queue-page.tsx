"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { PageShell } from "../../layouts/page-shell.js";
import { Button } from "../../primitives/button.js";
import { Alert } from "../../primitives/alert.js";
import { Badge } from "../../primitives/badge.js";
import { Card, CardHeader, CardTitle, CardDescription } from "../../primitives/card.js";
import { PageHeader } from "../../primitives/page-header.js";
import { LoadingState } from "../../primitives/loading-state.js";
import { EmptyState } from "../../primitives/empty-state.js";
import { useUiPaths } from "../use-page-ui.js";

type MessageRow = {
  id: string;
  state: string;
  subject: string;
  provider: string;
  attempts: number;
  nextAttemptAt: string;
  createdAt: string;
  lastError: string | null;
};

type QueueResponse = {
  queued: MessageRow[];
  sending: MessageRow[];
  failed: MessageRow[];
  counts: Record<string, number>;
};

type ConfigKey = {
  key: string;
  source: "admin" | "env" | "default";
  value: unknown;
};

type AuditEventRow = {
  id: string;
  eventType: string;
  actor: string;
  detail: Record<string, unknown> | null;
  at: string;
};

type AdminQueuePageProps = {
  apiBase?: string;
};

const PIPELINE_CONFIG_KEYS = [
  "domainValidation.syntax",
  "domainValidation.mx",
  "sanitize.maxSubjectBytes",
  "sanitize.maxBodyBytes",
  "sanitize.maxRecipientBytes",
  "sanitize.maxHeaderValueBytes",
] as const;

function stateBadge(state: string) {
  if (state === "queued") return <Badge variant="info">queued</Badge>;
  if (state === "sending") return <Badge variant="warning">sending</Badge>;
  if (state === "failed") return <Badge variant="danger">failed</Badge>;
  return <Badge variant="muted">{state}</Badge>;
}

function formatDate(d?: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleString();
}

function formatBytes(n: unknown): string {
  if (typeof n !== "number" || Number.isNaN(n)) return String(n ?? "—");
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)} KB`;
  return `${n} B`;
}

function configLabel(key: string): string {
  const labels: Record<string, string> = {
    "domainValidation.syntax": "Email syntax check",
    "domainValidation.mx": "MX record check (dispatch)",
    "sanitize.maxSubjectBytes": "Max subject size",
    "sanitize.maxBodyBytes": "Max body size",
    "sanitize.maxRecipientBytes": "Max recipient size",
    "sanitize.maxHeaderValueBytes": "Max header value size",
  };
  return labels[key] ?? key;
}

function PipelineConfigCard({
  apiBase,
  configPath,
}: {
  apiBase: string;
  configPath: string;
}) {
  const [keys, setKeys] = useState<ConfigKey[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError("");
      try {
        const res = await fetch(`${apiBase}/admin/config`);
        if (!res.ok) throw new Error("Failed to load");
        const data = await res.json();
        if (!cancelled) setKeys(data.keys ?? []);
      } catch {
        if (!cancelled) setError("Could not load pipeline settings.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase]);

  const pipeline = PIPELINE_CONFIG_KEYS.map((key) => {
    const row = keys.find((k) => k.key === key);
    return { key, source: row?.source ?? "default", value: row?.value };
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Outbound pipeline (effective config)</CardTitle>
        <CardDescription>
          Sanitization runs at enqueue and again before dispatch. Domain syntax is checked at
          enqueue; MX (when enabled) runs in the send worker.{" "}
          <Link href={configPath} className="underline hover:text-[var(--foreground)]">
            Edit in Config
          </Link>
        </CardDescription>
      </CardHeader>
      {error ? (
        <div className="px-6 pb-6">
          <Alert variant="danger">{error}</Alert>
        </div>
      ) : isLoading ? (
        <div className="px-6 pb-6">
          <LoadingState label="Loading pipeline settings" />
        </div>
      ) : (
        <div className="overflow-x-auto px-6 pb-6">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-left text-[var(--muted)]">
              <tr>
                <th className="pb-2 font-medium">Check / limit</th>
                <th className="pb-2 font-medium">Effective value</th>
                <th className="pb-2 font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {pipeline.map((row) => (
                <tr key={row.key}>
                  <td className="py-2 pr-4">{configLabel(row.key)}</td>
                  <td className="py-2 pr-4 font-mono text-xs">
                    {row.key.startsWith("domainValidation.")
                      ? row.value === true
                        ? "enabled"
                        : row.value === false
                          ? "disabled"
                          : String(row.value ?? "—")
                      : row.key.startsWith("sanitize.")
                        ? formatBytes(row.value)
                        : String(row.value ?? "—")}
                  </td>
                  <td className="py-2">
                    {row.source === "admin" ? (
                      <Badge variant="info">admin</Badge>
                    ) : row.source === "env" ? (
                      <Badge variant="default">env</Badge>
                    ) : (
                      <Badge variant="muted">default</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function AuditTrailPanel({
  apiBase,
  messageId,
  subject,
  onClose,
}: {
  apiBase: string;
  messageId: string;
  subject: string;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError("");
      try {
        const res = await fetch(
          `${apiBase}/admin/audit?messageId=${encodeURIComponent(messageId)}`,
        );
        if (!res.ok) throw new Error("Failed to load");
        const data = await res.json();
        if (!cancelled) setEvents(data.events ?? []);
      } catch {
        if (!cancelled) setError("Failed to load audit trail.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, messageId]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-trail-title"
    >
      <Card className="max-h-[85vh] w-full max-w-lg overflow-hidden shadow-lg">
        <CardHeader>
          <CardTitle id="audit-trail-title">Audit trail</CardTitle>
          <CardDescription>
            <span className="font-medium text-[var(--foreground)]">{subject}</span>
            <span className="mt-1 block font-mono text-xs">{messageId}</span>
          </CardDescription>
        </CardHeader>
        <div className="max-h-[50vh] overflow-y-auto px-6 pb-4">
          {isLoading ? (
            <LoadingState label="Loading audit events" />
          ) : error ? (
            <Alert variant="danger">{error}</Alert>
          ) : events.length === 0 ? (
            <EmptyState title="No events" description="No audit entries for this message yet." />
          ) : (
            <ol className="space-y-3 border-l border-[var(--border)] pl-4">
              {events.map((ev) => (
                <li key={ev.id} className="relative text-sm">
                  <span className="absolute -left-[calc(0.5rem+5px)] top-1.5 h-2 w-2 rounded-full bg-[var(--border)]" />
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="default">{ev.eventType}</Badge>
                    <span className="text-xs text-[var(--muted)]">{formatDate(ev.at)}</span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted)]">actor: {ev.actor}</p>
                  {ev.detail && Object.keys(ev.detail).length > 0 && (
                    <pre className="mt-1 overflow-x-auto rounded bg-[var(--card-muted)] p-2 font-mono text-xs">
                      {JSON.stringify(ev.detail, null, 2)}
                    </pre>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="flex justify-end border-t border-[var(--border)] px-6 py-4">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </Card>
    </div>
  );
}

function MessageTable({
  title,
  description,
  rows,
  onViewAudit,
}: {
  title: string;
  description: string;
  rows: MessageRow[];
  onViewAudit: (row: MessageRow) => void;
}) {
  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {rows.length === 0 ? (
        <div className="px-6 pb-6">
          <EmptyState title="No messages" description="Nothing in this bucket right now." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--card-muted)]">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">State</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Subject</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Provider</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Attempts</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Last error</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Next attempt</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Created</th>
                <th className="px-4 py-2 text-left font-medium text-[var(--muted)]">Audit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-[var(--card-muted)]">
                  <td className="px-4 py-3">{stateBadge(row.state)}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{row.subject}</div>
                    <div className="font-mono text-xs text-[var(--muted)]">{row.id}</div>
                  </td>
                  <td className="px-4 py-3">{row.provider}</td>
                  <td className="px-4 py-3">{row.attempts}</td>
                  <td className="max-w-[200px] px-4 py-3">
                    {row.lastError ? (
                      <span
                        className="line-clamp-2 text-xs text-[var(--danger)]"
                        title={row.lastError}
                      >
                        {row.lastError}
                      </span>
                    ) : (
                      <span className="text-[var(--muted)]">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[var(--muted)]">{formatDate(row.nextAttemptAt)}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{formatDate(row.createdAt)}</td>
                  <td className="px-4 py-3">
                    <Button variant="secondary" onClick={() => onViewAudit(row)}>
                      View
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function AdminQueuePage({ apiBase = "/api/outpost" }: AdminQueuePageProps) {
  const resolved = useUiPaths();
  const configPath = `${resolved.adminPanel}/config`;
  const [data, setData] = useState<QueueResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRunningWorker, setIsRunningWorker] = useState(false);
  const [error, setError] = useState("");
  const [workerResult, setWorkerResult] = useState("");
  const [auditMessage, setAuditMessage] = useState<MessageRow | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/admin/queue`);
      if (!res.ok) throw new Error("Failed to load");
      setData(await res.json());
    } catch {
      setError("Failed to load the email queue. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runWorker() {
    setIsRunningWorker(true);
    setError("");
    setWorkerResult("");
    try {
      const res = await fetch(`${apiBase}/admin/worker/send`, { method: "POST" });
      if (!res.ok) throw new Error("Worker run failed");
      const report = await res.json();
      setWorkerResult(`Worker finished: claimed ${report.claimed ?? 0} message(s).`);
      await load();
    } catch {
      setError("Failed to run the send worker. Please try again.");
    } finally {
      setIsRunningWorker(false);
    }
  }

  return (
    <PageShell width="wide">
      <div className="mb-4 text-sm text-[var(--muted)]">
        <Link href={resolved.adminPanel} className="hover:underline">
          Admin
        </Link>
        <span className="mx-2">/</span>
        <span className="text-[var(--foreground)]">Email Queue</span>
      </div>

      <PageHeader
        title="Email Queue"
        description="Messages waiting to be sent. Run the send worker to process the next batch."
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={load} disabled={isLoading}>
              {isLoading ? "Loading…" : "Refresh"}
            </Button>
            <Button variant="primary" onClick={runWorker} disabled={isRunningWorker}>
              {isRunningWorker ? "Running…" : "Run send worker"}
            </Button>
          </div>
        }
      />

      {error && (
        <Alert variant="danger" className="mb-4">
          {error}
        </Alert>
      )}
      {workerResult && (
        <Alert variant="success" className="mb-4">
          {workerResult}
        </Alert>
      )}

      <div className="mb-6">
        <PipelineConfigCard apiBase={apiBase} configPath={configPath} />
      </div>

      {isLoading ? (
        <LoadingState label="Loading queue" />
      ) : data ? (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card muted>
              <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Queued</p>
              <p className="mt-1 text-2xl font-semibold">{data.counts.queued ?? 0}</p>
            </Card>
            <Card muted>
              <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Sending</p>
              <p className="mt-1 text-2xl font-semibold">{data.counts.sending ?? 0}</p>
            </Card>
            <Card muted>
              <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Failed (DLQ)</p>
              <p className="mt-1 text-2xl font-semibold">{data.counts.failed ?? 0}</p>
            </Card>
          </div>

          <MessageTable
            title="Queued"
            description="Persisted and waiting for the send worker."
            rows={data.queued}
            onViewAudit={setAuditMessage}
          />
          <MessageTable
            title="Sending"
            description="Claimed by a worker; will be reclaimed if the lease expires."
            rows={data.sending}
            onViewAudit={setAuditMessage}
          />
          <MessageTable
            title="Failed"
            description="Dead-lettered after retries exhausted. Last error often reflects sanitization, domain, or provider failure."
            rows={data.failed}
            onViewAudit={setAuditMessage}
          />
        </div>
      ) : null}

      {auditMessage && (
        <AuditTrailPanel
          apiBase={apiBase}
          messageId={auditMessage.id}
          subject={auditMessage.subject}
          onClose={() => setAuditMessage(null)}
        />
      )}
    </PageShell>
  );
}
