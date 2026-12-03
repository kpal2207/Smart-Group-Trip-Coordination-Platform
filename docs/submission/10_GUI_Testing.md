---
title: "GUI Testing"
subtitle: "Automated layout, navigation and accessibility checks on desktop and phone; light and dark themes"
docid: "G8-GUI-001"
version: "1.0"
authors: "Manthan (GUI testing)"
---

# GUI Testing

## 1. Approach

GUI testing checks that every screen is usable on the devices our users have, in both themes. It is automated with Playwright so it runs on every change, and complemented by a visual review of screenshots captured automatically from the same seeded trip.

| Part | What is checked | Tool / file | Devices | Result |
|---|---|---|---|---|
| Layout and accessibility audit | No sideways scrolling, every button and link has an accessible name, every form field has a label (all 23 pages); exactly one `<main>` and one visible `<h1>` (20 signed-in views) | `e2e/responsive.spec.js` "signed-in pages…" and "public pages…" | Desktop 1440×900, Pixel 7 (412×915), small phone (360×740) | Pass on all three |
| Phone navigation | Bottom navigation visible and working; trip tabs scroll horizontally; selected tab has `aria-selected=true`; tab touch targets ≥ 44 px | `responsive.spec.js` "phones get thumb-reachable navigation…" | Pixel 7, small phone | Pass |
| Planner layout | The map takes priority; itinerary and saved places stay reachable as labelled regions | `responsive.spec.js` "the trip planner gives the map priority…" | Desktop, Pixel 7, small phone | Pass |
| User interface behaviour inside journeys | Dialogs, confirmations, toasts, disabled buttons offline, empty states | `e2e/journeys.spec.js`, `e2e/travel.spec.js` | Desktop | Pass (see `09_System_Testing`) |
| Component rendering | Shared UI components render and respond to input | `components/__tests__/ui.component.test.jsx` (Vitest) | jsdom | 9 / 9 pass |
| Visual review | 20 screens × 2 themes × 2 sizes = 80 screenshots | `e2e/screens.spec.js` (`SCREENSHOTS=1`, with `SCREENS` and `SIZES=desktop,mobile`; travel pages added in a local copy, see §4) | Desktop 1440×900, phone 390×844 | Reviewed |

## 2. Pages covered by the automated audit

The audit visits every signed-in page with a seeded trip that has members, stops, bookings, expenses, files, lists, posts and journal entries, so panels are tested with real content rather than empty states:

`/home`, `/trips`, `/trips/create`, `/trips/join`, `/vacay`, `/atlas`, `/collections`, `/journey`, the trip workspace tabs `plan`, `convoy`, `overview`, `rsvp`, `bookings`, `expenses`, `files`, `lists`, `collaboration`, `journal`, the expense list and add-expense pages (20 signed-in views), and the public pages `/`, `/login`, `/signup`. That is 23 pages on each of the three screen sizes.

## 3. GUI test cases

| ID | Test case | Steps | Expected result | Desktop | Phone (412 and 360 px) |
|---|---|---|---|---|---|
| GT-1 | No horizontal scrolling | Open each of the 23 pages | `scrollWidth − innerWidth ≤ 1 px` | Pass | Pass |
| GT-2 | One main landmark per page | Open each of the 20 signed-in views | Exactly one `<main>` | Pass | Pass |
| GT-3 | One page heading | Open each of the 20 signed-in views | Exactly one visible `<h1>` | Pass | Pass |
| GT-4 | Controls have names | Collect visible buttons and links | Each has text, `aria-label` or `title` | Pass | Pass |
| GT-5 | Fields have labels | Collect visible inputs, selects, text areas | Each has a `<label>` or ARIA label | Pass | Pass |
| GT-6 | Bottom navigation on phones | Open a trip, tap "Trips" in the bottom bar | Navigates to `/trips` | n/a | Pass |
| GT-7 | Scrollable trip tabs | Scroll to "Journal" tab, tap it | Tab selected (`aria-selected=true`) | n/a | Pass |
| GT-8 | Touch target size | Measure all trip tabs | Height ≥ 44 px | n/a | Pass |
| GT-9 | Planner map priority | Open Plan tab | Map visible first; Itinerary and Saved Places regions reachable | Pass | Pass |
| GT-10 | Confirmation before destructive actions | End trip, remove member | Confirmation dialog appears; action only after confirming | Pass | — |
| GT-11 | Read-only state is visible | Open an ended trip | Edit controls hidden or disabled; "ended" status shown | Pass | — |
| GT-12 | Offline state is visible | Go offline in a trip | Offline banner; write buttons disabled | Pass | — |
| GT-13 | Friendly 404 page | Open an unknown URL | Message with a link back | Pass | — |
| GT-14 | Light and dark themes | Toggle theme; capture 20 screens | Text readable, no invisible controls | Reviewed | Reviewed |
| GT-15 | Map attribution | Open any map | "© OpenStreetMap contributors" visible | Reviewed | Reviewed |

