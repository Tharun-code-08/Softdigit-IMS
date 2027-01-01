import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/**
 * Who belongs to a group of customers (#1098): all of a few plain conditions. A group is only this description, so
 * it is always up to date. Nobody writes a query: every name in it comes from a fixed list.
 */
const days = z.number().int().min(1).max(3650);
const words = z.array(z.string().trim().min(1).max(100)).min(1).max(30);

export const conditionSchema = z.discriminatedUnion('kind', [
  /** Bought (or did not buy) something of a category in the last days; without a category, anything at all. */
  z.strictObject({ kind: z.literal('bought'), category: z.string().trim().max(200).default(''), days, not: z.boolean().default(false) }),
  /** Bought for at least so much in the last days, less what was credited. */
  z.strictObject({ kind: z.literal('spent'), atLeast: z.number().positive().max(1e12), days }),
  z.strictObject({ kind: z.literal('city'), anyOf: words }),
  z.strictObject({ kind: z.literal('group'), ids: z.array(z.uuid()).min(1).max(30) }),
  /** The AI's points of a lead of this person in this shop. */
  z.strictObject({ kind: z.literal('points'), atLeast: z.number().int().min(-1000).max(1000) }),
  /** A custom field of the customer. */
  z.strictObject({ kind: z.literal('field'), key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), anyOf: words }),
]);

const keys = z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).min(1).max(30);
/**
 * A group of open leads (#1175). Nothing here reads a field that can be hidden from a role, such as the budget: how many
 * are in a group would tell what it is.
 */
export const leadConditionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('source'), anyOf: keys }),
  z.strictObject({ kind: z.literal('status'), anyOf: keys }),
  z.strictObject({ kind: z.literal('temperature'), anyOf: z.array(z.enum(['HOT', 'WARM', 'COLD'])).min(1).max(3) }),
  z.strictObject({ kind: z.literal('city'), anyOf: words }),
  z.strictObject({ kind: z.literal('label'), anyOf: words }),
  /** Added in the last days, or (`not`) before that. */
  z.strictObject({ kind: z.literal('added'), days, not: z.boolean().default(false) }),
]);

export const segmentSchema = z.strictObject({ all: z.array(conditionSchema).min(1, 'Say who belongs to the group').max(10) });
/** Without a condition: every open lead of the shop. */
export const leadSegmentSchema = z.strictObject({ of: z.literal('leads'), all: z.array(leadConditionSchema).max(10) });

export type SegmentCondition = z.infer<typeof conditionSchema>;
export type LeadCondition = z.infer<typeof leadConditionSchema>;
export type CustomerSegment = z.infer<typeof segmentSchema>;
export type LeadSegment = z.infer<typeof leadSegmentSchema>;
export type SegmentDefinition = CustomerSegment | LeadSegment;
export const ofLeads = (definition: SegmentDefinition): definition is LeadSegment => 'of' in definition;

export function readSegment(input: unknown): SegmentDefinition {
  const parsed = ((input as { of?: unknown } | null)?.of === undefined ? segmentSchema : leadSegmentSchema).safeParse(input);
  if (!parsed.success) throw new BadRequestException({ code: 'SEGMENT_NOT_VALID', message: parsed.error.issues[0]!.message });
  return parsed.data;
}
