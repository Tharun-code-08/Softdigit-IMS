-- Subscription coupons: discount codes created in the Control Center and
-- entered at checkout (sign-up and in-app upgrade).

CREATE TABLE "subscription_coupons" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "discount_type" TEXT NOT NULL,
    "percent_off" INTEGER,
    "amount_off_paise" INTEGER,
    "max_redemptions" INTEGER,
    "plans" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "billing_cycles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "valid_from" TIMESTAMPTZ(6),
    "valid_until" TIMESTAMPTZ(6),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_email" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscription_coupons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "subscription_coupons_discount_type_check" CHECK ("discount_type" IN ('PERCENT', 'AMOUNT')),
    CONSTRAINT "subscription_coupons_percent_off_check" CHECK ("percent_off" IS NULL OR ("percent_off" BETWEEN 1 AND 100)),
    CONSTRAINT "subscription_coupons_amount_off_check" CHECK ("amount_off_paise" IS NULL OR "amount_off_paise" > 0),
    CONSTRAINT "subscription_coupons_max_redemptions_check" CHECK ("max_redemptions" IS NULL OR "max_redemptions" > 0)
);

CREATE UNIQUE INDEX "subscription_coupons_code_key" ON "subscription_coupons"("code");

ALTER TABLE "subscription_payments" ADD COLUMN "coupon_id" UUID;
CREATE INDEX "subscription_payments_coupon_id_idx" ON "subscription_payments"("coupon_id");
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_coupon_id_fkey"
    FOREIGN KEY ("coupon_id") REFERENCES "subscription_coupons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "signup_intents" ADD COLUMN "coupon_id" UUID;
ALTER TABLE "signup_intents" ADD CONSTRAINT "signup_intents_coupon_id_fkey"
    FOREIGN KEY ("coupon_id") REFERENCES "subscription_coupons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Platform-only table: only explicit system access sees it (CouponService runs with it).
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
BEGIN
  EXECUTE 'ALTER TABLE subscription_coupons ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_subscription_coupons_company ON subscription_coupons';
  EXECUTE format('CREATE POLICY rls_subscription_coupons_company ON subscription_coupons USING (%s) WITH CHECK (%s)', unscoped, unscoped);
  EXECUTE 'ALTER TABLE subscription_coupons FORCE ROW LEVEL SECURITY';
END $$;
