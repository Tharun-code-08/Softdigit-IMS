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

export const segmentSchema = z.strictObject({ all: z.array(conditionSchema).min(1, 'Say who belongs to the group').max(10) });

export type SegmentCondition = z.infer<typeof conditionSchema>;
export type SegmentDefinition = z.infer<typeof segmentSchema>;

export function readSegment(input: unknown): SegmentDefinition {
  const parsed = segmentSchema.safeParse(input);
  if (!parsed.success) throw new BadRequestException({ code: 'SEGMENT_NOT_VALID', message: parsed.error.issues[0]!.message });
  return parsed.data;
}
