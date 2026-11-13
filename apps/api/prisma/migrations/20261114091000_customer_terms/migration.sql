-- E21: customer fields the customer import carries: a separate shipping address,
-- a credit limit and payment terms. All nullable; existing rows are unchanged.
-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "credit_limit" DECIMAL(14,2),
ADD COLUMN     "payment_terms" TEXT,
ADD COLUMN     "shipping_address" TEXT;

ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_limit_nonnegative" CHECK ("credit_limit" IS NULL OR "credit_limit" >= 0);
