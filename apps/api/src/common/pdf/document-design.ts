import { UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';

export const documentKinds = ['invoice', 'purchase-order', 'goods-receipt', 'goods-issue'] as const;
export const placeholders = ['companyName', 'documentNumber', 'documentDate'] as const;
const text = z.string().max(2000).refine((value) => {
  if (/[<>]/.test(value) || [...value].some((character) => character.charCodeAt(0) < 9)) return false;
  const rest = value.replace(/\{\{(companyName|documentNumber|documentDate)\}\}/g, '');
  return !/[{}]/.test(rest);
}, 'Only plain text and reviewed placeholders are supported');
export const designSchema = z.object({
  header: text,
  footer: text,
  terms: text,
  density: z.enum(['comfortable', 'compact']),
}).strict();
export type DocumentDesign = z.infer<typeof designSchema>;
export const defaultDesign: DocumentDesign = { header: '', footer: '', terms: '', density: 'comfortable' };
export function parseDesign(input: unknown): DocumentDesign {
  const parsed = designSchema.safeParse(input);
  if (!parsed.success) throw new UnprocessableEntityException(parsed.error.flatten());
  return parsed.data;
}
export function expandText(text: string, values: Record<string, unknown>): string {
  return text.replace(/\{\{(companyName|documentNumber|documentDate)\}\}/g, (_, key: string) => String(values[key] ?? ''));
}
