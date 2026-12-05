# Release 1: admin shell and shared UI

## What changed

- **Layout.** A sidebar grouped by area (Customers, Operations, AI, Communications); on phones it opens from a menu button. Sections appear only once their screens ship, so there are no empty pages.
- **Top bar.** Find a tenant from any page (press `/`), the notification inbox with an unread count (refreshes every minute while the tab is visible), and an account menu with the theme and sign out.
- **Tenant pages.** The 13 tabs are now four groups (Account, Configuration, Workflow, Releases) in a side list; phones get a section picker.
- **Dark mode.** Follows the system setting, with a Light / Dark / System choice saved in this browser. Implemented by reversing the colour scales in dark mode (`src/index.css` explains the rule for new colours).
- **Shared components** in `apps/admin/src/components/ui/`: `Dialog` (focus kept inside, Escape, focus returned), `ConfirmDialog` (typed confirmation, reason, one send per click), `DataTable` and `Pager`, `useCursorPages`, `PageHeader`, `StatTile`, `StatusBadge`, `EmptyState`, `Skeleton`, `InlineError`, `ErrorBoundary`, `Toast`, `SearchInput` and `useDebouncedValue`, `CopyField`, `buttonClass`.
- **Messages.** "Your session has ended" after an expired token; a page explaining that two-step verification is required when the API answers `PLATFORM_ADMIN_MFA_REQUIRED`; a 404 page; in production, server and network failures show plain text instead of internal details.
- **Moved to the shared dialogs.** Config rollback (was a browser prompt), AI allowance top-up and revoke.
- **Removed.** Mantine (it was mounted but never used).
- **API.** `POST /platform/notifications/:id/read` checks the id is a UUID before reaching the database.

## Not in this release (moved to the release that first needs them)

- `DateRangePicker` and `FilterBar`: release 3 (platform audit screen).
- `PermissionGate`: not built. There are no admin roles (two allowlisted admins), so it would gate nothing.

## Rollback

Front end only, apart from the UUID check. Deploy the previous admin build. No migration.
