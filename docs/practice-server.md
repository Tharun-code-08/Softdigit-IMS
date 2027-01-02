# The practice server

One small AWS machine with made-up data. Test builds of the phone app talk to it, so trying a change never writes
into a real shop. It is separate from production: its own machine, database, keys and address.

## What it is

| Part | Choice |
|---|---|
| Machine | t3a.medium (2 CPU, 4 GB, 8 GB swap), Ubuntu 24.04, 30 GB, Mumbai |
| Web address | An AWS CloudFront address with HTTPS; no DNS record is needed |
| Database, queue | PostgreSQL 15 and Redis 7 on the same machine |
| Mode | `NODE_ENV=staging`: emails are captured, not sent; sign-in codes are one private test code |
| Outgoing calls | The API can reach nothing outside the machine (no SMS, mail, WhatsApp or payments). Ask AI goes through `ai-door.mjs`, see below |
| Access | No SSH. Commands go through AWS Systems Manager. Only our web address is served |
| Cost | About $24 a month while it runs (machine about $18, disk about $3, fixed address about $4), before tax. Each deploy adds about 5 cents for the machine that builds |

Stopping it (`stop`) leaves about $6 a month for the disk and the address. A $30 monthly budget, over the costs
tagged `Project=softdigit-practice`, sends alerts at $27 and $30 to the same people as the test budget. Taxes such
as GST are billed on top and are not in the tagged costs. The `Project` cost allocation tag must stay active in the
billing settings, or the budget sees nothing.

## Ask AI

Questions go to DeepSeek V3.2 and photos to Kimi K3.1, both in Amazon Bedrock in our own account, in Mumbai. The API hands them to a
small helper on the same machine, `scripts/practice-server/ai-door.mjs`, which lets these two models through and nothing else. It makes a
short pass from the machine's role for each question, so there is no key to keep.

All of it together may cost $10 in a month of India. Every deploy sets that limit (`AI_MONTH_CENTS` in `deploy.sh`) before the API starts.
Past it the app refuses each question until the next month; a question that is being answered may run a little over. Tax comes on top, and
these costs are not in the $30 budget above, as Bedrock's calls carry no tag. Speech is off.

Photograph only made-up papers here. After a change of the two models, run `setup` once, as the rights of the machine name them.

## Using it

Run from any worktree of this repository. The AWS command line needs the profile `softdigit`
(or `PRACTICE_AWS_PROFILE`).

| Command | What it does |
|---|---|
| `node scripts/practice-server/run.mjs setup` | Creates what is missing. Safe to run again |
| `node scripts/practice-server/run.mjs deploy` | Builds the last commit on a throw-away machine and starts it on the server (about 15 minutes, more when the packages changed) |
| `node scripts/practice-server/run.mjs deploy <branch or commit>` | The same for another commit |
| `node scripts/practice-server/run.mjs deploy <ref> --reset` | Starts from an empty database with new demo data (use it when going back to older code) |
| `node scripts/practice-server/run.mjs deploy <ref> --build-there` | Builds on the server itself, for the day the other way does not work (an hour or more, in which the server hardly answers) |
| `node scripts/practice-server/run.mjs seed` | Adds HR data and payroll that are missing, and check-ins up to now. Shops, products and the owner's login stay as they are |
| `node scripts/practice-server/run.mjs status` | Address, state and health |
| `node scripts/practice-server/run.mjs logs` | The end of the API log |
| `node scripts/practice-server/run.mjs stop` / `start` | Switch the machine off and on |
| `node scripts/practice-server/run.mjs remove --yes` | Deletes everything it made |

## What a deploy does

1. It starts a machine like the one of `npm run test:aws` (see `docs/aws-tests.md`). That one builds the server and the
   website with `scripts/practice-server/build.sh` in about five minutes, for about 5 cents, and ends. The cents count
   against the monthly limit of the tests, not against the budget of this server.
