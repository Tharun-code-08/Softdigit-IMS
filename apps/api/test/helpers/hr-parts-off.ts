import { FeatureFlagsService, type WorkflowFeature } from '../../src/common/workflow-engine/ops/feature-flags.service';

/**
 * Every part of HRMS starts off in a test company, so each suite switches on only the parts it is about, and shows what each
 * one adds. Real workspaces start with most of them on: crm-hr-by-default.e2e-spec.ts looks at that.
 *
 * It stands where the server's own setting for everybody (WORKFLOW_FLAG_...) is read, so such a setting and a company's own
 * switch still win, also where a suite makes the service itself. Not a jest spy: a suite that restores its mocks keeps it.
 *
 * Registered via `setupFilesAfterEnv` in test/jest-e2e.json and test/jest-load.json.
 */
type Reads = { envDefault(feature: WorkflowFeature): boolean | undefined };
const service = FeatureFlagsService.prototype as unknown as Reads;
const real = service.envDefault;
service.envDefault = function (this: Reads, feature) {
  return real.call(this, feature) ?? (feature.startsWith('hr-') ? false : undefined);
};

/** For a suite about what a real workspace starts with. */
export function useRealHrDefaults(): void {
  service.envDefault = real;
}
