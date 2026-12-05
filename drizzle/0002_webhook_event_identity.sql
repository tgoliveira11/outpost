ALTER TABLE "outpost_webhook_events" ADD COLUMN IF NOT EXISTS "provider_event_id" text;--> statement-breakpoint
ALTER TABLE "outpost_webhook_events" ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outpost_webhook_events" ADD COLUMN IF NOT EXISTS "disposition" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outpost_webhook_provider_event_id_idx" ON "outpost_webhook_events" USING btree ("provider","provider_event_id");