# Email through Amazon SES

The product's own mail goes from `no-reply@softdigitconsulting.com` through Amazon SES in Mumbai (`ap-south-1`). Replies go to the `office@softdigitconsulting.com` inbox, which stays on Zoho.

## What goes from no-reply

| Mail | Sender |
|---|---|
| Password reset, welcome, billing and renewal notices, platform alerts, backup delivery | `no-reply@softdigitconsulting.com` |
| Team invitation from a workspace with no sender of its own | `"<Company> via Softdigit" <no-reply@…>`, replies go to the person who invited |
| Team invitation from a workspace with a verified sender | That workspace's sender |
| Quotes, invoices, reminders and other documents | The workspace's own sender (required) |

The code is provider-neutral: it speaks SMTP, so moving to another provider is a change to `apps/api/.env` only.

## Settings (`apps/api/.env`)

```
SMTP_HOST=email-smtp.ap-south-1.amazonaws.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<SES SMTP username>
SMTP_PASS=<SES SMTP password>
MAIL_FROM=no-reply@softdigitconsulting.com
MAIL_REPLY_TO=office@softdigitconsulting.com
```

`SMTP_USER` and `SMTP_PASS` are the "SMTP credentials" from the SES console. They are not an email address and not the IAM secret key. Because the username is not an address, `MAIL_FROM` is required: production refuses to start without it.

## One-time setup

### 1. Verify the domain in SES

SES console, region **Asia Pacific (Mumbai)** > Identities > Create identity.

- Identity type: Domain, `softdigitconsulting.com`
- Use a custom MAIL FROM domain: `bounce.softdigitconsulting.com`
- DKIM: Easy DKIM, RSA 2048

### 2. DNS records (Cloudflare, every record "DNS only", not proxied)

| Type | Name | Value | Why |
|---|---|---|---|
| CNAME x3 | `<token>._domainkey` | `<token>.dkim.amazonses.com` (copy the three from SES) | Signs mail as the domain (DKIM) |
| MX | `bounce` | `10 feedback-smtp.ap-south-1.amazonses.com` | Bounce handling |
| TXT | `bounce` | `v=spf1 include:amazonses.com ~all` | SPF for SES mail |
| TXT | `@` | `v=spf1 include:zoho.in ~all` | SPF for the Zoho inboxes |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:office@softdigitconsulting.com` | Reports on who sends as the domain |

Also confirm Zoho's own DKIM record exists (Zoho Admin > Email Authentication), so mail written from the Zoho inboxes keeps passing.

After about two weeks of clean DMARC reports, change `p=none` to `p=quarantine`.

Check from a terminal:

```powershell
Resolve-DnsName -Type TXT _dmarc.softdigitconsulting.com
```

```powershell
Resolve-DnsName -Type MX bounce.softdigitconsulting.com
```

SES shows the identity as **Verified** once the DKIM records are found.

### 3. Leave the sandbox

A new SES account can only send to addresses verified in SES, 200 a day. SES console > Account dashboard > Request production access.

- Mail type: Transactional
- Website: `https://softdigitconsulting.com`
- Use case, for example:

  > SoftdigitIMS is an inventory and accounting web app for small businesses. We send only transactional email to our own registered users: password resets, team invitations, sign-up and billing notices, and system alerts. We send no marketing or bulk mail and never use bought lists. Recipients are users who created an account or were invited by a colleague. Bounces and complaints are handled by the SES account-level suppression list, and we review them through SES event notifications. Expected volume is under 1,000 emails a day.

Approval usually takes about a day.

### 4. Turn on the suppression list

SES console > Configuration > Suppression list > Account-level settings: enable for **Bounces and complaints**. SES then stops sending to addresses that bounced or complained, which protects the account's standing.

### 5. Create the sending credentials

SES console > SMTP settings > Create SMTP credentials. This creates an IAM user that can only send mail. The password is shown once; store it in the password manager.

### 6. Put the settings on the server

Back up `apps/api/.env`, set the values from "Settings" above, restart the API, and check the log line `SMTP ready (email-smtp.ap-south-1.amazonaws.com:587…)`. To go back, restore the backup and restart.

## Checking a setup

```
cd apps/api
npm run verify:smtp -- --send you@example.com
```

Before production access is granted, `you@example.com` must be verified in SES (Identities > Create identity > Email address).

In the received mail (Gmail: ⋮ > Show original) check:

- From is `no-reply@softdigitconsulting.com`, Reply-To is `office@softdigitconsulting.com`
- SPF: PASS, DKIM: PASS with `softdigitconsulting.com`, DMARC: PASS

SES test addresses that never hurt the account's standing: `success@simulator.amazonses.com`, `bounce@simulator.amazonses.com`, `complaint@simulator.amazonses.com`.

## Workspace addresses

A workspace on Pro or Plus can claim its own address, `name@mail.softdigitconsulting.com`, in Settings > Customization > Email Notifications > Sender Email. Its quotes, invoices, reminders and invitations then go from that address through the same SES account. There is no mail server for the customer to connect.

