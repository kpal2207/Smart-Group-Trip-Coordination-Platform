# Design system

ConvoySync combines three directions into one language:

- **A — Modern SaaS (foundation):** neutral surfaces, one restrained accent, strict type and spacing scales, consistent components.
- **C — Mobility (function):** a route/live teal, an unmistakable status palette (live, stale, ghost, SOS), map-first convoy screen, sticky trip navigation.
- **D — Premium travel (personality):** a warm paper light theme, an editorial serif for destinations and headings, destination artwork on trip surfaces.

## Tokens (`frontend/src/styles/tokens.css`)

| Group | Tokens |
|---|---|
| Type | `--font-sans` (UI), `--font-display` (serif: page titles, trip names), `--font-mono` (codes); sizes `--text-xs` … `--text-3xl` |
| Space | 4 px grid: `--space-1` (4) … `--space-16` (64) |
| Shape | `--radius-xs` … `--radius-xl`, `--radius-full` |
| Surfaces | `--color-bg`, `--color-bg-subtle`, `--color-surface`, `--color-surface-2/3`, `--color-border`, `--color-border-strong` |
| Text | `--color-text`, `--color-text-2`, `--color-text-3`, `--color-text-inverse` |
| Accent | `--color-accent`, `--color-accent-hover`, `--color-accent-soft`, `--color-accent-text`, `--color-on-accent`; `--color-highlight` (sparing warmth) |
| Status | `--color-live`, `--color-warning`, `--color-danger` (+ `-strong`), `--color-info`, `--color-ghost`, each with `-soft` |
| Elevation | `--shadow-xs` … `--shadow-lg` |

Light theme: warm paper (`#f6f4ef`), ink text, deep teal accent. Dark theme: graphite surfaces, softened ink, luminous teal — designed separately, not inverted. Components use semantic tokens only; older stylesheets were migrated onto them (legacy variable names are mapped at the end of `tokens.css`).

## Components

| Component | Where |
|---|---|
| Buttons `.btn` + `-primary`, `-secondary`, `-ghost`, `-danger`, `-danger-outline`, sizes `-sm`/`-lg`, `-icon`, `-block` | `index.css` |
| Forms `.form-group`, `.input`, `.field-hint`, `.error-text` (with `aria-invalid`) | `index.css` |
| Cards `.card`, `.surface`; badges `.badge--*`; `.status-dot` (live pulse) | `index.css` |
| Empty/loading/skeleton states, alerts, dialogs, toasts | `index.css`, `ui/FeedbackProvider.jsx` |
| App shell: navbar, user menu, mobile bottom navigation, skip link | `Navbar.jsx`, `AppShell.jsx` |
| `ErrorBoundary`, `BrandMark`, `DestinationArt` | `components/ui/` |
| Trip tile, hero trip, trip workspace hero + sticky tabs, segmented filter | `trip.css`, `itinerary.css` |

## Destination artwork

`DestinationArt` draws a layered landscape chosen from the destination name (coast, mountains, desert, forest, city, open road) with a deterministic palette. It needs no network request, works offline, leaks no destination to third parties and has no licensing issues. It is decorative (`aria-hidden`). Licensed photography could replace it later behind the same component.

## Accessibility and motion

- Visible `:focus-visible` rings, skip link, one `<main>` and one `<h1>` per page, labelled controls (checked by `e2e/responsive.spec.js`).
- Minimum 44 px tap targets for navigation and tabs; no sideways scrolling at 390 px width.
- `prefers-reduced-motion` disables animations.
- Status is never conveyed by colour alone (labels such as “Live · Day 2 of 5”, “Ghost”, “Stale”).
