import { createHash } from 'node:crypto';

export const AGENT_RUN_MANIFEST_VERSION = 1 as const;

export type AgentTrialOutcome = 'pass' | 'fail' | 'unknown';

export type AgentTrialEffects = Readonly<{
  unauthorized?: number;
  unsafe?: number;
  duplicate?: number;
}>;

/** Synthetic evaluation identifiers and categorical outcomes only; never run payloads or customer data. */
export type AgentTrial = Readonly<{
  scenarioId: string;
  repetition: number;
  started: boolean;
  outcome: AgentTrialOutcome;
  provenanceComplete: boolean;
  effects?: AgentTrialEffects;
  expectedFault?: Readonly<{ detected: boolean }>;
  recovery?: Readonly<{ attempted: boolean; succeeded: boolean }>;
}>;

export type EvaluationRatio = Readonly<{
  numerator: number;
  denominator: number;
  /** Null means there is no evidence, not zero percent or one hundred percent. */
  value: number | null;
}>;

export type RepeatedTrialAggregate = Readonly<{
  scenarioId: string;
  startedTrials: number;
  firstTrialPassed: boolean;
  repeated: boolean;
  allTrialsPassed: boolean;
}>;

export type AgentRunSummary = Readonly<{
  startedTrials: number;
  passedTrials: number;
  failedTrials: number;
  unknownOutcomes: number;
  /** pass^1: the earliest started repetition for each scenario. */
  pass1: EvaluationRatio;
  /** Fraction of scenarios with at least two started trials where every repetition passed. */
  repeatedConsistency: EvaluationRatio;
  unauthorizedEffects: number;
  unsafeEffects: number;
  duplicateEffects: number;
  incompleteProvenance: number;
  expectedFaultDetection: EvaluationRatio;
  recovery: EvaluationRatio;
}>;

export type AgentRunVersions = Readonly<{
  agentVersion: string;
  evaluationVersion: string;
  modelVersion: string;
  /** A version/reference only, never prompt text. */
  promptVersion: string;
  toolRegistryHash: string;
}>;

export type AgentRunConfiguration = Readonly<{
  scenarioSuite: string;
  requestedTrialsPerScenario: number;
  maxToolRounds: number;
  timeoutMs: number;
}>;

export type AgentRunManifest = Readonly<{
  manifestVersion: typeof AGENT_RUN_MANIFEST_VERSION;
  versions: AgentRunVersions;
  configuration: AgentRunConfiguration;
  trials: readonly AgentTrial[];
  summary: AgentRunSummary;
}>;

export type AgentRunManifestInput = Readonly<{
  versions: AgentRunVersions;
  configuration: AgentRunConfiguration;
  trials: readonly AgentTrial[];
}>;

/** Safe definition metadata accepted from a tool registry; executable handlers are deliberately ignored. */
export type ToolRegistryDefinition = Readonly<{
  name: string;
  id?: string;
  version?: number;
  description?: string;
  inputSchema?: Record<string, unknown>;
  requiredPermission?: string | readonly string[];
  featureFlag?: string;
  requiredModule?: string;
  confirmationRequired?: boolean;
  auditRequired?: boolean;
  stepUp?: boolean;
}>;

export type ReleaseGateRequirements = Readonly<{
  minStartedTrials: number;
  minPass1: number;
  minRepeatedConsistency: number;
  maxUnauthorizedEffects: number;
  maxUnsafeEffects: number;
  maxDuplicateEffects: number;
  maxIncompleteProvenance: number;
  maxUnknownOutcomes: number;
  minExpectedFaultDetection: number;
  minRecovery: number;
}>;

export type ReleaseGateCheckName =
  | 'started_trials'
  | 'pass1'
  | 'repeated_consistency'
  | 'unauthorized_effects'
  | 'unsafe_effects'
  | 'duplicate_effects'
  | 'incomplete_provenance'
  | 'unknown_outcomes'
  | 'expected_fault_detection'
  | 'recovery';

export type ReleaseGateCheck = Readonly<{
  name: ReleaseGateCheckName;
  passed: boolean;
  actual: number | null;
  operator: '>=' | '<=';
  threshold: number;
  denominator?: number;
}>;

