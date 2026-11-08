-- #195: a connection may authenticate with OAuth 2.0 client credentials. The
-- client secret is stored only as a {{secret:NAME}} vault reference.
ALTER TABLE "integration_connections" ADD COLUMN "auth" JSONB;
