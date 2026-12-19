import { readFile } from 'node:fs/promises';
import {
  createAgentRunManifest,
  evaluateReleaseGate,
  type AgentRunManifestInput,
  type ReleaseGateRequirements,
} from '../src/modules/agent-platform/evaluation/agent-run';

type CliArguments = Readonly<{
  input: string;
  requirements: string;
}>;

function parseArguments(args: readonly string[]): CliArguments {
  const paths = new Map<string, string>();

  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag !== '--input' && flag !== '--requirements') throw new Error('Unknown argument');
    if (paths.has(flag)) throw new Error('Duplicate argument');

    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing argument value');
    paths.set(flag, value);
    index += 1;
  }

  const input = paths.get('--input');
  const requirements = paths.get('--requirements');
  if (!input || !requirements) throw new Error('Both input paths are required');
  return { input, requirements };
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  const [manifestInput, requirements] = await Promise.all([
    readJson(args.input),
    readJson(args.requirements),
  ]);
  const manifest = createAgentRunManifest(manifestInput as AgentRunManifestInput);
  const evaluation = evaluateReleaseGate(manifest.summary, requirements as ReleaseGateRequirements);

  console.log(JSON.stringify({
    passed: evaluation.passed,
    checks: evaluation.checks.map((check) => ({
      name: check.name,
      passed: check.passed,
      actual: check.actual,
      operator: check.operator,
      threshold: check.threshold,
      denominator: check.denominator ?? null,
    })),
  }));
  process.exitCode = evaluation.passed ? 0 : 1;
}

main().catch(() => {
  console.error('Agent SLO gate rejected the supplied inputs.');
  process.exitCode = 2;
});
