import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CheckoutShell, CheckoutView } from '@/components/checkout/CheckoutView';
import { limitsLine, lowerPlan, planFromParam } from '@/components/checkout/checkout-plan';
import { api } from '@/api/client';
import { useCheckoutPayment } from '@/hooks/use-checkout-payment';
import { useOrderQuote, type QuoteRequest } from '@/hooks/use-order-quote';
import { usePlanCatalogue } from '@/hooks/use-plan-catalogue';
import { apiData } from '@/lib/api-data';
import { EMPTY_BILLING_DETAILS, billingDetailsPayload, validateBillingDetails, type BillingDetailsErrors, type BillingDetailsForm } from '@/lib/billing-details';
import { refreshCurrentUser } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

const BACK = { to: '/welcome/plan', label: 'Back to plans' };

/** Our payment page at the plan step of sign-up: `/welcome/checkout?plan=pro|plus`. */
export function SignupCheckoutPage() {
  const [params] = useSearchParams();
  const plan = planFromParam(params.get('plan'));
  const view = usePlanCatalogue();
  if (!plan) return <Navigate to="/welcome/plan" replace />;
  if (view.version !== '2027') {
    if (!view.loading) return <Navigate to="/welcome/plan" replace />;
    return <CheckoutShell back={BACK}><p role="status" className="text-sm text-muted-foreground">Loading the plans…</p></CheckoutShell>;
  }
  return <SignupCheckout key={plan} plan={plan} initialCoupon={(params.get('coupon') ?? '').toUpperCase()} />;
}

function SignupCheckout({ plan, initialCoupon }: { plan: 'PRO' | 'PLUS'; initialCoupon: string }) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const carried = useLocation().state as { agreedToTerms?: boolean; marketingOptIn?: boolean } | null;
  const view = usePlanCatalogue();
  const entry = view.catalogue?.plans.find((p) => p.id === plan);
  const planName = entry?.name ?? plan;
  const [agreed, setAgreed] = useState(Boolean(carried?.agreedToTerms));
  const [coupon, setCoupon] = useState(initialCoupon);
  const [form, setForm] = useState<BillingDetailsForm>(EMPTY_BILLING_DETAILS);
  const [errors, setErrors] = useState<BillingDetailsErrors>({});
  const [checking, setChecking] = useState(false);
  const { pay, paying, outcome } = useCheckoutPayment();

  const request: QuoteRequest = { plan: lowerPlan(plan), billing: 'yearly', ...(coupon ? { couponCode: coupon } : {}) };
  const { quote, loading, error, refetch } = useOrderQuote(request, '/welcome/quote');

  async function enterWorkspace() {
    await refreshCurrentUser();
    toast.success('Payment received. Your plan is active.');
    navigate('/dashboard', { replace: true });
  }

  async function onPay(method: Parameters<typeof pay>[0]['method']) {
    if (!quote || !agreed) return;
    const found = validateBillingDetails(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const billingDetails = billingDetailsPayload(form, false);
    let done = false;
    await pay({
      plan: lowerPlan(plan),
      billing: 'yearly',
      method,
      expectedAmountPaise: quote.totalPaise,
      description: `${planName}, 1 year`,
      prefill: { name: user?.name, email: user?.email },
      orderEndpoint: '/welcome/checkout',
      orderBody: {
        plan: lowerPlan(plan), billing: 'yearly', agreedToTerms: true, marketingOptIn: carried?.marketingOptIn === true,
        ...(coupon ? { couponCode: coupon } : {}), ...(billingDetails ? { billingDetails } : {}),
      },
      verifyEndpoint: '/welcome/payment/verify',
      onSuccess: async () => {
        done = true;
        await enterWorkspace();
      },
    });
    if (!done) void refetch();
  }

  async function checkStatus() {
    setChecking(true);
    try {
      const state = apiData<{ stage: string }>(await api.get('/welcome/plan'));
      if (state.stage === 'DONE') await enterWorkspace();
      else toast.message('We have not received a confirmed payment yet. It can take a few minutes.');
    } catch {
      toast.error('Could not check the payment. Try again.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <CheckoutShell back={BACK}>
      <CheckoutView
        title={`Choose ${planName}`}
        planName={planName}
        planSub={<>{limitsLine(entry)}<span className="block">Starts as soon as the payment is confirmed.</span></>}
        quote={quote}
        loading={loading}
        quoteError={error}
        coupon={coupon}
        onCoupon={setCoupon}
        details={form}
        businessName={user?.workspaces?.find((w) => w.active)?.companyName}
        detailErrors={errors}
        onDetails={(next) => { setForm(next); setErrors({}); }}
        showEmail={false}
        consent={(
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={agreed} disabled={paying} onChange={(event) => setAgreed(event.target.checked)} />
            <span>I agree to the <Link className="underline" to="/terms" target="_blank">Terms of Service</Link> and <Link className="underline" to="/privacy" target="_blank">Privacy Policy</Link>.</span>
          </label>
        )}
        accepted={agreed}
        paying={paying}
        outcome={outcome}
        onPay={(method) => void onPay(method)}
        onCheckStatus={() => void checkStatus()}
        checking={checking}
      />
    </CheckoutShell>
  );
}

export default SignupCheckoutPage;
