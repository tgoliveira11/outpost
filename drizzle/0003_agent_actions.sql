CREATE TABLE "outpost_agent_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"canonical_key" text,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"reference" text NOT NULL,
	"occurrence_id" text,
	"channel" text,
	"state" text NOT NULL,
	"message_id" uuid,
	"inbox_message_id" uuid,
	"attempt_fence" integer DEFAULT 0 NOT NULL,
	"first_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outpost_inbox_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"recipient_ref" text NOT NULL,
	"action_id" uuid NOT NULL,
	"body_sealed" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "outpost_agent_actions_canonical_key_uq" ON "outpost_agent_actions" USING btree ("canonical_key");--> statement-breakpoint
CREATE INDEX "outpost_agent_actions_tenant_actor_idx" ON "outpost_agent_actions" USING btree ("tenant_id","actor_id");--> statement-breakpoint
CREATE INDEX "outpost_inbox_tenant_recipient_idx" ON "outpost_inbox_messages" USING btree ("tenant_id","recipient_ref","created_at");--> statement-breakpoint
CREATE INDEX "outpost_inbox_expires_idx" ON "outpost_inbox_messages" USING btree ("expires_at");