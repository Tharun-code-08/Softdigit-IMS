-- PR-4 (feedback loop): user ratings of AI answers, captured from
-- "👍"/"👎" replies. Stored on the rated outbound message and on the usage
-- log of the turn that produced it, for the eval/quality dashboard.

CREATE TYPE "ChatFeedback" AS ENUM ('UP', 'DOWN');

ALTER TABLE "messages" ADD COLUMN "feedback" "ChatFeedback";
ALTER TABLE "ai_usage_logs" ADD COLUMN "feedback" "ChatFeedback";