Turn it on with one more setting, only after the SMTP settings above point at SES:

```
WORKSPACE_MAIL_DOMAIN=mail.softdigitconsulting.com
```

Unset, the feature is off and the card is hidden. A mailbox provider such as Zoho cannot do this: it only sends from its own mailbox.

How it behaves:

| Rule | Detail |
|---|---|
| Who | Pro and Plus. The owner picks the name once; a different name later is a support change in the database. |
| Names | 3 to 30 lowercase letters or digits, dots or hyphens between words. Roles (`admin`, `support`, `billing`, `no-reply`), the platform's own name, banks, payment services, government bodies and well-known brands are refused. Names are unique across every workspace and never reused. |
| Daily cap | 200 emails a day on Pro, 500 on Plus, counted per recipient, by the Indian calendar day. The count is kept in Redis. |
| Replies | Go to the inbox the owner chose ("Replies go to"), until the in-app inbox receives mail for the address. |
| Own mail server | Still available. The switch "Send workspace mail from this address" chooses between the two. |
| Downgrade or pause | The address stops sending. If the workspace has its own mail server connected, mail goes from that instead. |

DNS and SES for the sub-domain:

- Sending works as soon as `softdigitconsulting.com` is verified in SES: a verified domain covers its sub-domains.
- For the workspace mail to build its own standing, separate from the main domain's, also create an SES identity for `mail.softdigitconsulting.com` with its own Easy DKIM records and MAIL FROM domain (`bounce.mail.softdigitconsulting.com`). Do this before many workspaces use it.
- The MX record for `mail` is part of "Receiving replies" below; without it nothing is received there.

## Delivery tracking