2. Your PC copies the result into the bucket of this server. Neither machine can reach the bucket of the other.
3. The server unpacks the code and the build. It makes the Prisma client, changes the database, starts the new release
   and adds the demo data. `npm ci` runs only when `package-lock.json`, the `package.json` of the repository or Node differ
   from the running release. Otherwise the new release shares the installed files with the running one.

Until the second step is done, nothing on the server has changed. So when the build fails, or you stop it with Ctrl+C,
the server runs on as before, and the machine that was building is ended. The end of the build's log is printed, and
all of it is in `test-results/aws/<run>`.

With `--build-there` the server does everything by itself, and always runs `npm ci`. Use it too when the shared packages
seem broken. It is also the way when the monthly limit of the tests is used up.

While its own part of a deploy runs, the server may use more CPU than it earns (a few cents); afterwards it goes back to
never billing for extra CPU.

## Signing in

The demo sign-ins are made once and kept in the Parameter Store, never in this repository:

    aws ssm get-parameter --name /softdigit/practice/logins --with-decryption --profile softdigit --region ap-south-1 --query Parameter.Value --output text

In Git Bash, put `MSYS_NO_PATHCONV=1` in front. It holds the owner's email and password, the password of the other
demo users (`manager@softdigit-demo.test`, `staff.chennai@softdigit-demo.test`, `staff.bengaluru@softdigit-demo.test`,
`hr@softdigit-demo.test`) and the test code that mobile-number sign-in accepts.

`own-fields@softdigit-demo.test` is the owner of another company, see below. It signs in with the demo password.

`hr@softdigit-demo.test` works only for HR. It signs in with the demo password and then the test code, and opens the HR
pages. The owner cannot open them until they turn on two-step verification.

## The HR data

`apps/api/scripts/seed-demo-hr.mjs` runs after every deploy and after `seed`. The first time it makes twelve people, shifts,
a roster, about 40 days of check-ins, leave, and requests that wait in Approvals. After that it only adds the check-ins of
these people for the days since its last run, and nothing on a day that somebody has changed. When nothing has run for a
few days, they show as absent or not checked out, and those days wait in Approvals too, until the next `seed`.

## The payroll

`apps/api/scripts/seed-demo-pay.mjs` runs after the HR data, in the same places. It gives the twelve people parts of pay,
salaries, and made-up PF, ESI and bank numbers, and starts the new payroll. The month before last is approved and paid, so
there are payslips, and PF and ESI to pay. Last month is sent for review and waits for the owner. So do a raise and another
bank account, both entered by HR. One person has an advance, one has no bank account, and the pay of Nandini is hidden: only
the owner sees it, and can make a run of their own for it.

What only the owner may do (the start, hiding the pay, approving the first month, and the setting that changes wait) is done by
the built services of the API, in the owner's name and with all their checks. Nobody signs in as the owner for it.

- The payroll knows only the rules of Tamil Nadu and does not start with a shop outside. So the shop in Bengaluru stands
  under Hosur there.
- HR types the days of a month. The things that wait in Approvals stay there for the owner.
- Each thing is made once. A step that is refused is left out, with a line in the deploy log that begins with `[demo-pay] -`,
  and is tried again after the next deploy. Once somebody else has done something in payroll, nothing more is made.
- With the books in use, the script does not approve the first month: the owner does.

## The shop with its own fields

`apps/api/scripts/seed-demo-own-fields.mjs` also runs after every deploy and after `seed`. It makes one more company, Own
Fields Trading, whose products, customers, suppliers, purchase orders, sales orders, invoices, goods receipts and goods
issues each ask for six fields of its own, one of every kind, all required. Standard fields that a company can make
mandatory are mandatory there too, but for the contract and the quote request on a purchase order, which only the website
can fill. Use it to check that every form of the phone app shows and saves such fields. What is there is never changed again.

## A phone test build

The build must be given the practice address as both `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` (see
`apps/mobile/RELEASE.md`). A test build without them does not build.

## Not there yet

- AI chat and photo reading: they cost money per question, so they stay off until a key and a monthly cap are set.
- Push notifications, real SMS, real email and payments: off on purpose.
