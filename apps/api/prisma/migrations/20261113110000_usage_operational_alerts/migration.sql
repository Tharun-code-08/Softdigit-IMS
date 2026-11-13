ALTER TABLE tenant_usage_alerts
 ADD COLUMN category text NOT NULL DEFAULT 'quota',
 ADD COLUMN metric text NOT NULL DEFAULT 'quota_utilization',
 ADD COLUMN severity text NOT NULL DEFAULT 'WARNING',
 DROP CONSTRAINT tenant_usage_alerts_threshold_check,
 ADD CONSTRAINT tenant_usage_alerts_threshold_check CHECK(threshold >= 0);
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'TENANT_USAGE_ALERT';
