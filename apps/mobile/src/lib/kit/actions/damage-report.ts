import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type DamageReportFacts = { id: string; damageNumber: string; status: string; damagedQuantity: number; product?: { productCode: string; uom?: string } | null };
export type DamageReportAction = 'post';

const goods = ({ damagedQuantity, product }: DamageReportFacts) => [damagedQuantity, product?.uom, product ? `of ${product.productCode}` : null].filter(Boolean).join(' ');

export const DAMAGE_REPORT_ACTIONS: readonly RecordAction<DamageReportFacts, DamageReportAction>[] = [
  {
    id: 'post',
    label: 'Post damage report',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: needs('damage:create'),
    step: {
      ask: (report) => ({ title: `Post ${report.damageNumber}?`, message: `${goods(report)} goes out of stock. This can’t be undone.`, confirmLabel: 'Post damage report', tone: 'danger' }),
      done: ({ damageNumber }) => `${damageNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
];
