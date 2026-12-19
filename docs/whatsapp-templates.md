# WhatsApp message templates

The scheduled messages (daily summary, low stock, overdue payments) are written by us only when the person has sent a
message in the last 24 hours. Otherwise Meta delivers approved templates only, and their wording is edited in Meta's
WhatsApp Manager, not in this repository.

## More wordings for the daily summary

Create each as **category Utility, language English (en)**, with the same header and five values as
`daily_business_summary`, in this order: header {{1}} company; body {{1}} day, {{2}} orders, {{3}} revenue,
{{4}} low-stock items, {{5}} overdue invoices. Once approved, list the names on the server and restart:

```
WHATSAPP_SUMMARY_TEMPLATES=daily_business_summary,daily_summary_morning,daily_summary_numbers
```

### daily_summary_morning

Header: `Good morning, {{1}} ☀️`

```
Here is how {{1}} went for you.

Sales orders: {{2}}
Sales value: ₹{{3}}
Items running low: {{4}}
Invoices overdue: {{5}}

Reply "low stock" or "overdue" and I will show you the details.
```

### daily_summary_numbers

Header: `{{1}}: your day in numbers 📊`

```
For {{1}} you took {{2}} sales orders worth ₹{{3}}.

To look at: {{4}} items are running low and {{5}} invoices are overdue.

Ask me anything about these, any time.
```

A header, its wording plus the value, may not run past 60 characters (Meta refuses it with #132005 "Translated text
too long"). The server shortens a company or person name in a header to 32 characters, so keep a header's own wording
under about 26 characters.

Meta may move a template to the Marketing category if it reads as promotion; keep them about the person's own figures.
