# Phone layouts

Phones are 320–767px wide. `MobileExperience` (mounted in `main.tsx`) puts `m-redesign` on `<body>` there, on every page except `/pos`, which keeps its own layout. The styles are in `src/mobile.css`; desktop and tablet are not affected.

## What pages get for free

- **Tables become cards.** `src/lib/mobile-table.ts` reads the header row and marks each cell. The first text column is the card's title, `Status` sits beside it, a last `Actions` column becomes the footer, and empty cells are left out. Sortable headers stay as chips above the list.
- **Key figures** (`KpiCard`, `m-kpi`) sit two to a row.
- Page headers, tabs, inputs, dialogs (bottom sheets) and the sticky `action-bar` have touch sizes.

## What a page can ask for

| Use | For |
| --- | --- |
| `<table data-mobile="scroll">` | Statements and matrices read across the row: they scroll, and the first column stays put. Tables with grouped headers do this by themselves. |
| `<table data-mobile="off">` | The page draws its own phone layout, or the table already fits. |
| `<th data-mobile-cell="title">` | A column's place in the card: `title`, `amount` (the headline figure, top right), `status`, `wide`, `value`, `actions`, `corner` (a small remove button) or `hide`. |
| `m-filters`, with `m-wide` on the search box | Filters two to a row. |
| `m-fields`, with `m-half` / `m-wide` | A form: dates and numbers sit two to a row, other fields take the full width. |
| `m-kpi-grid` / `m-strip` | A two-column grid, or a swipeable row. |
| `m-compact` | Small controls that must stay small (steppers, matrix check boxes). |

## Rules

- Nothing scrolls sideways except a table, tabs or a strip inside its own box.
- Show the title, the main action and the first record on the first screen.
- Controls are at least 40px high, and 44px for inputs and the main action. Text is at least 11px.
- Use Tailwind `max-md:` for one-off changes, so wider screens stay as they are.
- Colours are bare HSL numbers: `hsl(var(--card))`, never `var(--card)`.
