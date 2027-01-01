import type { DealRule, SetupPipeline } from '../types';

/** The stages somebody can be asked before: not the one where a deal starts, and not a lost one. */
export function stagesToAsk(pipelines: SetupPipeline[]): { value: string; label: string }[] {
  const on = pipelines.filter((one) => one.active);
  return on.flatMap((pipeline) => {
    const first = pipeline.stages.find((one) => one.active && one.kind === 'OPEN')?.key;
    return pipeline.stages.filter((one) => one.active && one.kind !== 'LOST' && one.key !== first).map((one) => ({ value: `${pipeline.key}:${one.key}`, label: on.length > 1 ? `${pipeline.name}: ${one.name}` : one.name }));
  });
}

/** What the server would refuse, in words for the person. */
export function dealRuleProblem(rules: DealRule[]): string | null {
  for (const [i, rule] of rules.entries()) {
    if (!Number.isFinite(rule.from) || rule.from <= 0) return `Type the limit of approval rule ${i + 1}`;
    if (rule.by === 'discount' && rule.from > 100) return `A discount is at most 100 percent: check approval rule ${i + 1}`;
    if (rule.approverIds.length === 0) return `Choose who approves in approval rule ${i + 1}`;
  }
  return null;
}
