# Reversed customer receipts

A payment recorded by mistake is taken back with `POST /api/v1/payments/:id/reverse` and a reason. It needs the
`billing:write` permission (Owner, Admin and Accountant hold it), and on the phone a fresh "confirm it is you".

## What happens

- The receipt keeps its number and is marked **Reversed**, with who did it, when and why.
- Its invoice is owed the money again: part paid, or issued when nothing else settles it. It can take another payment.
- With active books the receipt's voucher is reversed, dated today, so a closed period is not touched.
- Statements, the day closing, reports and the home figures count it no more.

## When it is refused

| Code | Why | Instead |
| --- | --- | --- |
| `ALREADY_REVERSED` | It was taken back before | Nothing to do |
| `MADE_BY_PAYMENT_ENTRY` | A payment entry made it | Undo the allocation on the payment entry |
| `TILL_BILL` | It belongs to a counter sale | Take the goods back with a return |
| `MONEY_HANDED_BACK` | More was handed back for returns than would stay paid, on the invoice or on all invoices of its order | - |
| `INVOICE_VOID` | Its invoice is void | - |

## What support is asked about

- **Reminders do not start again by themselves.** A reminder run that ended when the invoice was paid stays ended.
- **The customer is not told.** An email of the receipt that was still waiting is not sent any more.
- **A day closing that was submitted keeps its figures.** One that is still open follows at once.
- **A bank line matched to the receipt stays matched.** The reversing line is open in the bank reconciliation.
- **Not matched yet, the receipt and its reversal are both open and cancel each other out.** With a right and a wrong
  receipt of the same amount the bank line is usually left for a person: pick the right one by hand. When only the
  reversed receipt has that amount, the line can be matched to it by itself: undo that match once the right one is there.
- **Zoho Books, Shopify and WooCommerce keep the payment they were given.** Correct it there by hand. A linked Google
  Sheet follows by itself.
- **A Razorpay payment link that ended with the payment is not made again.** One that is still open follows the amount.
- **A Razorpay payment whose receipt was reversed is not recorded again by the next import.** Record it by hand on the
  right invoice.
- **Programs connected by webhook are not told.** There is a message for an invoice that was paid, and none for one that is
  owed again.
- **Credit from a return stays free.** The invoice is owed in full again; the credit can be set against it.

## Before going back to an older version

Older code counts a receipt reversed this way as received again in statements, the day closing, reports and the home
figures, although its invoice and the books stay right. List these receipts first:

```sql
SELECT s.company_id, s.shop_name, r.receipt_number, r.receipt_date, r.amount, r.reversed_at, r.reversal_reason
FROM payment_receipts r
JOIN shops s ON s.id = r.shop_id
WHERE r.reversed_at IS NOT NULL AND r.payment_entry_id IS NULL
ORDER BY s.company_id, r.reversed_at;
```
