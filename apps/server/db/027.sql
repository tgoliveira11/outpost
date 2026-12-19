-- One owner transaction after 024. No raw identifiers or payloads in output.
DO $check$
BEGIN
  IF current_database()<>'outpost_server' OR current_user<>'neondb_owner' THEN
    RAISE EXCEPTION 'Unexpected operations target';
  END IF;
END
$check$;
--> statement-breakpoint
SET LOCAL ROLE op_owner;
--> statement-breakpoint
CREATE FUNCTION op.operations_snapshot() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $operations$
DECLARE
  ns text := op.scope();
  observed timestamptz := statement_timestamp();
  metrics jsonb;
BEGIN
  IF ns IS NULL OR NOT EXISTS (SELECT FROM op.namespaces WHERE namespace_id=ns) THEN
    RAISE EXCEPTION 'Missing operations scope' USING ERRCODE='42501';
  END IF;
  -- op_owner can schedule across tenants. Every read must explicitly constrain ns.
  WITH scoped AS (
    SELECT state, lane, due_at, expires_at, terminal_at, lease_until, erased_at, hold_owner,
      CASE WHEN state='failed' THEN op.unresolved(id) ELSE false END AS ambiguous
    FROM op.messages WHERE namespace_id=ns
  )
  SELECT jsonb_build_object(
    'observedMs', floor(extract(epoch FROM observed)*1000)::bigint,
    'total', count(*),
    'queued', count(*) FILTER (WHERE state='queued'),
    'sending', count(*) FILTER (WHERE state='sending'),
    'sent', count(*) FILTER (WHERE state='sent'),
    'delivered', count(*) FILTER (WHERE state='delivered'),
    'failed', count(*) FILTER (WHERE state='failed'),
    'bounced', count(*) FILTER (WHERE state='bounced'),
    'complained', count(*) FILTER (WHERE state='complained'),
    'suppressed', count(*) FILTER (WHERE state='suppressed'),
    'expired', count(*) FILTER (WHERE state='expired'),
    'oldestDueSeconds', coalesce(floor(extract(epoch FROM observed-min(due_at)
      FILTER (WHERE state='queued' AND due_at<=observed))),0)::bigint,
    'authDueSeconds', coalesce(floor(extract(epoch FROM observed-min(due_at)
      FILTER (WHERE state='queued' AND lane='auth' AND due_at<=observed))),0)::bigint,
    'staleLeases', count(*) FILTER (WHERE state='sending' AND (lease_until IS NULL OR lease_until<=observed)),
    'criticalFailures', count(*) FILTER (WHERE state='failed' AND lane='auth' AND NOT ambiguous),
    'terminal15m', count(*) FILTER (WHERE terminal_at BETWEEN observed-interval '15 minutes' AND observed),
    'failed15m', count(*) FILTER (WHERE state='failed' AND NOT ambiguous
        AND terminal_at BETWEEN observed-interval '15 minutes' AND observed),
    'unresolved', count(*) FILTER (WHERE ambiguous),
    'overdueHolds', count(*) FILTER (WHERE ambiguous AND
        (terminal_at IS NULL OR terminal_at<observed-interval '5 minutes')),
    'purgeLag', count(*) FILTER (WHERE erased_at IS NULL AND hold_owner IS NULL AND NOT ambiguous
        AND terminal_at IS NOT NULL AND state NOT IN ('queued','sending')
        AND least(expires_at,terminal_at+CASE WHEN lane='auth' THEN interval '0' ELSE interval '168 hours' END)
            <observed-interval '24 hours'),
    'redacted', count(*) FILTER (WHERE erased_at IS NOT NULL),
    'attempts', (SELECT count(*) FROM op.attempts WHERE namespace_id=ns),
    'commands', (SELECT count(*) FROM op.commands WHERE namespace_id=ns),
    'suppressions', (SELECT count(*) FROM op.suppressions WHERE namespace_id=ns),
    'receipts', (SELECT count(*) FROM op.receipts WHERE namespace_id=ns)
  ) INTO metrics FROM scoped;
  RETURN metrics;
END
$operations$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION op.operations_snapshot() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION op.operations_snapshot() TO op_admin;
--> statement-breakpoint
RESET ROLE;