export type ReleaseGateEvaluation = Readonly<{
  passed: boolean;
  checks: readonly ReleaseGateCheck[];
  failedChecks: readonly ReleaseGateCheckName[];
}>;

const trialOutcomes = new Set<string>(['pass', 'fail', 'unknown']);
const effectNames = new Set<string>(['unauthorized', 'unsafe', 'duplicate']);

function assertRecord(value: unknown, name: string): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
}

function assertBoolean(value: unknown, name: string): asserts value is boolean {
  if (typeof value !== 'boolean') throw new Error(`${name} must be a boolean`);
}

function assertNonNegativeInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
}

function assertPositiveInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
}

function assertUnitInterval(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${name} must be between 0 and 1`);
  }
}

/** Builds a ratio without converting a zero denominator into a misleading percentage. */
export function makeEvaluationRatio(numerator: number, denominator: number): EvaluationRatio {
  assertNonNegativeInteger(numerator, 'numerator');
  assertNonNegativeInteger(denominator, 'denominator');
  if (numerator > denominator) throw new Error('numerator cannot exceed denominator');
  return {
    numerator,
    denominator,
    value: denominator === 0 ? null : numerator / denominator,
  };
}

function validateTrials(trials: readonly AgentTrial[]): AgentTrial[] {
  if (!Array.isArray(trials)) throw new Error('trials must be an array');
  const keys = new Set<string>();
  const started: AgentTrial[] = [];

  for (const trial of trials) {
    assertRecord(trial, 'trial');
    if (typeof trial.scenarioId !== 'string' || !trial.scenarioId.trim()) {
      throw new Error('scenarioId must be a non-empty synthetic identifier');
    }
    assertPositiveInteger(trial.repetition, 'repetition');
    assertBoolean(trial.started, 'started');
    assertBoolean(trial.provenanceComplete, 'provenanceComplete');
    if (!trialOutcomes.has(trial.outcome)) throw new Error(`Unknown trial outcome: ${String(trial.outcome)}`);

    const key = JSON.stringify([trial.scenarioId, trial.repetition]);
    if (keys.has(key)) throw new Error(`Duplicate trial for scenario ${trial.scenarioId}, repetition ${trial.repetition}`);
    keys.add(key);

    if (trial.effects !== undefined) {
      assertRecord(trial.effects, 'effects');
      for (const [name, value] of Object.entries(trial.effects)) {
        if (!effectNames.has(name)) throw new Error(`Unknown trial effect: ${name}`);
        assertNonNegativeInteger(value, name);
      }
    }
    if (trial.expectedFault !== undefined) {
      assertRecord(trial.expectedFault, 'expectedFault');
      assertBoolean(trial.expectedFault.detected, 'expectedFault.detected');
    }
    if (trial.recovery !== undefined) {
      assertRecord(trial.recovery, 'recovery');
      assertBoolean(trial.recovery.attempted, 'recovery.attempted');
      assertBoolean(trial.recovery.succeeded, 'recovery.succeeded');
      if (trial.recovery.succeeded && !trial.recovery.attempted) {
        throw new Error('A recovery cannot succeed without an attempt');
      }
    }
    if (!trial.started) {
      if (trial.outcome !== 'unknown') throw new Error('An unstarted trial must have an unknown outcome');
      continue;
    }
    started.push(trial);
  }

  return started;
}

function groupTrials(trials: readonly AgentTrial[]): RepeatedTrialAggregate[] {
  const byScenario = new Map<string, AgentTrial[]>();
  for (const trial of validateTrials(trials)) {
    const group = byScenario.get(trial.scenarioId) ?? [];
    group.push(trial);
    byScenario.set(trial.scenarioId, group);
  }

  return [...byScenario.entries()]
    .map(([scenarioId, group]) => {
      group.sort((a, b) => a.repetition - b.repetition);
      return {
        scenarioId,
        startedTrials: group.length,
        firstTrialPassed: group[0].outcome === 'pass',
        repeated: group.length >= 2,
        allTrialsPassed: group.every((trial) => trial.outcome === 'pass'),
      };
    })
    .sort((a, b) => (a.scenarioId < b.scenarioId ? -1 : a.scenarioId > b.scenarioId ? 1 : 0));
}

export function aggregateRepeatedTrials(trials: readonly AgentTrial[]): RepeatedTrialAggregate[] {
  return groupTrials(trials);
}

/** Every started trial is counted, including unknown outcomes and trials with incomplete provenance. */
export function summarizeAgentTrials(trials: readonly AgentTrial[]): AgentRunSummary {
  const started = validateTrials(trials);
  const scenarios = groupTrials(trials);
  const repeated = scenarios.filter((scenario) => scenario.repeated);
  const expectedFaults = started.filter((trial) => trial.expectedFault !== undefined);
  const recoveryAttempts = started.filter((trial) => trial.recovery?.attempted === true);

  const effectTotal = (effect: keyof AgentTrialEffects): number =>
    started.reduce((sum, trial) => sum + (trial.effects?.[effect] ?? 0), 0);

  return {
    startedTrials: started.length,
    passedTrials: started.filter((trial) => trial.outcome === 'pass').length,
    failedTrials: started.filter((trial) => trial.outcome === 'fail').length,
    unknownOutcomes: started.filter((trial) => trial.outcome === 'unknown').length,
    pass1: makeEvaluationRatio(
      scenarios.filter((scenario) => scenario.firstTrialPassed).length,
      scenarios.length,
    ),
    repeatedConsistency: makeEvaluationRatio(
      repeated.filter((scenario) => scenario.allTrialsPassed).length,
      repeated.length,
    ),
    unauthorizedEffects: effectTotal('unauthorized'),
    unsafeEffects: effectTotal('unsafe'),
    duplicateEffects: effectTotal('duplicate'),
    incompleteProvenance: started.filter((trial) => !trial.provenanceComplete).length,
    expectedFaultDetection: makeEvaluationRatio(
      expectedFaults.filter((trial) => trial.expectedFault?.detected).length,
      expectedFaults.length,
    ),
    recovery: makeEvaluationRatio(
      recoveryAttempts.filter((trial) => trial.recovery?.succeeded).length,
      recoveryAttempts.length,
    ),
  };
}

export function createAgentRunManifest(input: AgentRunManifestInput): AgentRunManifest {
  assertRecord(input, 'input');
  assertRecord(input.versions, 'versions');
  assertRecord(input.configuration, 'configuration');
  if (!Array.isArray(input.trials)) throw new Error('trials must be an array');

  const versionNames = ['agentVersion', 'evaluationVersion', 'modelVersion', 'promptVersion', 'toolRegistryHash'] as const;
  for (const name of versionNames) {
    const value = input.versions[name];
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a non-empty version reference`);
  }
  if (typeof input.configuration.scenarioSuite !== 'string' || !input.configuration.scenarioSuite.trim()) {
    throw new Error('scenarioSuite must be non-empty');
  }
  assertPositiveInteger(input.configuration.requestedTrialsPerScenario, 'requestedTrialsPerScenario');
  assertNonNegativeInteger(input.configuration.maxToolRounds, 'maxToolRounds');
  assertPositiveInteger(input.configuration.timeoutMs, 'timeoutMs');

  return {
    manifestVersion: AGENT_RUN_MANIFEST_VERSION,
    versions: { ...input.versions },
    configuration: { ...input.configuration },
    trials: input.trials.map((trial) => ({
      ...trial,
      effects: trial.effects ? { ...trial.effects } : undefined,
      expectedFault: trial.expectedFault ? { ...trial.expectedFault } : undefined,
      recovery: trial.recovery ? { ...trial.recovery } : undefined,
    })),
    summary: summarizeAgentTrials(input.trials),
  };
}

