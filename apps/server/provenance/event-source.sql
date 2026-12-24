-- Fragment inserted into live-source.sql only for the multi-purpose application.
IF channel='alert' THEN
 IF kind='lending' THEN
  PERFORM FROM public.alert_email_targets WHERE binding_id=ref::uuid AND lower(email)=address FOR SHARE;
 ELSIF kind='lp' THEN
  PERFORM FROM public.lp_alert_email_targets WHERE binding_id=ref::uuid AND lower(email)=address FOR SHARE;
 ELSE RETURN false; END IF;
 RETURN FOUND;
END IF;
IF kind IN ('waitlist_admin_notice','external_provider_limit','rpc_incident_v2') AND
 NOT (encode(sha256(convert_to(address,'UTF8')),'hex')=ANY(ARRAY[__ADMIN_DIGESTS__]::text[])) THEN RETURN false; END IF;
IF channel='waitlist' AND kind IN ('waitlist_pending','waitlist_admin_notice','waitlist_approval') THEN
 PERFORM FROM public.account_waitlist_queue q JOIN public.users u ON u.id=q.user_id
 WHERE q.user_id=ref::uuid AND u.status IN ('active','pending')
 AND (kind='waitlist_admin_notice' OR lower(u.email)=address)
 AND ((kind='waitlist_approval' AND q.queue_status='approved') OR
      (kind<>'waitlist_approval' AND q.queue_status='waiting')) FOR SHARE OF q,u;
 RETURN FOUND;
END IF;
IF channel='emergency' AND kind='vault_emergency_exit_verification' THEN
 PERFORM FROM public.vault_records WHERE deleted_at IS NULL AND lower(emergency_exit_email)=address
 AND emergency_exit_email_otp_hash IS NOT NULL AND emergency_exit_email_otp_attempts<5
 AND emergency_exit_email_otp_expires_at>clock_timestamp()+interval '10 seconds'
 AND encode(sha256(convert_to(emergency_exit_email_otp_nonce,'UTF8')),'hex')=ref FOR SHARE;
 RETURN FOUND;
END IF;
IF channel='incident' AND kind='external_provider_limit' THEN
 PERFORM FROM public.external_provider_incidents WHERE status='open' AND last_notified_at IS NOT NULL
 AND encode(sha256(convert_to(incident_key,'UTF8')),'hex')=ref FOR SHARE;
 RETURN FOUND;
END IF;

-- The producer revokes this occurrence before resolving the incident.
IF channel='incident' AND kind='rpc_incident_v2' AND length(ref)=64 AND ref !~ '[^a-f0-9]' THEN
 PERFORM FROM public.rpc_notice_authorizations a
 WHERE a.occurrence_ref=ref AND a.revoked_at IS NULL
 AND a.incident_key<>'' AND a.issued_at<=clock_timestamp()
 AND a.expires_at<=a.issued_at+interval '24 hours'
 AND a.expires_at>clock_timestamp()+interval '25 seconds' FOR SHARE OF a;
 RETURN FOUND;
END IF;
