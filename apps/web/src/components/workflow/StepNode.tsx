import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { WorkflowNodeDef } from '@/api/workflow-engine';
import { AlertTriangle, BadgeCheck, CheckCircle2, Clock, GitBranch, PlayCircle, Send, Users, type LucideIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { STEP_KINDS, type StepKind } from './workflow-graph';

export const YES_COLOR = '#16a34a';
export const NO_COLOR = '#dc2626';

export type StepNodeData = {
  step: WorkflowNodeDef;
  title: string;
  summary: string;
  problems: string[];
};
export type StepFlowNode = Node<StepNodeData, 'step'>;

const ICONS: Record<StepKind, LucideIcon> = {
  ENTRY: PlayCircle,
  ACTION: Send,
  WAIT: Clock,
  CONDITION: GitBranch,
  ESCALATE: Users,
  TERMINAL: CheckCircle2,
};

/** Big enough to grab with a finger or a shaky mouse. */
const handleStyle = { width: 12, height: 12 };

/**
 * One step on the canvas: what kind of step it is, what it does in plain words,
 * and whether it needs fixing. A Check has two labelled ways out, Yes and No,
 * so the branch is picked by where the arrow starts.
 */
function StepNodeView({ data, selected }: NodeProps<StepFlowNode>) {
  const { step, title, summary, problems } = data;
  const info = STEP_KINDS[step.kind];
  const Icon = step.kind === 'ACTION' && step.action?.type === 'approval' ? BadgeCheck : ICONS[step.kind];
  const name = step.label?.trim();
  return (
    <div
      className={cn(
        'w-[220px] rounded-lg border bg-card px-3 py-2 text-left text-card-foreground shadow-sm',
        selected && 'ring-2 ring-primary ring-offset-1 ring-offset-background',
        problems.length > 0 && 'border-destructive',
      )}
      style={{ borderLeft: `4px solid ${info.color}` }}
      title={problems.length ? problems.join('\n') : undefined}
    >
      {step.kind !== 'ENTRY' && <Handle type="target" position={Position.Top} style={handleStyle} />}
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: info.color }}>
        <Icon size={13} /> {title}
      </div>
      <div className="mt-0.5 line-clamp-2 text-sm font-medium leading-snug">{name || summary}</div>
      {name && <div className="line-clamp-2 text-xs text-muted-foreground">{summary}</div>}
      {problems.length > 0 && (
        <div className="mt-1 flex items-center gap-1 text-xs font-medium text-destructive">
          <AlertTriangle size={12} /> {problems.length === 1 ? 'Needs a fix' : `Needs ${problems.length} fixes`}
        </div>
      )}
      {step.kind === 'CONDITION' ? (
        <>
          <div className="mt-1 flex justify-between px-7 text-[11px] font-semibold">
            <span style={{ color: YES_COLOR }}>Yes</span>
            <span style={{ color: NO_COLOR }}>No</span>
          </div>
          <Handle type="source" id="yes" position={Position.Bottom} style={{ ...handleStyle, left: '30%', background: YES_COLOR }} />
          <Handle type="source" id="no" position={Position.Bottom} style={{ ...handleStyle, left: '70%', background: NO_COLOR }} />
        </>
      ) : (
        step.kind !== 'TERMINAL' && <Handle type="source" position={Position.Bottom} style={handleStyle} />
      )}
    </div>
  );
}

export const StepNode = memo(StepNodeView);