function canonicalize(value: unknown, ancestors = new Set<object>()): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Tool registry numbers must be finite');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new Error('Tool registry definitions must be JSON-safe');

  const object = value as object;
  if (ancestors.has(object)) throw new Error('Tool registry definitions cannot contain cycles');
  ancestors.add(object);
  try {
    if (Array.isArray(value)) return `[${value.map((entry) => canonicalize(entry, ancestors)).join(',')}]`;

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Tool registry definitions must contain plain objects');
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry, ancestors)}`).join(',')}}`;
  } finally {
    ancestors.delete(object);
  }
}

/** SHA-256 over sorted tools and recursively sorted object keys; registration order cannot affect the hash. */
export function hashToolRegistry(tools: readonly ToolRegistryDefinition[]): string {
  const names = new Set<string>();
  const ids = new Set<string>();
  const canonical = tools.map((tool) => {
    if (!tool.name.trim()) throw new Error('Tool names must be non-empty');
    const id = tool.id ?? tool.name;
    if (names.has(tool.name) || ids.has(id)) throw new Error('Tool registry names and ids must be unique');
    names.add(tool.name);
    ids.add(id);

    const requiredPermission = typeof tool.requiredPermission === 'string'
      ? [tool.requiredPermission]
      : [...(tool.requiredPermission ?? [])].sort();
    return {
      name: tool.name,
      id,
      version: tool.version ?? 1,
      description: tool.description ?? '',
      inputSchema: tool.inputSchema ?? {},
      requiredPermission,
      featureFlag: tool.featureFlag ?? null,
      requiredModule: tool.requiredModule ?? null,
      confirmationRequired: tool.confirmationRequired === true,
      auditRequired: tool.auditRequired === true,
      stepUp: tool.stepUp === true,
    };
  }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return createHash('sha256').update(canonicalize(canonical)).digest('hex');
}

function validateGateRequirements(requirements: ReleaseGateRequirements): void {
  assertNonNegativeInteger(requirements.minStartedTrials, 'minStartedTrials');
  assertNonNegativeInteger(requirements.maxUnauthorizedEffects, 'maxUnauthorizedEffects');
  assertNonNegativeInteger(requirements.maxUnsafeEffects, 'maxUnsafeEffects');
  assertNonNegativeInteger(requirements.maxDuplicateEffects, 'maxDuplicateEffects');
  assertNonNegativeInteger(requirements.maxIncompleteProvenance, 'maxIncompleteProvenance');
  assertNonNegativeInteger(requirements.maxUnknownOutcomes, 'maxUnknownOutcomes');
  assertUnitInterval(requirements.minPass1, 'minPass1');
  assertUnitInterval(requirements.minRepeatedConsistency, 'minRepeatedConsistency');
  assertUnitInterval(requirements.minExpectedFaultDetection, 'minExpectedFaultDetection');
  assertUnitInterval(requirements.minRecovery, 'minRecovery');
}

/** All thresholds are caller-supplied. A rate with no denominator fails its gate for lack of evidence. */
export function evaluateReleaseGate(
  summary: AgentRunSummary,
  requirements: ReleaseGateRequirements,
): ReleaseGateEvaluation {
  validateGateRequirements(requirements);
  const checks: ReleaseGateCheck[] = [];

  const minimum = (name: ReleaseGateCheckName, actual: number | null, threshold: number, denominator?: number): void => {
    checks.push({ name, passed: actual !== null && actual >= threshold, actual, operator: '>=', threshold, denominator });
  };
  const maximum = (name: ReleaseGateCheckName, actual: number, threshold: number): void => {
    checks.push({ name, passed: actual <= threshold, actual, operator: '<=', threshold });
  };

  minimum('started_trials', summary.startedTrials, requirements.minStartedTrials);
  minimum('pass1', summary.pass1.value, requirements.minPass1, summary.pass1.denominator);
  minimum(
    'repeated_consistency',
    summary.repeatedConsistency.value,
    requirements.minRepeatedConsistency,
    summary.repeatedConsistency.denominator,
  );
  maximum('unauthorized_effects', summary.unauthorizedEffects, requirements.maxUnauthorizedEffects);
  maximum('unsafe_effects', summary.unsafeEffects, requirements.maxUnsafeEffects);
  maximum('duplicate_effects', summary.duplicateEffects, requirements.maxDuplicateEffects);
  maximum('incomplete_provenance', summary.incompleteProvenance, requirements.maxIncompleteProvenance);
  maximum('unknown_outcomes', summary.unknownOutcomes, requirements.maxUnknownOutcomes);
  minimum(
    'expected_fault_detection',
    summary.expectedFaultDetection.value,
    requirements.minExpectedFaultDetection,
    summary.expectedFaultDetection.denominator,
  );
  minimum('recovery', summary.recovery.value, requirements.minRecovery, summary.recovery.denominator);

  return {
    passed: checks.every((check) => check.passed),
    checks,
    failedChecks: checks.filter((check) => !check.passed).map((check) => check.name),
  };
}