GT-1 to GT-9 are automated (`responsive.spec.js`); GT-10 to GT-13 are checked inside the journey tests; GT-14 and GT-15 are checked by reviewing the screenshots below.

## 4. Screenshots (final build)

Captured automatically by `e2e/screens.spec.js` from the seeded demo trip, run with `SCREENS=…` naming 20 screens and `SIZES=desktop,mobile` (desktop 1440 × 900, phone 390 × 844). The script's default is 17 screens at three sizes; the four travel workspace pages (Atlas, Collections, Journey, Vacay) were captured with a local copy of the script that adds their routes. All 80 images are in the `assets/screens/` folder next to this document (`docs/assets/screens/` in the submission package). The test environment blocks external network access, so map tiles appear grey; markers, routes and panels are real. The screenshots were re-captured on the final `main`, so trip cards and headers show the destination photos added in pull request #100.

### 4.1 Desktop, light theme

<div class="shots">
<figure><img src="assets/screens/light-desktop-landing.jpg" alt="Landing page"><figcaption>Landing page</figcaption></figure>
<figure><img src="assets/screens/light-desktop-home.jpg" alt="Dashboard"><figcaption>Dashboard</figcaption></figure>
<figure><img src="assets/screens/light-desktop-trips.jpg" alt="My trips"><figcaption>My trips</figcaption></figure>
<figure><img src="assets/screens/light-desktop-create.jpg" alt="Create trip"><figcaption>Create trip</figcaption></figure>
<figure><img src="assets/screens/light-desktop-overview.jpg" alt="Trip overview"><figcaption>Trip overview</figcaption></figure>
<figure><img src="assets/screens/light-desktop-plan.jpg" alt="Trip planner and map"><figcaption>Trip planner and map</figcaption></figure>
<figure><img src="assets/screens/light-desktop-convoy.jpg" alt="Live convoy"><figcaption>Live convoy</figcaption></figure>
<figure><img src="assets/screens/light-desktop-expenses.jpg" alt="Expenses and balances"><figcaption>Expenses and balances</figcaption></figure>
<figure><img src="assets/screens/light-desktop-bookings.jpg" alt="Bookings and transport"><figcaption>Bookings and transport</figcaption></figure>
<figure><img src="assets/screens/light-desktop-collaboration.jpg" alt="Chat, notes and links"><figcaption>Chat, notes and links</figcaption></figure>
<figure><img src="assets/screens/light-desktop-files.jpg" alt="Files"><figcaption>Files</figcaption></figure>
<figure><img src="assets/screens/light-desktop-atlas.jpg" alt="Atlas"><figcaption>Atlas</figcaption></figure>
</div>

### 4.2 Desktop, dark theme

<div class="shots">
<figure><img src="assets/screens/dark-desktop-overview.jpg" alt="Trip overview (dark)"><figcaption>Trip overview (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-desktop-convoy.jpg" alt="Live convoy (dark)"><figcaption>Live convoy (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-desktop-expenses.jpg" alt="Expenses (dark)"><figcaption>Expenses (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-desktop-vacay.jpg" alt="Vacay (dark)"><figcaption>Vacay (dark)</figcaption></figure>
</div>

<div style="break-before:page"></div>

### 4.3 Phone (390 × 844), light and dark

Each phone screenshot shows the first screen of the page (390 × 844 px); longer pages continue when scrolled.

<div class="shots phone">
<figure><img src="assets/screens/light-mobile-home.jpg" alt="Dashboard" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Dashboard</figcaption></figure>
<figure><img src="assets/screens/light-mobile-overview.jpg" alt="Trip overview" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Trip overview</figcaption></figure>
<figure><img src="assets/screens/light-mobile-convoy.jpg" alt="Convoy" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Convoy</figcaption></figure>
<figure><img src="assets/screens/light-mobile-expenses.jpg" alt="Expenses" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Expenses</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-plan.jpg" alt="Planner (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Planner (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-collaboration.jpg" alt="Board (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Board (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-lists.jpg" alt="Lists (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Lists (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-journey.jpg" alt="Journey (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Journey (dark)</figcaption></figure>
</div>

## 5. Findings

| ID | Finding | Status |
|---|---|---|
| GUI-1 | Earlier, a landing-page reveal animation hid content until scrolled; it was changed to animate position only, so text is always visible | Fixed before release |
| GUI-2 | The trip workspace has ten tabs, more than fit on a phone; they scroll horizontally with 44 px targets | Designed for; guarded by GT-7 and GT-8 |
| GUI-3 | Map tiles need network access; offline, the map shows grey tiles while the rest of the trip stays readable | Accepted (documented in `13_Unimplemented_Requirements`) |
| GUI-4 | No automated colour-contrast check (axe) is run; contrast was reviewed on screenshots only | Follow-up |
| GUI-5 | The final phone-layout pass (pull request #102) tightened spacing and wrapping on the expense, itinerary and shared page styles below 760, 600 and 420 px; the layout audit was re-run at 412 px and at the 360 px minimum width after it, and passes | Fixed before final release |