With this set up, the email log shows what happened to each sent document: **Delivered**, **Not delivered** (with the mail server's reason) or **Marked as spam**. A workspace that sends from its Softdigit address is counted, and paused by itself when too many of its emails bounce.

### Setup in AWS (region ap-south-1)

1. **SNS** > Topics > Create topic: type Standard, name `softdigit-ses-events`. Copy its ARN.
2. **SES** > Configuration sets > Create set: name `softdigit-events`.
3. In that set > Event destinations > Add destination:
   - Event types: Sends, Deliveries, Hard bounces, Complaints, Rejects
   - Destination: Amazon SNS, the topic from step 1
4. Put the two names in `apps/api/.env` and restart the API:

   ```
   SES_CONFIGURATION_SET=softdigit-events
   SES_EVENTS_TOPIC_ARN=arn:aws:sns:ap-south-1:<account id>:softdigit-ses-events
   ```

5. **SNS** > the topic > Create subscription: protocol HTTPS, endpoint `https://api.softdigitconsulting.com/api/v1/webhooks/ses/events`. Leave "raw message delivery" off. The API confirms the subscription by itself (step 4 must be done first); the status turns to Confirmed within a minute.

The webhook is a public URL. It acts only on messages for the topic in `SES_EVENTS_TOPIC_ARN` whose Amazon signature checks out, and each message once. With the settings unset it answers 404 and outgoing mail carries no tracking headers.

### Checking it

Send a test email to `bounce@simulator.amazonses.com` from the email log, then look at the log: the row turns to "Not delivered". `complaint@simulator.amazonses.com` gives "Marked as spam", `success@simulator.amazonses.com` gives "Delivered".

### In the Control Center

**Communications > No-reply mail** lists every email sent from `no-reply@`: the platform's own and workspaces' mail sent as "<Company> via SoftdigitIMS". Each row has the full recipient address, the type, the workspace and the status these events report (queued, sent, delivered, failed, blocked address, bounced, reported as spam). Opening one shows the sender, Reply-To, the timeline and, where it may be kept, the text: links are removed, outside images are not loaded, and it is shown in a sandboxed frame.

The text is never kept for codes, sign-in and reset links, security alerts, backups and team invitations. Quotations, RFQ invitations and supplier portal links carry a link that signs the recipient in, so their text is kept for the workspace but not shown in the Control Center. A workspace's email text is cleared after `EMAIL_BODY_RETENTION_DAYS` (90 days by default). Document emails (quotations, invoices and other documents) are kept for `EMAIL_LOG_RETENTION_DAYS` (400 days by default); all other mail, the platform's own and workspace mail such as invitations and payment reminders, for `SYSTEM_EMAIL_RETENTION_DAYS` (180 days by default).

**Communications > People** lists every address `no-reply@` reaches: user accounts, billing contacts, customers and suppliers that have been sent mail, blocked addresses and other recipients, with their tips and news choices, blocks, last email and 30-day count. A person's page shows every no-reply email they received.

Opening an email, opening a person and searching by a whole address are recorded in the platform audit trail.

### Automatic pause

| Rule | Value |
|---|---|
| Window | The last 7 days |
| Bounces | At least 5 emails to addresses that do not exist, and at least 5% of what the workspace sent |
| Spam complaints | At least 2, and at least 0.5% of what the workspace sent |

A full mailbox, or an address Amazon already refuses to mail (its suppression list), does not count. When a workspace is paused:

- its address stops sending; mail goes from its own mail server if it has connected one, otherwise sending fails with the reason;
- the owner sees "Paused" and the reason on the Softdigit address card;
- the platform admins get a notification and an email.

Resuming is a person's decision, through the platform API (signed in as a platform admin):

- `GET /api/v1/platform/workspace-mail`: every address with its status and last 7 days of counts
- `POST /api/v1/platform/workspace-mail/<company id>/resume`: lets it send again and resets its counts
- `POST /api/v1/platform/workspace-mail/<company id>/pause` with `{ "reason": "..." }`: pauses one by hand

## Receiving replies

With this set up, a customer's reply to a quote or invoice comes to the workspace's own address instead of going straight to the owner's inbox. The app keeps it as a conversation linked to the document it answers, with its attachments, and sends the owner a copy at the inbox they chose ("Replies go to"). Answering that copy writes directly to the customer.

Until it is set up, nothing changes: replies keep going to the owner's inbox and the app receives nothing.

### Setup in AWS (region ap-south-1)

Do the DNS step last. Until the MX record exists no mail arrives, so everything before it can be prepared and checked safely.

1. **SES** > Identities: verify `mail.softdigitconsulting.com` as its own identity (Easy DKIM, MAIL FROM `bounce.mail.softdigitconsulting.com`) if that was not done for workspace addresses.
2. **S3** > Create bucket `softdigit-inbound-mail` in ap-south-1, all public access blocked. Add a lifecycle rule that deletes objects after 30 days (the app keeps what it needs). Bucket policy, so SES may write to it:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Principal": { "Service": "ses.amazonaws.com" },
       "Action": "s3:PutObject",
       "Resource": "arn:aws:s3:::softdigit-inbound-mail/*",
       "Condition": { "StringEquals": { "AWS:SourceAccount": "<account id>" } }
     }]
   }
   ```

3. **SNS** > Create topic `softdigit-ses-inbound` (Standard). Copy its ARN.
4. **SES** > Email receiving > Create rule set, set it active, and add one rule:
   - Recipient condition: `mail.softdigitconsulting.com`
   - Spam and virus scanning: on
   - Action: Deliver to S3 bucket `softdigit-inbound-mail`, object key prefix `inbound/`, SNS topic `softdigit-ses-inbound`
5. **IAM** > a user that may only read that bucket (`s3:GetObject` on `arn:aws:s3:::softdigit-inbound-mail/*`), with an access key.
6. Settings in `apps/api/.env`, then restart the API:

   ```
   SES_INBOUND_TOPIC_ARN=arn:aws:sns:ap-south-1:<account id>:softdigit-ses-inbound
   MAIL_INBOUND_BUCKET=softdigit-inbound-mail
   MAIL_INBOUND_REGION=ap-south-1
   MAIL_INBOUND_ACCESS_KEY_ID=<read-only key id>
   MAIL_INBOUND_SECRET_ACCESS_KEY=<read-only secret>
   ```

7. **SNS** > the topic > Create subscription: HTTPS, `https://api.softdigitconsulting.com/api/v1/webhooks/ses/inbound`, raw message delivery off. It confirms itself.
8. **Cloudflare DNS**, last: `mail` MX `10 inbound-smtp.ap-south-1.amazonaws.com` (DNS only). Only the `mail` sub-domain; the main domain's MX stays with Zoho.

From step 6 on, outgoing workspace mail carries the workspace address as its Reply-To, so do steps 6 to 8 together.

### What is kept and what is not

| Rule | Detail |
|---|---|
| Kept | Mail to a claimed address (a paused address still receives), from any sender, that passes Amazon's spam and virus checks |
| Discarded | Spam, viruses, mail for a name nobody holds, mail forged in the name of a domain that asks for forgeries to be refused, messages over 30 MB |
| Conversation | A reply joins the conversation of the document or message it answers; otherwise a recent one (30 days) with the same sender and subject; otherwise a new one |
| Attachments | Up to 20 per message, 15 MB each, 25 MB together. Files that run when opened (`.exe`, `.js`, `.bat` and the like) are never kept. They count towards the workspace's storage. |
| Daily limit | 300 received messages a day per workspace; more are discarded |
| Owner's copy | Sent from the workspace address with the customer as Reply-To; attachments included up to 10 MB. Not sent for the owner's own mail to the address. |
| Originals | Stay in the S3 bucket until its lifecycle rule deletes them |

The webhook is a public URL with the same protection as the delivery events one: only signed messages for the topic in `SES_INBOUND_TOPIC_ARN`, each once, and only objects in `MAIL_INBOUND_BUCKET` are ever read.

Reading conversations inside the app, and answering from it, comes with the inbox screen (the next slice). Until then the owner's copy is how a reply is seen.

## Limits worth knowing

- A message, with attachments, can be at most 40 MB.
- Cost is about $0.10 per 1,000 emails plus $0.12 per GB of attachments.
- SES reviews an account when bounces pass 5% or complaints pass 0.1%, and can pause sending above 10% and 0.5%.
