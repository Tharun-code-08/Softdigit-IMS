import { canCancelOnPortal, cleanVehicle, digitsOnly, isPastValidity, portalCan } from '@/lib/eway-bill';
import { needs, type ActionContext, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing } from '@/lib/kit/step-rules';

export type EwayBillFacts = {
  id: string;
  documentNumber: string;
  status: string;
  /** The portal's number. A draft has one of its own. */
  ewayBillNumber?: string;
  /** Who made its number. Null when somebody typed it. */
  provider: string | null;
  generatedAt: string | null;
  validUpto?: string | null;
  vehicleNumber?: string | null;
  cancelReason?: string | null;
  /** What the shop's connection to the GST portal can do. */
  portal?: { enabled: boolean; abilities?: readonly string[]; gstin?: string | null; testOnly?: boolean } | null;
};
export type EwayBillAction = 'generate' | 'record-number' | 'change-transport' | 'change-vehicle' | 'cancel';

const write = needs('shop:write', 'eway_bill:write');
const isDraft = ({ status }: EwayBillFacts) => status === 'DRAFT';
export const isOnPortal = ({ status, provider }: EwayBillFacts) => status === 'GENERATED' && Boolean(provider);
/** The portal takes one back only for some hours. */
const canCancelThere = (bill: EwayBillFacts) => portalCan(bill.portal, 'cancel') && canCancelOnPortal(bill.generatedAt);

const NUMBER_TYPED = 'Somebody else has recorded a number for it meanwhile.';
/** With a typed number it is one's own step only when this very number stands on the bill. */
export const recordedAs = (number: string) => (bill: EwayBillFacts | null): Standing => {
  if (bill?.status !== 'GENERATED') return 'open';
  return bill.ewayBillNumber === digitsOnly(number) ? 'done' : 'other';
};
/** One's own doing only with the same words. The server writes the reason of the portal before them: "Duplicate: typed twice". */
export const cancelledAs = (why: string) => (bill: EwayBillFacts | null): Standing => {
  if (bill?.status !== 'CANCELLED') return 'open';
  const said = bill.cancelReason ?? '';
  return said === why || said.endsWith(`: ${why}`) ? 'done' : 'other';
};
/** The vehicle can change again and again, so only the new one tells. `vehicleChangeProblems` refuses the one it has. */
export const movedTo = (vehicleNumber: string) => (bill: EwayBillFacts | null): Standing => (bill !== null && cleanVehicle(bill.vehicleNumber ?? '') === cleanVehicle(vehicleNumber) ? 'done' : 'open');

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
      stands: (bill) => (bill?.status !== 'GENERATED' ? 'open' : isOnPortal(bill) ? 'done' : 'other'),
      other: NUMBER_TYPED,
    },
  },
  { id: 'record-number', label: 'Record the portal’s number', icon: 'create-outline', when: isDraft, may: write, step: { done: () => 'Number recorded', stands: inState('GENERATED'), other: NUMBER_TYPED } },
  { id: 'change-transport', label: 'Change vehicle or distance', icon: 'car-outline', isAside: true, when: isDraft, may: write },
  {
    id: 'change-vehicle',
    label: 'Change vehicle',
    icon: 'car-outline',
    isAside: true,
    when: (bill) => isOnPortal(bill) && portalCan(bill.portal, 'vehicle') && !isPastValidity(bill.validUpto),
    may: write,
    step: { done: () => 'Vehicle changed', isRepeatable: true },
  },
  {
    id: 'cancel',
    label: (bill) => (isDraft(bill) ? 'Cancel the draft' : isOnPortal(bill) ? 'Cancel on the GST portal' : 'Cancel e-way bill'),
    icon: 'close-circle-outline',
    tone: 'danger',
    // One whose number was typed is cancelled on the portal by hand.
    when: (bill) => isDraft(bill) || (bill.status === 'GENERATED' && (!bill.provider || canCancelThere(bill))),
    may: write,
    // A window asks why. What is said about somebody else who was faster comes from `cancelledAs`.
    step: { done: () => 'E-way bill cancelled', stands: inState('CANCELLED'), other: 'Somebody else has cancelled it meanwhile.', isFresh: true },
  },
];

/** What is done on the portal's own page, as the phone cannot do it. Only for whoever could do it here. */
export function ewayHint(bill: EwayBillFacts, now: ActionContext): string | null {
  if (now.isReadOnly || !write(now) || !isOnPortal(bill)) return null;
  const hints = [
    isPastValidity(bill.validUpto) ? 'It is past its validity, so its vehicle can’t be changed.' : portalCan(bill.portal, 'vehicle') ? null : 'Change the vehicle on ewaybillgst.gov.in.',
    !canCancelOnPortal(bill.generatedAt) ? 'The portal cancels an e-way bill only within 24 hours of generating it.' : portalCan(bill.portal, 'cancel') ? null : 'Cancel it on ewaybillgst.gov.in, within 24 hours of generating it.',
  ].filter((hint) => hint !== null);
  return hints.length > 0 ? hints.join(' ') : null;
}
