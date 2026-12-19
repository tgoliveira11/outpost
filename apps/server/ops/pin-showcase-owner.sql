-- Apply in the same transaction as 037. Bind only the existing verified owner.
DO $$
BEGIN
 INSERT INTO outpost_control_plane.showcase_authority(owner_id,service_id,revision)
 SELECT u.id,s.service_id,s.revision FROM public.users u
 JOIN public.user_two_factor_settings f ON f.user_id=u.id
 CROSS JOIN outpost_identity.services s
 WHERE u.email=current_setting('outpost.deployment_owner') AND u.status='active'
   AND u.email_verified_at IS NOT NULL AND f.enabled AND f.secret_encrypted IS NOT NULL
   AND s.enabled AND s.namespace_id='outpost-showcase' AND s.application_id='outpost-showcase'
   AND s.tenant_id='tgoliveira11' AND s.environment='production' AND s.audience='outpost-showcase-mail';
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing owner or application'; END IF;
END $$;
