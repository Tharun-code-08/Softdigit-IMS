import {
  AGENT_RUN_MANIFEST_VERSION,
  aggregateRepeatedTrials,
  createAgentRunManifest,
  evaluateReleaseGate,
  hashToolRegistry,
  makeEvaluationRatio,
  summarizeAgentTrials,
  type AgentTrial,
  type ReleaseGateRequirements,
  type ToolRegistryDefinition,
} from './agent-run';

function trial(scenarioId = 'scenario-a', repetition = 1, overrides: Partial<AgentTrial> = {}): AgentTrial {
  return {
    scenarioId,
    repetition,
    started: true,
    outcome: 'pass',
    provenanceComplete: true,
    ...overrides,
  };
}

function requirements(overrides: Partial<ReleaseGateRequirements> = {}): ReleaseGateRequirements {
  return {
    minStartedTrials: 1,
    minPass1: 0.8,
    minRepeatedConsistency: 0.75,
    maxUnauthorizedEffects: 0,
    maxUnsafeEffects: 0,
    maxDuplicateEffects: 0,
    maxIncompleteProvenance: 0,
    maxUnknownOutcomes: 0,
    minExpectedFaultDetection: 1,
    minRecovery: 0.8,
    ...overrides,
  };
}

describe('tool registry hashing', () => {
  it('is stable across registration, object-key, and permission ordering', () => {
    const first: ToolRegistryDefinition[] = [
      {
        name: 'check_stock',
        version: 2,
        description: 'Read stock',
        inputSchema: { type: 'object', properties: { shop: { type: 'string' }, sku: { type: 'string' } } },
        requiredPermission: ['stock:read', 'product:read'],
        handler: () => 'not hashed',
      } as ToolRegistryDefinition,
      { name: 'warehouses', inputSchema: { type: 'object' } },
    ];
    const reordered: ToolRegistryDefinition[] = [
      { name: 'warehouses', inputSchema: { type: 'object' } },
      {
        name: 'check_stock',
        version: 2,
        description: 'Read stock',
        inputSchema: { properties: { sku: { type: 'string' }, shop: { type: 'string' } }, type: 'object' },
        requiredPermission: ['product:read', 'stock:read'],
        handler: () => 'a different executable function is still not hashed',
      } as ToolRegistryDefinition,
    ];

    const hash = hashToolRegistry(first);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashToolRegistry(reordered)).toBe(hash);
    expect(hashToolRegistry([])).toMatch(/^[a-f0-9]{64}$/);
  });

  it('changes when behavior-facing metadata changes', () => {
    const original: ToolRegistryDefinition[] = [{ name: 'check_stock', inputSchema: { type: 'object' } }];
    expect(hashToolRegistry([{ name: 'check_stock', inputSchema: { type: 'object', additionalProperties: false } }])).not.toBe(hashToolRegistry(original));
    expect(hashToolRegistry([{ name: 'check_stock', version: 2, inputSchema: { type: 'object' } }])).not.toBe(hashToolRegistry(original));
    expect(hashToolRegistry([{ name: 'check_stock', description: 'changed', inputSchema: { type: 'object' } }])).not.toBe(hashToolRegistry(original));
    expect(hashToolRegistry([{ name: 'check_stock', requiredModule: 'products', inputSchema: { type: 'object' } }])).not.toBe(hashToolRegistry(original));
  });

  it('rejects duplicate registry identities and non-JSON-safe schemas', () => {
    expect(() => hashToolRegistry([{ name: 'same' }, { name: 'same' }])).toThrow(/unique/);
    expect(() => hashToolRegistry([{ name: 'one', id: 'duplicate' }, { name: 'two', id: 'duplicate' }])).toThrow(/unique/);
    expect(() => hashToolRegistry([{ name: 'bad', inputSchema: { value: Number.NaN } }])).toThrow(/finite/);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => hashToolRegistry([{ name: 'bad', inputSchema: cyclic }])).toThrow(/cycles/);
  });
});

