import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, isGone } from '@/lib/kit/step-rules';

export type DamageReportFacts = { id: string; damageNumber: string; status: string; damagedQuantity: number; product?: { productCode: string; uom?: string } | null };
export type DamageReportAction = 'post' | 'change' | 'delete';

const isDraft = ({ status }: Pick<DamageReportFacts, 'status'>): boolean => status === 'DRAFT';
/** Why a report can no longer be changed, or null while it can. */
export const damageIsOver = (report: Pick<DamageReportFacts, 'damageNumber' | 'status'>): string | null => (isDraft(report) ? null : `${report.damageNumber} is posted, so it can’t be changed.`);

const goods = ({ damagedQuantity, product }: DamageReportFacts) => [damagedQuantity, product?.uom, product ? `of ${product.productCode}` : null].filter(Boolean).join(' ');

export const DAMAGE_REPORT_ACTIONS: readonly RecordAction<DamageReportFacts, DamageReportAction>[] = [
  {
    id: 'post',
    label: 'Post damage report',
    icon: 'checkmark',
    when: isDraft,
    may: needs('damage:create'),
    step: {
      ask: (report) => ({ title: `Post ${report.damageNumber}?`, message: `${goods(report)} goes out of stock. This can’t be undone.`, confirmLabel: 'Post damage report', tone: 'danger' }),
      done: ({ damageNumber }) => `${damageNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  { id: 'change', label: 'Change', icon: 'create-outline', isAside: true, when: isDraft, may: needs('damage:create') },
  {
    id: 'delete',
    label: 'Delete draft',
    icon: 'trash-outline',
    tone: 'danger',
    when: (report, { serverCan }) => isDraft(report) && serverCan('delete-stock-drafts'),
    may: needs('damage:create'),
    step: {
      ask: ({ damageNumber }) => ({ title: `Delete ${damageNumber}?`, message: 'Nothing has left the stock yet. This can’t be undone.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ damageNumber }) => `${damageNumber} deleted`,
      stands: isGone,
      isLast: true,
    },
  },
];
