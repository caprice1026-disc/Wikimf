-- Runs only on a new PostgreSQL volume. The backend never uses the admin role.
\set ON_ERROR_STOP on
\getenv app_password WIKIMF_DB_PASSWORD
\getenv admin_password POSTGRES_PASSWORD
SELECT (length(btrim(:'app_password')) >= 16
    AND length(btrim(:'admin_password')) >= 16
    AND :'app_password' <> :'admin_password') AS ok \gset
\if :ok
    CREATE ROLE wikimf LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
    ALTER DATABASE wikimf OWNER TO wikimf;
\else
    DO $$ BEGIN RAISE EXCEPTION 'Use distinct database passwords with at least 16 characters'; END $$;
\endif
