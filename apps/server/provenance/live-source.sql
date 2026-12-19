-- Substitute __PROJECT__ and __READER__ from the trusted provisioning manifest.
-- The caller installs this in a single owner transaction, never as the source login.
CREATE FUNCTION outpost_check.eligible(ns text,address text,channel text,kind text,ref text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF ns IS DISTINCT FROM '__PROJECT__' OR address IS NULL OR address='' OR lower(address)<>address THEN RETURN false; END IF;
 IF channel='account' THEN
  IF kind='notice' AND ref='' THEN
   PERFORM FROM public.users u WHERE lower(u.email)=address AND u.status='active'
    AND u.email_verified_at IS NOT NULL FOR SHARE;
  ELSIF kind='link' AND ref ~ '^[a-f0-9]{64}$' THEN
   PERFORM FROM public.users u JOIN public.account_tokens t ON t.user_id=u.id
    WHERE lower(u.email)=address AND lower(t.email)=address AND t.token_hash=ref
    AND t.expires_at>clock_timestamp()+interval '10 seconds' AND t.consumed_at IS NULL
    AND ((t.type='email_verification' AND u.status IN ('active','pending') AND u.email_verified_at IS NULL)
     OR (t.type IN ('password_reset','magic_link') AND u.status='active'))
    FOR SHARE OF u,t;
  ELSE RETURN false; END IF;
  RETURN FOUND;
 END IF;
 -- __EXTRA__
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION outpost_check.eligible(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outpost_check.eligible(text,text,text,text,text) TO __READER__;
