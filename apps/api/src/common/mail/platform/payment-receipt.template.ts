import { renderNoticeEmail, type NoticeEmail } from '../design/notice';

/**
 * What a payment did to the subscription:
 * - first: the first paid plan (after the trial, or a new workspace);
 * - plan_changed: a different plan or billing cycle than the last payment;
 * - renewed: the same plan paid again.
 */
export type PaymentReceiptVariant = 'first' | 'plan_changed' | 'renewed';

export type PaymentReceiptContext = {
  variant: PaymentReceiptVariant;
  companyName: string;
  planName: string;
  billingCycle: string;
  amountDisplay: string;
  /** Formatted date the paid period runs to, when known. */
  paidUntil?: string;
  invoiceNumber?: string;
  /** For plan_changed: the plan and cycle before this payment, e.g. "Pro (Monthly)". */
  previousPlan?: string;
  /** Razorpay payment id, for reference. */
  paymentRef?: string;
  billingUrl: string;
};

/** Receipt for every successful subscription payment (email plan slice 5), with the invoice attached. */
export function paymentReceiptEmail(ctx: PaymentReceiptContext): NoticeEmail {
  const plan = `${ctx.planName} (${ctx.billingCycle})`;
  const invoiceLine = ctx.invoiceNumber
    ? `Invoice ${ctx.invoiceNumber} is attached to this email. You can also download it from the billing page in SoftdigitIMS.`
    : 'You can download the invoice from the billing page in SoftdigitIMS.';

  const base = {
    kind: 'billing' as const,
    subtitle: ctx.companyName,
    greetingName: ctx.companyName,
    salutation: 'Hi' as const,
    details: [
      ['Plan', plan],
      ['Previous plan', ctx.variant === 'plan_changed' ? (ctx.previousPlan ?? null) : null],
      ['Amount paid', ctx.amountDisplay],
      ['Paid until', ctx.paidUntil ?? null],
      ['Invoice', ctx.invoiceNumber ?? null],
      ['Payment reference', ctx.paymentRef ?? null],
    ] as Array<[string, string | null]>,
    button: { label: 'View billing', url: ctx.billingUrl },
    note: invoiceLine,
  };

  if (ctx.variant === 'first') {
    return {
      ...base,
      subject: `Your ${ctx.planName} plan is active – SoftdigitIMS`,
      title: `Welcome to ${ctx.planName}`,
      preheader: `Payment of ${ctx.amountDisplay} received. Your ${ctx.planName} plan is active${ctx.paidUntil ? ` until ${ctx.paidUntil}` : ''}.`,
      paragraphs: [
        `Thank you for subscribing. We received your payment of ${ctx.amountDisplay} and your ${ctx.companyName} workspace is now on ${plan}.`,
      ],
    };
  }

  if (ctx.variant === 'plan_changed') {
    return {
      ...base,
      subject: `Your plan changed to ${ctx.planName} – SoftdigitIMS`,
      title: `You are now on ${ctx.planName}`,
      preheader: `Payment of ${ctx.amountDisplay} received. ${ctx.companyName} is now on ${plan}.`,
      paragraphs: [
        `We received your payment of ${ctx.amountDisplay} and moved ${ctx.companyName} to ${plan}${ctx.previousPlan ? ` from ${ctx.previousPlan}` : ''}. The change applies straight away.`,
      ],
    };
  }

  return {
    ...base,
    subject: `Payment received: ${ctx.amountDisplay} – SoftdigitIMS`,
    title: 'Payment received',
    preheader: `Your ${ctx.planName} plan is paid${ctx.paidUntil ? ` until ${ctx.paidUntil}` : ''}.`,
    paragraphs: [
      `Thank you. We received your payment of ${ctx.amountDisplay} for ${plan}${ctx.paidUntil ? `, so your plan now runs until ${ctx.paidUntil}` : ''}.`,
    ],
  };
}

export function renderPaymentReceipt(ctx: PaymentReceiptContext) {
  return renderNoticeEmail(paymentReceiptEmail(ctx));
}
