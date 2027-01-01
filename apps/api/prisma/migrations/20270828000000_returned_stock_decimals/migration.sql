-- 20270827000000_guest_house_four_decimals went live before this column existed there, so the live copy of it left the
-- column out. Where it ran in full this changes nothing.
ALTER TABLE "customer_return_items" ALTER COLUMN "stocked_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "customer_return_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, unit_price, stocked_quantity ON "customer_return_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'unit_price:2', 'stocked_quantity:3');
