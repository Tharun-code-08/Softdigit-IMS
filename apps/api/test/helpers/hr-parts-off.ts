import { WORKFLOW_FEATURES } from '../../src/common/workflow-engine/ops/feature-flags.service';

/**
 * Every part of HRMS starts off in a test company, so each suite switches on only the parts it is about, and shows what each
 * one adds. Real workspaces start with most of them on: crm-hr-by-default.e2e-spec.ts looks at that.
 *
 * Registered via `setupFilesAfterEnv` in test/jest-e2e.json.
 */
for (const feature of WORKFLOW_FEATURES) {
  if (feature.startsWith('hr-')) process.env[`WORKFLOW_FLAG_${feature.toUpperCase().replace(/-/g, '_')}`] ??= 'false';
}
