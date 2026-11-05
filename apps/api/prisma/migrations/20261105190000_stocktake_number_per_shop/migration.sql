-- Stocktake numbers (#280) come from a per-shop document series (STC00001, ...),
-- so they repeat across shops and companies. A table-wide unique key made every
-- shop after the first fail to create its first stocktake. Unique per shop, as
-- damaged stock numbers are.
DROP INDEX IF EXISTS "stock_count_sessions_session_number_key";
CREATE UNIQUE INDEX "stock_count_sessions_shop_id_session_number_key" ON "stock_count_sessions"("shop_id", "session_number");
