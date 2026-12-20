-- PR-5 (hierarchical memory): a conversation-level watermark that tracks how
-- far the merged long-term summary reaches. Summaries are MERGED into the
-- previous summary (never replaced), and the watermark makes the trigger
-- exact — no more count-modulo races skipping or double-running summaries.

ALTER TABLE "conversations" ADD COLUMN "summary_up_to_date" TIMESTAMPTZ(6);
