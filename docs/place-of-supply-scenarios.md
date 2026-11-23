# Place of supply: scenarios for CA review (B2.3c)

**Status:** draft, waiting for review by a Chartered Accountant. Nothing in this document changes how
the app taxes sales until the review is done and the answers below are filled in.

**Why:** the place of supply decides whether a sale is charged CGST + SGST (same state) or IGST (another
state). Getting it wrong means tax paid to the wrong government, which the buyer may not be able to claim
back. B2.3 lets customers have several addresses (branches, warehouses, sites) and lets an invoice name a
billing and a shipping address. Sometimes goods are also shipped to someone other than the buyer. The
app needs a written rule for each case.

**How the app works today:**
1. A place of supply typed on the document wins.
2. Otherwise, the customer's GSTIN state.
3. Otherwise, the state in the customer's address.
4. Otherwise, the shop's own state.

At the POS counter, an unregistered buyer is always taxed at the shop's state. Exports go outside India
(96). An SEZ supply goes to the SEZ unit's state, and is always IGST.

Abbreviations: **PoS** = place of supply; **IGST Act** = Integrated Goods and Services Tax Act, 2017.

---

## Goods

| # | Scenario | Example | Law (IGST Act) | Today | Proposed rule | Question for the CA |
|---|---|---|---|---|---|---|
| G1 | **We deliver** the goods to the buyer's own address | Seller in Karnataka sends goods by its truck to the buyer's Pune warehouse | s.10(1)(a): where the movement ends | Buyer's GSTIN state, else address state | **The ship-to address's state** (the buyer's address the invoice ships to); without one, as today | If the buyer is registered in Maharashtra but the goods go to its Gujarat branch (also a GSTIN), is PoS Gujarat (where movement ends)? Should the invoice then carry the Gujarat GSTIN? |
| G2 | **Buyer collects and moves** the goods | Buyer's transporter collects from the Bengaluru shop and takes them to Chennai | s.10(1)(a): movement by the recipient ends at its place | Buyer's GSTIN state | **The ship-to address's state if given; else the buyer's GSTIN state** | Confirm that a buyer collecting goods for its own place in another state is s.10(1)(a), not s.10(1)(c) (no movement), and so IGST. |
| G3 | **Bill-to / ship-to**: goods go to a third party on the buyer's instruction | A Delhi buyer asks the Karnataka seller to ship directly to the buyer's customer in Kerala | s.10(1)(b): deemed received by the buyer; PoS = **buyer's principal place of business** | Not supported (the ship-to would wrongly decide it) | **The buyer's (bill-to's) GSTIN state, else its main address state**, whatever the ship-to. The invoice records the third party as the consignee. | Confirm "principal place of business" = the state of the buyer's GSTIN used on the invoice. What if the buyer is unregistered: its address state? Should the e-way bill show the ship-to? |
| G4 | **No movement**: goods handed over where they are | Machine sold while lying in the buyer's own premises (on hire before) | s.10(1)(c): where the goods are at delivery | Buyer's GSTIN state | **Entered by hand** (the user types the PoS); the app flags these documents | Is it acceptable that the app asks for the PoS by hand here rather than guessing? |
| G5 | **Installed or assembled at site** | Lift installed at the buyer's building in Hyderabad | s.10(1)(d): where it is installed | Buyer's GSTIN state | **The ship-to (site) address's state**, with the scenario recorded as "installation" | Confirm that using the site address's state is right even when the buyer's GSTIN is in another state. |
| G6 | **Over the counter, unregistered buyer** | Walk-in customer at the Bengaluru POS | s.10(1)(a)/(c): handed over at the shop | Shop's state | **No change**: shop's state | — |
| G7 | **Over the counter, registered buyer from another state** | A Goa business buys at the Bengaluru counter and carries the goods to Goa | s.10(1)(a): movement by the recipient ends in Goa | Buyer's GSTIN state (IGST) | **No change**: buyer's GSTIN state | Confirm, or should a counter sale always be CGST + SGST at the shop's state? |
| G8 | **Export** | Goods shipped to Dubai | s.11: outside India (96); zero-rated, s.16 | Outside India (96) | **No change** | — |
| G9 | **Supply to an SEZ** | Goods to a unit in a Chennai SEZ | s.7(5)(b): always inter-state; PoS = the unit's state | SEZ unit's state, IGST | **No change** | — |
| G10 | **Goods on a conveyance** | Goods sold while on board a ship or train | s.10(1)(e): where the goods were taken on board | Not handled | **Entered by hand** | Rare for our users; is "by hand" acceptable? |

## Services

| # | Scenario | Law (IGST Act) | Today | Proposed rule | Question for the CA |
|---|---|---|---|---|---|
| S1 | **General rule, registered recipient** | s.12(2)(a): recipient's location | Customer's GSTIN state | **No change** (the GSTIN on the bill-to address used) | If the bill-to address has its own GSTIN (a branch), is the branch's state the PoS? |
| S2 | **General rule, unregistered recipient** | s.12(2)(b): address on record, else supplier's location | Customer's address state, else shop's | **No change**, using the bill-to address | — |
| S3 | **Specific services** (immovable property s.12(3), restaurant s.12(4), training s.12(5), events s.12(6–7), transport s.12(8–10), telecom s.12(11), banking s.12(12), insurance s.12(13), advertising s.12(14)) | Their own rules | Treated as the general rule | **Entered by hand**; the app flags service lines as needing a PoS when the product is marked as one of these | Which of these do our users commonly sell? We could add rules for the frequent ones (e.g. s.12(3) by property location). |

## What the app will record

- Each invoice will store **which scenario applied** (G1–G10, S1–S3, or "entered by hand"), next to its place
  of supply. It will also store the billing address, the shipping address, and the consignee (for G3).
- The PoS shown on the invoice, the e-invoice and GSTR-1 will be the one stored. Documents already made are
  never changed.

## Questions to answer before release

1. G1/G2: when the ship-to is the buyer's own branch with its own GSTIN, should the **invoice be issued to
   that branch's GSTIN** (the branch is the recipient), or to the head office GSTIN with PoS = branch state?
2. G3: confirm the bill-to/ship-to rule and what the e-way bill should show as consignee.
3. G7: confirm counter sales to registered out-of-state buyers are IGST.
4. S3: which specific service rules matter for our users?
5. Anything missing for a retail, wholesale or distribution business?

**Reviewed by:** _______________ (CA, membership no. ________) **Date:** __________

**Answers / changes:**

_(to be filled in by the reviewer)_
