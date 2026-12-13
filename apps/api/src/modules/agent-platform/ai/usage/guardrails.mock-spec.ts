import { DEFAULT_AI_CONTROLS, DEFAULT_TENANT_CONTROL, type AiGate } from './ai-guardrails.service';

/** AiGuardrailsService for unit tests: lets every turn through, unless a test changes `gate`. */
export function guardrailsMock(gate: AiGate = { allowed: true, tenant: DEFAULT_TENANT_CONTROL }) {
  return {
    gate: jest.fn().mockResolvedValue(gate),
    tighten: jest.fn((resolved: unknown) => resolved),
    controlsNow: jest.fn(() => DEFAULT_AI_CONTROLS),
    preferBackup: jest.fn(() => false),
    tenantControl: jest.fn().mockResolvedValue(DEFAULT_TENANT_CONTROL),
  };
}
