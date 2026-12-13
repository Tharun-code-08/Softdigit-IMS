# Accounting browser tests

Opens every Accounting and Compliance page, saves every form, tries wrong input, checks that the reports agree, and
checks who can see Accounting. The case list is in `docs/accounting/test-cases.md`.

**Use a throwaway database.** The setup step activates the company's books, which cannot be undone, and the tests add
records.

1. A database that has been migrated and seeded (`npx prisma migrate deploy`, `npx prisma db seed` in `apps/api`), and
   Redis.
2. A freshly seeded company is on the Trial plan, which can only read its books. Give it the top plan, so every page
   (e-invoicing too) is open: `UPDATE companies SET subscription_plan = 'PLUS';`
3. Start the API with two-step sign-in off (`MFA_REQUIRED_ROLES=`, `PLATFORM_ADMIN_MFA_REQUIRED=false`) and the
   request limit raised (`RATE_LIMIT_GLOBAL_LIMIT=100000`): the suite opens far more pages a minute than one person
   does. Signing in keeps its own limit of 10 a minute, so wait a minute between back-to-back runs. Start the web app pointed at it (`API_DEV_TARGET`).
4. In `apps/web`, with `PLAYWRIGHT_BASE_URL` set to the web app's address if it is not `http://127.0.0.1:5200`:

```
npm run test:e2e:accounting
```

It also runs again on the same database, but then the activation step, the sample statement and the company group are
skipped.