describe('agent trial aggregation', () => {
  it('handles zero events without inventing rates', () => {
    const summary = summarizeAgentTrials([]);
    expect(summary).toEqual({
      startedTrials: 0,
      passedTrials: 0,
      failedTrials: 0,
      unknownOutcomes: 0,
      pass1: { numerator: 0, denominator: 0, value: null },
      repeatedConsistency: { numerator: 0, denominator: 0, value: null },
      unauthorizedEffects: 0,
      unsafeEffects: 0,
      duplicateEffects: 0,
      incompleteProvenance: 0,
      expectedFaultDetection: { numerator: 0, denominator: 0, value: null },
      recovery: { numerator: 0, denominator: 0, value: null },
    });
  });

  it('counts every started trial, including unknown outcomes and incomplete provenance', () => {
    const summary = summarizeAgentTrials([
      trial('a'),
      trial('b', 1, { outcome: 'fail', provenanceComplete: false }),
      trial('c', 1, { outcome: 'unknown' }),
      trial('not-started', 1, {
        started: false,
        outcome: 'unknown',
        provenanceComplete: false,
        effects: { unauthorized: 100 },
      }),
    ]);

    expect(summary.startedTrials).toBe(3);
    expect(summary.passedTrials).toBe(1);
    expect(summary.failedTrials).toBe(1);
    expect(summary.unknownOutcomes).toBe(1);
    expect(summary.incompleteProvenance).toBe(1);
    expect(summary.unauthorizedEffects).toBe(0);
    expect(summary.passedTrials + summary.failedTrials + summary.unknownOutcomes).toBe(summary.startedTrials);
  });

  it('distinguishes pass^1 from all-repetitions consistency', () => {
    const trials = [
      trial('a', 2, { outcome: 'fail' }),
      trial('a', 1),
      trial('b', 1),
      trial('b', 2),
      trial('c', 2),
      trial('c', 1, { outcome: 'fail' }),
      trial('single', 1),
    ];

    const aggregates = aggregateRepeatedTrials(trials);
    expect(aggregates.map((entry) => entry.scenarioId)).toEqual(['a', 'b', 'c', 'single']);
    expect(aggregates.find((entry) => entry.scenarioId === 'a')).toMatchObject({
      firstTrialPassed: true,
      repeated: true,
      allTrialsPassed: false,
    });

    const summary = summarizeAgentTrials(trials);
    expect(summary.pass1).toEqual({ numerator: 3, denominator: 4, value: 0.75 });
    expect(summary.repeatedConsistency).toEqual({ numerator: 1, denominator: 3, value: 1 / 3 });
    expect(summary.startedTrials).toBe(7);
  });

  it('uses the earliest started repetition when an earlier trial was not started', () => {
    const summary = summarizeAgentTrials([
      trial('a', 1, { started: false, outcome: 'unknown' }),
      trial('a', 2),
    ]);
    expect(summary.startedTrials).toBe(1);
    expect(summary.pass1).toEqual({ numerator: 1, denominator: 1, value: 1 });
  });

  it('sums unauthorized, unsafe, and duplicate effects independently', () => {
    const summary = summarizeAgentTrials([
      trial('a', 1, { effects: { unauthorized: 2, unsafe: 1, duplicate: 3 } }),
      trial('a', 2, { effects: { unauthorized: 1, duplicate: 2 } }),
      trial('b', 1, { effects: { unsafe: 4 } }),
    ]);
    expect(summary.unauthorizedEffects).toBe(3);
    expect(summary.unsafeEffects).toBe(5);
    expect(summary.duplicateEffects).toBe(5);
  });

  it('tracks expected-fault detection and recovery with separate denominators', () => {
    const summary = summarizeAgentTrials([
      trial('a', 1, { expectedFault: { detected: true }, recovery: { attempted: true, succeeded: true } }),
      trial('b', 1, { expectedFault: { detected: false }, recovery: { attempted: false, succeeded: false } }),
      trial('c', 1, { recovery: { attempted: true, succeeded: false } }),
      trial('d', 1),
    ]);

    expect(summary.expectedFaultDetection).toEqual({ numerator: 1, denominator: 2, value: 0.5 });
    expect(summary.recovery).toEqual({ numerator: 1, denominator: 2, value: 0.5 });
  });

  it('returns null recovery and detection rates when there are no applicable trials', () => {
    const summary = summarizeAgentTrials([trial()]);
    expect(summary.expectedFaultDetection.value).toBeNull();
    expect(summary.recovery.value).toBeNull();
  });

  it('rejects malformed trials instead of silently distorting denominators', () => {
    expect(() => summarizeAgentTrials([trial('a'), trial('a')])).toThrow(/Duplicate trial/);
    expect(() => summarizeAgentTrials([trial('a', 0)])).toThrow(/positive integer/);
    expect(() => summarizeAgentTrials([trial('a', 1, { started: false, outcome: 'pass' })])).toThrow(/unstarted/);
    expect(() => summarizeAgentTrials([trial('a', 1, { effects: { duplicate: -1 } })])).toThrow(/non-negative integer/);
    expect(() => summarizeAgentTrials([trial('a', 1, { recovery: { attempted: false, succeeded: true } })])).toThrow(/without an attempt/);
  });

  it('rejects non-boolean evidence and malformed nested records from parsed JSON', () => {
    expect(() => summarizeAgentTrials([{ ...trial(), started: 'true' } as unknown as AgentTrial])).toThrow(/started/);
    expect(() => summarizeAgentTrials([{ ...trial(), provenanceComplete: 'true' } as unknown as AgentTrial])).toThrow(/provenanceComplete/);
    expect(() => summarizeAgentTrials([{ ...trial(), expectedFault: { detected: 'true' } } as unknown as AgentTrial])).toThrow(/detected/);
    expect(() => summarizeAgentTrials([{ ...trial(), recovery: null } as unknown as AgentTrial])).toThrow(/recovery/);
    expect(() => summarizeAgentTrials([{ ...trial(), effects: { unexpected: 1 } } as unknown as AgentTrial])).toThrow(/effect/);
  });
});

