-- Deferred expense (accounting roadmap slice 6.4b): a supplier bill line for a service over a period (an annual
-- licence, insurance, a maintenance contract) is booked to Deferred Expense and recognized month by month into the
-- line's account, on the schedules of 6.4a.

ALTER TABLE supplier_bill_items ADD COLUMN IF NOT EXISTS service_start_date DATE;
ALTER TABLE supplier_bill_items ADD COLUMN IF NOT EXISTS service_end_date DATE;

-- A posted bill keeps its lines' service periods: its schedule was built from them.
DROP TRIGGER IF EXISTS supplier_bill_items_posted_guard ON supplier_bill_items;
CREATE TRIGGER supplier_bill_items_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{bill_header_id,account_id,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value,itc_eligible,service_start_date,service_end_date}', 'bill_header_id');
