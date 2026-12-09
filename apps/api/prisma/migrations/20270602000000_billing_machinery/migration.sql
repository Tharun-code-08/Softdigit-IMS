-- Billing machinery (pricing plan, PR 1): GST, upgrade credit, bonus months, deferred plan changes and credit notes.
-- Additive only: every new column is nullable or has a default, so the previous release keeps working on this schema.

-- Payments: the price breakdown worked out when the order is made, and the period the payment bought.
ALTER TABLE "subscription_payments"
    ADD COLUMN "net_paise" INTEGER,
    ADD COLUMN "tax_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "gst_percent" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "credit_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "discount_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "bonus_months" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "pricing_version" TEXT NOT NULL DEFAULT 'catalog-2026-01-tax-zero',
    ADD COLUMN "method" TEXT NOT NULL DEFAULT 'razorpay',
    ADD COLUMN "change_mode" TEXT NOT NULL DEFAULT 'legacy',
    ADD COLUMN "period_starts_at" TIMESTAMPTZ(6),
    ADD COLUMN "period_ends_at" TIMESTAMPTZ(6),
    ADD COLUMN "billing_details" JSONB,
    ADD COLUMN "refunded_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "refunded_at" TIMESTAMPTZ(6),
    ADD COLUMN "status_history" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "subscription_payments"
    ADD CONSTRAINT "subscription_payments_breakdown_check" CHECK (
        ("net_paise" IS NULL OR "net_paise" >= 0)
        AND "tax_paise" >= 0 AND "credit_paise" >= 0 AND "discount_paise" >= 0
        AND "gst_percent" BETWEEN 0 AND 100
        AND "bonus_months" BETWEEN 0 AND 24
        AND "refunded_paise" >= 0
    ),
    ADD CONSTRAINT "subscription_payments_method_check" CHECK ("method" IN ('razorpay', 'offline')),
    ADD CONSTRAINT "subscription_payments_change_mode_check" CHECK ("change_mode" IN ('legacy', 'now', 'at_renewal'));

-- Sign-up checkouts carry the same breakdown until the order is made.
ALTER TABLE "signup_intents"
    ADD COLUMN "net_paise" INTEGER,
    ADD COLUMN "tax_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "gst_percent" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "discount_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "bonus_months" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "billing_details" JSONB;

-- Coupons: a bonus-months coupon keeps the price and lengthens the paid period.
ALTER TABLE "subscription_coupons" ADD COLUMN "bonus_months" INTEGER;
ALTER TABLE "subscription_coupons" DROP CONSTRAINT "subscription_coupons_discount_type_check";
ALTER TABLE "subscription_coupons"
    ADD CONSTRAINT "subscription_coupons_discount_type_check" CHECK ("discount_type" IN ('PERCENT', 'AMOUNT', 'BONUS_MONTHS')),
    ADD CONSTRAINT "subscription_coupons_bonus_months_check" CHECK ("bonus_months" IS NULL OR ("bonus_months" BETWEEN 1 AND 24));

-- Invoices: GST split, place of supply, and credit notes (a refund is a CREDIT_NOTE row pointing at its invoice).
ALTER TABLE "subscription_invoices"
    ADD COLUMN "document_type" TEXT NOT NULL DEFAULT 'INVOICE',
    ADD COLUMN "related_invoice_id" UUID,
    ADD COLUMN "cgst_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "sgst_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "igst_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "gst_percent" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "place_of_supply" TEXT,
    ADD COLUMN "sac_code" TEXT,
    ADD COLUMN "seller_gstin" TEXT,
    ADD COLUMN "period_starts_at" TIMESTAMPTZ(6),
    ADD COLUMN "period_ends_at" TIMESTAMPTZ(6);

ALTER TABLE "subscription_invoices"
    ADD CONSTRAINT "subscription_invoices_related_invoice_id_fkey"
        FOREIGN KEY ("related_invoice_id") REFERENCES "subscription_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "subscription_invoices_document_type_check" CHECK ("document_type" IN ('INVOICE', 'CREDIT_NOTE')),
    ADD CONSTRAINT "subscription_invoices_gst_check" CHECK (
        "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "igst_paise" >= 0 AND "gst_percent" BETWEEN 0 AND 100
    );

-- Companies: what the workspace gave for GST invoices, and a plan change waiting for the current period to end.
ALTER TABLE "companies"
    ADD COLUMN "billing_details" JSONB,
    ADD COLUMN "pending_plan" "SubscriptionPlan",
    ADD COLUMN "pending_billing_cycle" "BillingCycle",
    ADD COLUMN "plan_switch_at" TIMESTAMPTZ(6);