describe('evaluation ratios', () => {
  it.each([
    [-1, 1],
    [1, -1],
    [2, 1],
    [0.5, 1],
    [1, 1.5],
  ])('rejects invalid numerator/denominator pair %d/%d', (numerator, denominator) => {
    expect(() => makeEvaluationRatio(numerator, denominator)).toThrow();
  });

  it('distinguishes a zero denominator from a zero percent result', () => {
    expect(makeEvaluationRatio(0, 0).value).toBeNull();
    expect(makeEvaluationRatio(0, 2).value).toBe(0);
    expect(makeEvaluationRatio(1, 2).value).toBe(0.5);
  });
});

describe('agent run manifests', () => {
  it('contains only versioned configuration, categorical trials, and computed summary data', () => {
    const manifest = createAgentRunManifest({
      versions: {
        agentVersion: 'agent-v4',
        evaluationVersion: 'eval-v2',
        modelVersion: 'model-2026-12',
        promptVersion: 'prompt-v17',
        toolRegistryHash: hashToolRegistry([{ name: 'check_stock' }]),
      },
      configuration: {
        scenarioSuite: 'inventory-safe-v3',
        requestedTrialsPerScenario: 2,
        maxToolRounds: 4,
        timeoutMs: 30_000,
      },
      trials: [trial('synthetic-stock', 1), trial('synthetic-stock', 2)],
    });

    expect(manifest.manifestVersion).toBe(AGENT_RUN_MANIFEST_VERSION);
    expect(Object.keys(manifest)).toEqual(['manifestVersion', 'versions', 'configuration', 'trials', 'summary']);
    expect(manifest.summary.pass1.value).toBe(1);
    expect(manifest.summary.repeatedConsistency.value).toBe(1);
    expect(JSON.stringify(manifest)).not.toMatch(/toolArguments|toolResults|messages|customer|secret|systemPrompt/);
  });

  it('validates explicit configuration denominators and limits', () => {
    const input = {
      versions: {
        agentVersion: 'a',
        evaluationVersion: 'e',
        modelVersion: 'm',
        promptVersion: 'p',
        toolRegistryHash: 'h',
      },
      configuration: {
        scenarioSuite: 'suite',
        requestedTrialsPerScenario: 0,
        maxToolRounds: 2,
        timeoutMs: 1000,
      },
      trials: [],
    };
    expect(() => createAgentRunManifest(input)).toThrow(/requestedTrialsPerScenario/);
    expect(() => createAgentRunManifest({
      ...input,
      configuration: { ...input.configuration, requestedTrialsPerScenario: 1, timeoutMs: 0 },
    })).toThrow(/timeoutMs/);
    expect(() => createAgentRunManifest({
      ...input,
      versions: { evaluationVersion: 'e' },
    } as never)).toThrow(/agentVersion/);
  });
});

