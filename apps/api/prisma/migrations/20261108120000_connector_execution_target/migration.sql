-- #195: the execution history shows which connection and destination each
-- connector action used. Additive; rows written before this have NULLs.
ALTER TABLE "connector_executions" ADD COLUMN "connection" TEXT;
ALTER TABLE "connector_executions" ADD COLUMN "target" TEXT;

CREATE INDEX "connector_executions_company_id_connection_created_at_idx"
  ON "connector_executions"("company_id", "connection", "created_at");
