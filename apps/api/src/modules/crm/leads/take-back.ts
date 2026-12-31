import { ConflictException } from '@nestjs/common';
import type { CrmLead, Prisma } from '@prisma/client';

/** What the AI wrote into answers that were still empty. */
export type Filled = { need?: string; budget?: string; neededBy?: string; answers?: Record<string, string | number | boolean> };

/** What a change the program made by itself keeps in its history line, so that it can be taken back. */
export type Undo = { label: string } | { points: number } | { ownerFrom: string | null; ownerTo: string | null } | { filled: Filled };

type Line = { data: unknown; undoneAt: Date | null };

export const undoOf = (line: Line): Undo | undefined => (line.undoneAt ? undefined : (line.data as { undo?: Undo } | null)?.undo);

/** A follow-up an automation planned and no person has moved or done since. */
export const plannedByProgram = (one: { type: string; runId: string | null; doneAt: Date | null; changedAt: Date | null }) => one.type === 'FOLLOW_UP' && one.runId !== null && !one.doneAt && !one.changedAt;

/** The history line as the screen gets it: what is kept for taking back stays on the server. */
export function withoutUndo(data: Prisma.JsonValue): Prisma.JsonValue {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const { undo: _kept, ...shown } = data;
  return shown;
}

/** The fields the AI filled, by the keys a setup hides them by. */
export const keysOf = (filled: Filled): string[] => [...(filled.budget === undefined ? [] : ['budget']), ...Object.keys(filled.answers ?? {})];
/** Whether taking this back would change a field the person may not see. */
export const touches = (undo: Undo, hidden: ReadonlySet<string>) => 'filled' in undo && keysOf(undo.filled).some((key) => hidden.has(key));

export const changedSince = () => new ConflictException({ code: 'CHANGED_SINCE', message: 'Somebody changed this since. Change it on the lead itself.' });

/** Empties what the AI filled in, only while the lead still says exactly that. */
export function emptied(lead: CrmLead, filled: Filled): Prisma.CrmLeadUncheckedUpdateInput {
  const data: Prisma.CrmLeadUncheckedUpdateInput = {};
  if (filled.need !== undefined) {
    if (lead.need !== filled.need) throw changedSince();
    data.need = '';
  }
  if (filled.budget !== undefined) {
    if (lead.budget?.toString() !== filled.budget) throw changedSince();
    data.budget = null;
  }
  if (filled.neededBy !== undefined) {
    if (lead.neededBy?.toISOString().slice(0, 10) !== filled.neededBy) throw changedSince();
    data.neededBy = null;
  }
  if (filled.answers && Object.keys(filled.answers).length > 0) {
    const own = { ...(lead.answers as Record<string, string | number | boolean>) };
    for (const [key, value] of Object.entries(filled.answers)) {
      if (own[key] !== value) throw changedSince();
      delete own[key];
    }
    data.answers = own;
  }
  return data;
}
