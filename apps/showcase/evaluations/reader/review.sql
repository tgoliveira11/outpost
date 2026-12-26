DO $$
DECLARE w regrole := 'outpost_showcase_writer'::regrole; review regclass := 'public.article_mcp_reviews'::regclass;
BEGIN
 IF current_database()<>'outpost_showcase' OR EXISTS (SELECT FROM pg_roles WHERE oid=w AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication)) OR EXISTS(SELECT FROM pg_auth_members WHERE member=w) THEN RAISE EXCEPTION 'Unexpected writer'; END IF;
 GRANT SELECT(post_id,state) ON public.article_mcp_reviews TO outpost_showcase_writer;
 IF has_table_privilege(w,review,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(w,review,'INSERT,UPDATE,REFERENCES') OR ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid=review AND attnum>0 AND NOT attisdropped AND has_column_privilege(w,review,attnum,'SELECT') ORDER BY attname)<>ARRAY['post_id','state'] OR EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND oid<>review AND relkind IN ('r','p','v','m') AND (has_any_column_privilege(w,oid,'SELECT,UPDATE,INSERT,REFERENCES') OR has_table_privilege(w,oid,'DELETE,TRIGGER,TRUNCATE'))) THEN RAISE EXCEPTION 'Unexpected access'; END IF;
END $$;
