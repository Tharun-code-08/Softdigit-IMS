# Stock counts on the phone app: brief

Follows the stock count and approvals release (API and web). The installed app keeps working against it, with the limits below, until this is built. Screens are in `apps/mobile/app/(app)/stock-count/`; data is in `apps/mobile/src/hooks/use-stock-count.ts`.

## Status

Built in `feat/phone-stock-counts`: everything below, in `apps/mobile`. Not yet in a store build; the installed app behaves as described in the next section until people update.

- The new build sends `stocktake-reasons` in `CLIENT_CAPABILITIES`, so the server requires a reason per differing line from it. That rule also covers `POST /approvals/:id/approve`, so the phone's approvals screen no longer approves a count in place: "Review and approve" opens the count's review screen, and `documentRoute` for a count now points there.
- **Release order:** do not ship this build to a store until the stock count API (#893, #896) is live in production. The build calls `GET /stocktakes/:id`, `?summary=true`, `/stocktakes/approvers`, `/start` and `/cancel`, which an older API does not have, so every count screen would fail to load. The app has no over-the-air updates (`updates.enabled` is false), so only a store build can carry it.
- Left for later, on purpose: remove the server exemption (`cannotSendReasons`) only once every supported build sends the capability.
- Not built here: choosing lines to send back (the phone sends the whole count back for a recount), spot counts, and counting by bin or batch (Phase 2 of the plan).

## What the installed app gets wrong after the release

- The review screen **before Submit** shows "System 0" and every line as different, because the system quantity is now hidden while counting. Stock is not affected.
- "Approve" now also posts, with no "cannot be undone" warning.
- It cannot count or resubmit a count whose status is `REJECTED`, including lines sent back for a recount.

## The three faults in the plan

1. The approve button and its confirmation say **Approve and post**, and that it cannot be undone.
2. A submitted count opens the review screen, not the counting screen.
3. `REJECTED` is shown as **Recount required** and can be counted.

## Blind counting

- While a count is `DRAFT`, `COUNTING` or `REJECTED`, `expectedQty` is null for everyone but the approver. Show no system quantity or difference.
- A line is counted when `countedAt` is set. Do not use `countedById`.
- A serial-numbered line returns `expectedQty` once counted, so the app can ask for the missing or found serials.
- Save a line only when its number changes. Every saved quantity takes a new system figure on the server.
- Submit refuses uncounted lines. Offer "Set the rest to 0 and submit" (`zeroUncounted: true`), with a confirmation.

## Recount

- When any line has `recountRequired`, only those lines can be changed. Show the approver's `rejectionReason`.

## Approving

- Read one count with `GET /stocktakes/:id`, not from the list.
- Ask a reason for every line that differs: `DAMAGE`, `EXPIRED`, `THEFT_OR_LOSS`, `ENTRY_ERROR`, `UNRECORDED_RECEIPT`, `OTHER`.
- Send `reasons` to `POST /stocktakes/:id/approve`, or `lineReasons` to `POST /approvals/:id/approve`.
- Add `stocktake-reasons` to `CLIENT_CAPABILITIES` (`src/lib/auth/client-headers.ts`). The server then requires reasons from that build. The API's `ClientCapability` list filters unknown values for sessions only; the count routes read the header itself.
- Once every supported build sends it, remove the server exemption (`cannotSendReasons`).

## Also

- Cancel: `POST /stocktakes/:id/cancel` with a reason.
- A count can be refused because products are being counted elsewhere (`409`, code `STOCK_COUNT_CLASH`). Show the server's message; starting with `excludeClashes: true` leaves them out.
- The approvals badge now counts only the person's own requests.
