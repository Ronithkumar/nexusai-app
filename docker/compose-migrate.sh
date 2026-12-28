#!/bin/sh
# Local Compose only. The default image command runs plain migrate deploy in pods.
set -eu
case "$API_DB_PASSWORD" in
  *[!0-9a-fA-F]*|'') echo 'Expected a hex API database password.' >&2; exit 1 ;;
esac
[ "${#API_DB_PASSWORD}" -eq 64 ] || { echo 'Expected a 64-character API database password.' >&2; exit 1; }

prisma=../node_modules/prisma/build/index.js
node "$prisma" migrate deploy

# Use stdin so the secret is never part of a process argument. Only hex reaches SQL.
node "$prisma" db execute --stdin --schema prisma/schema.prisma <<SQL
BEGIN;
DO \$role\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nexusai_api') THEN
    CREATE ROLE nexusai_api LOGIN;
  END IF;
END;
\$role\$;
ALTER ROLE nexusai_api NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD '$API_DB_PASSWORD';
GRANT USAGE ON SCHEMA public TO nexusai_api;
GRANT SELECT, INSERT, UPDATE ON "User" TO nexusai_api;
GRANT SELECT, INSERT, DELETE ON "Session" TO nexusai_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON "Conversation", "Message" TO nexusai_api;
COMMIT;
SQL
