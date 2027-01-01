import { canCancelOnPortal, portalCan } from '@/lib/eway-bill';
import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type EwayBillFacts = {
  id: string;
  documentNumber: string;
  status: string;
  /** Who made its number. Null when somebody typed it. */
  provider: string | null;
  generatedAt: string | null;
  /** What the shop's connection to the GST portal can do. */
  portal?: { enabled: boolean; abilities?: readonly string[]; gstin?: string | null; testOnly?: boolean } | null;
};
export type EwayBillAction = 'generate' | 'record-number' | 'change-transport' | 'change-vehicle' | 'cancel';

const write = needs('shop:write', 'eway_bill:write');
const isDraft = ({ status }: EwayBillFacts) => status === 'DRAFT';
const isOnPortal = ({ status, provider }: EwayBillFacts) => status === 'GENERATED' && Boolean(provider);

export const EWAY_BILL_ACTIONS: readonly RecordAction<EwayBillFacts, EwayBillAction>[] = [
  {
    id: 'generate',
    label: 'Generate on the GST portal',
    icon: 'cloud-upload-outline',
    when: (bill) => isDraft(bill) && portalCan(bill.portal, 'generate'),
    may: write,
    step: {
      ask: ({ documentNumber, portal }) => ({
        title: `Generate the e-way bill of ${documentNumber}?`, message: `For ${portal?.gstin ?? 'your GSTIN'}.${portal?.testOnly ? ' This is the test portal, so it is not a real e-way bill.' : ''}`, confirmLabel: 'Generate',
      }),
      done: () => 'E-way bill generated',
      stands: inState('GENERATED'),
    },
  },
  { id: 'record-number', label: 'Record the portal’s number', icon: 'create-outline', when: isDraft, may: write, step: { done: () => 'Number recorded', stands: inState('GENERATED') } },
  { id: 'change-transport', label: 'Change vehicle or distance', icon: 'car-outline', isAside: true, when: isDraft, may: write },
  { id: 'change-vehicle', label: 'Change vehicle', icon: 'car-outline', isAside: true, when: (bill) => isOnPortal(bill) && portalCan(bill.portal, 'vehicle'), may: write },
  {
    id: 'cancel',
    label: (bill) => (isDraft(bill) ? 'Cancel the draft' : isOnPortal(bill) ? 'Cancel on the GST portal' : 'Cancel e-way bill'),
    icon: 'close-circle-outline',
    tone: 'danger',
    // The portal takes one back only for some hours. One whose number was typed is cancelled there by hand.
    when: (bill) => isDraft(bill) || (bill.status === 'GENERATED' && (!bill.provider || (portalCan(bill.portal, 'cancel') && canCancelOnPortal(bill.generatedAt)))),
    may: write,
    step: { done: () => 'E-way bill cancelled', stands: inState('CANCELLED') },
  },
];
