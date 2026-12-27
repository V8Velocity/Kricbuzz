-- Ensure isolated test database exists alongside the primary development database.
-- Runs automatically on first PostgreSQL container initialization.
SELECT 'CREATE DATABASE krikbuzz_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'krikbuzz_test')\gexec
