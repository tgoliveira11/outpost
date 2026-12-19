-- Keep authorization-only messages out of dispatch, even after a crash.
SET LOCAL ROLE op_owner;
--> statement-breakpoint
ALTER TABLE op.messages ADD CONSTRAINT no_policy_dispatch CHECK (
  (namespace_id <> 'outpost-g2-policy' AND lane <> 'policy-only') OR
  (namespace_id='outpost-g2-policy' AND lane='policy-only'
   AND purpose='service-vault-confirmation' AND state IN ('queued','sending','expired'))
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION op.due() RETURNS TABLE(namespace_id text,id text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $due$
  SELECT m.namespace_id,m.id FROM op.messages m
  WHERE m.lane <> 'policy-only' AND ((m.state='queued' AND m.due_at<=now())
    OR (m.state='sending' AND m.lease_until<=now()))
$due$;
--> statement-breakpoint
RESET ROLE;
