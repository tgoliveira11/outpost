-- Apply once after publisher.sql on the PostForge database only.
-- The embedded adapter shares the protected application's connection.
DO $guard$
BEGIN
  IF current_database() <> 'outpost_showcase' THEN
    RAISE EXCEPTION 'Expected outpost_showcase';
  END IF;
END
$guard$;
--> statement-breakpoint
-- Enqueue, deduplication, conditional worker updates and retention redaction.
GRANT SELECT, INSERT, UPDATE (state, attempts, next_attempt_at, provider_message_id,
  last_error, updated_at, recipient_sealed, body_sealed)
ON public.outpost_outbox TO outpost_showcase_publisher;
--> statement-breakpoint
GRANT SELECT (recipient_hmac) ON public.outpost_suppressions TO outpost_showcase_publisher;
--> statement-breakpoint
-- Embedded 2.1.1 appends audit events with RETURNING. The scheduled worker
-- purges old audit and webhook rows under the default retention policy.
ALTER TABLE public.outpost_audit_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY publisher_mail_audit_read ON public.outpost_audit_events
FOR SELECT TO outpost_showcase_publisher USING (true);
--> statement-breakpoint
CREATE POLICY publisher_mail_audit_append ON public.outpost_audit_events
FOR INSERT TO outpost_showcase_publisher WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY publisher_mail_audit_expiry ON public.outpost_audit_events
FOR DELETE TO outpost_showcase_publisher USING (at < statement_timestamp() - interval '8760 hours');
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.outpost_audit_events TO outpost_showcase_publisher;
--> statement-breakpoint
ALTER TABLE public.outpost_webhook_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY publisher_mail_webhook_expiry_read ON public.outpost_webhook_events
FOR SELECT TO outpost_showcase_publisher USING (received_at < statement_timestamp() - interval '720 hours');
--> statement-breakpoint
CREATE POLICY publisher_mail_webhook_expiry_delete ON public.outpost_webhook_events
FOR DELETE TO outpost_showcase_publisher USING (received_at < statement_timestamp() - interval '720 hours');
--> statement-breakpoint
GRANT SELECT (id, received_at), DELETE ON public.outpost_webhook_events TO outpost_showcase_publisher;
