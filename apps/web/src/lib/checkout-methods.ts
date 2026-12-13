/**
 * The ways to pay offered on our payment page. Each opens Razorpay's window on that method only; card, bank and UPI
 * details are entered there, never on our page. Only methods activated on the Razorpay account belong here.
 */
export type CheckoutMethod = 'card' | 'upi' | 'netbanking';

export const CHECKOUT_METHODS: { id: CheckoutMethod; name: string; detail: string; next: string }[] = [
  { id: 'card', name: 'Card', detail: 'Visa, Mastercard, RuPay', next: 'Card number, expiry and OTP are entered in Razorpay’s secure window. SoftdigitIMS never sees them.' },
  { id: 'upi', name: 'UPI', detail: 'Any UPI app, or scan a QR code', next: 'Razorpay’s secure window shows your UPI apps or a QR code.' },
  { id: 'netbanking', name: 'Netbanking', detail: 'Indian banks', next: 'Razorpay’s secure window lists the banks, then takes you to yours.' },
];
