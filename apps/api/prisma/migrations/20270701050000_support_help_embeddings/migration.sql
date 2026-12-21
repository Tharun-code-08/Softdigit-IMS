-- Support help article embeddings. Additive only: one nullable column.
--
-- support_help_articles.embedding: the article's meaning as a unit vector (the same byte layout the answer cache uses).
-- Written when embeddings are on (a Bedrock region); null otherwise. It only ever adds matches on top of the keyword
-- search — with the column absent or null, retrieval is exactly what it was before this change.

ALTER TABLE "support_help_articles" ADD COLUMN "embedding" BYTEA;

-- Rollback: ALTER TABLE support_help_articles DROP COLUMN embedding. The search falls back to keywords alone.
