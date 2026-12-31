import type { CrmSetup } from '../setup/crm-setup.schema';
import { allSteps, type Automation, type Condition } from './automation.schema';

const TEMPERATURES = ['HOT', 'WARM', 'COLD'];

/**
 * A condition or trigger that names something which is not there: it would never start, or always take the same way,
 * without anybody noticing. Null when everything named exists.
 */
export function unknownValue(automation: Automation, setup: CrmSetup, people: ReadonlySet<string>): string | null {
  const { type, to } = automation.trigger;
  if (to && type === 'status_changed' && !setup.statuses.some((one) => one.key === to)) return 'there is no such status';
  if (to && type === 'deal_stage' && !setup.pipelines.some((pipeline) => pipeline.stages.some((one) => one.key === to))) return 'there is no such stage';
  if (type === 'date_reached' && to !== 'needed_by' && to !== 'expected_on') return 'choose which date starts it';
  const unknown = ({ field, is, value }: Condition): string | null => {
    if (is === 'empty' || is === 'filled') return null;
    if (field === 'source' && !setup.sources.some((one) => one.key === value)) return `there is no lead source "${value}"`;
    if (field === 'status' && !setup.statuses.some((one) => one.key === value)) return 'a condition names a status that is not there';
    if (field === 'temperature' && !TEMPERATURES.includes(value.toUpperCase())) return 'a temperature is Hot, Warm or Cold';
    if (field === 'owner' && !people.has(value)) return 'a condition names somebody who cannot work leads';
    return null;
  };
  const conditions = [...automation.when, ...allSteps(automation.steps).flatMap((step) => (step.kind === 'if' ? step.all : []))];
  return conditions.map(unknown).find((said) => said !== null) ?? null;
}
