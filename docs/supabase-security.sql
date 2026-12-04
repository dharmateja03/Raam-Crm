-- The migration installer applies these protections automatically.
-- This reference can also be reapplied in the Supabase SQL editor.
-- Ledger data is available only through authenticated Next.js server operations.
-- Direct server connections using the database owner continue to work.
DO $$
DECLARE
  table_name text;
  role_name text;
  sequence_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'app_user', 'site', 'party', 'cost_head', 'account', 'txn',
    'obligation', 'import_run', 'ca_batch', 'app_setting', 'audit_log'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    sequence_name := pg_get_serial_sequence('public.' || table_name, 'id');
    IF sequence_name IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', sequence_name);
    END IF;
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', table_name, role_name);
        IF sequence_name IS NOT NULL THEN
          EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', sequence_name, role_name);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $$;
