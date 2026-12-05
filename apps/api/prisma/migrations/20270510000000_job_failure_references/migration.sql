-- Follow-up to Control Center release 8: recorded job failures keep references only.
-- New rows store just the ids from a job's data (correlationId, requestId and keys ending in Id or _id). This removes
-- the stored payloads (customer text, file contents, addresses) from rows written before. Not reversible: the removed
-- payloads are not kept anywhere. Rows older than JOB_FAILURE_RETENTION_DAYS (default 30) are deleted by the
-- scheduled check from now on.
--
-- Rollback: none needed. The previous build reads only data->>'correlationId', which is kept.

UPDATE "job_failures"
SET "data" = CASE
  WHEN jsonb_typeof("data") <> 'object' THEN NULL
  ELSE (
    SELECT CASE WHEN count(*) = 0 THEN NULL ELSE jsonb_object_agg(e.key, e.value) END
    FROM jsonb_each("data") AS e
    WHERE jsonb_typeof(e.value) = 'string'
      AND length(e.value #>> '{}') <= 100
      AND (e.key IN ('correlationId', 'requestId') OR e.key ~ '(Id|_id)$')
  )
END
WHERE "data" IS NOT NULL;
