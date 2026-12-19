-- Optional bridge on the 021 baseline only. Run in a single transaction.
-- Reconcile the identical column definition before applying 026 later.
DO $$
BEGIN
 IF current_database()<>'outpost_server' OR current_user<>'neondb_owner'
   OR to_regprocedure('op.recover_policy()') IS NULL THEN RAISE EXCEPTION 'Invalid migration target'; END IF;
END $$;
SET LOCAL ROLE op_owner;
ALTER TABLE op.messages ADD COLUMN destination_domain_mac text
  CHECK (destination_domain_mac ~ '^[a-f0-9]{64}$');
RESET ROLE;