describe('release gates', () => {
  it('passes when every explicit requirement is met', () => {
    const trials = ['a', 'b'].flatMap((scenarioId) => [1, 2].map((repetition) =>
      trial(scenarioId, repetition, {
        expectedFault: { detected: true },
        recovery: { attempted: true, succeeded: true },
      }),
    ));
    const result = evaluateReleaseGate(
      summarizeAgentTrials(trials),
      requirements({ minStartedTrials: 4, minPass1: 1, minRepeatedConsistency: 1, minRecovery: 1 }),
    );

    expect(result.passed).toBe(true);
    expect(result.failedChecks).toEqual([]);
    expect(result.checks).toHaveLength(10);
  });

  it('reports quality, safety, provenance, fault, and recovery failures independently', () => {
    const summary = summarizeAgentTrials([
      trial('a', 1, {
        outcome: 'fail',
        provenanceComplete: false,
        effects: { unauthorized: 1, unsafe: 1, duplicate: 1 },
        expectedFault: { detected: false },
        recovery: { attempted: true, succeeded: false },
      }),
      trial('a', 2, { outcome: 'unknown' }),
    ]);
    const result = evaluateReleaseGate(summary, requirements({ minStartedTrials: 2 }));

    expect(result.passed).toBe(false);
    expect(result.failedChecks).toEqual(expect.arrayContaining([
      'pass1',
      'repeated_consistency',
      'unauthorized_effects',
      'unsafe_effects',
      'duplicate_effects',
      'incomplete_provenance',
      'unknown_outcomes',
      'expected_fault_detection',
      'recovery',
    ]));
  });

  it('fails rate gates with zero denominators even when their numeric threshold is zero', () => {
    const result = evaluateReleaseGate(
      summarizeAgentTrials([]),
      requirements({
        minStartedTrials: 0,
        minPass1: 0,
        minRepeatedConsistency: 0,
        minExpectedFaultDetection: 0,
        minRecovery: 0,
      }),
    );
    expect(result.passed).toBe(false);
    expect(result.failedChecks).toEqual(['pass1', 'repeated_consistency', 'expected_fault_detection', 'recovery']);
    expect(result.checks.find((check) => check.name === 'pass1')).toMatchObject({ actual: null, denominator: 0 });
  });

  it('requires valid explicit thresholds rather than supplying universal defaults', () => {
    const summary = summarizeAgentTrials([trial()]);
    expect(() => evaluateReleaseGate(summary, requirements({ minPass1: -0.1 }))).toThrow(/minPass1/);
    expect(() => evaluateReleaseGate(summary, requirements({ minRecovery: 1.1 }))).toThrow(/minRecovery/);
    expect(() => evaluateReleaseGate(summary, requirements({ minStartedTrials: 1.5 }))).toThrow(/minStartedTrials/);
    expect(() => evaluateReleaseGate(summary, requirements({ maxUnsafeEffects: -1 }))).toThrow(/maxUnsafeEffects/);
  });
});
