-- PR-1 (message reliability): enforce exactly one ACTIVE conversation per
-- channel link. The application layer now creates conversations atomically
-- (insert-on-conflict), and this partial unique index is the backstop that
-- turns a concurrent double-create into a constraint violation instead of
-- two ACTIVE conversations splitting the thread's history and summaries.

-- First close superseded duplicates left behind by the old
-- find-then-create race; keep the newest ACTIVE row per link
-- (ties on created_at break by id). The other rows become CLOSED.
UPDATE conversations c
SET status = 'CLOSED'
WHERE c.status = 'ACTIVE'
  AND EXISTS (
    SELECT 1
    FROM conversations o
    WHERE o.user_channel_link_id = c.user_channel_link_id
      AND o.status = 'ACTIVE'
      AND (o.created_at, o.id) > (c.created_at, c.id)
  );

CREATE UNIQUE INDEX "conversations_active_per_link_key"
  ON "conversations" ("user_channel_link_id")
  WHERE "status" = 'ACTIVE';
