-- E-way bills for exports (accounting roadmap 2, slice 9.3b): billed to "Other Country" (state 99) and delivered to the
-- port of export, so the state goods are actually delivered to is kept apart from the bill-to state.
ALTER TABLE "eway_bills" ADD COLUMN IF NOT EXISTS "actual_to_state_code" TEXT;
