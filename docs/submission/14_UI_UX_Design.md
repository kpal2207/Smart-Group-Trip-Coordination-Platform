---
title: "UI/UX Design"
subtitle: "Users and design goals, information architecture, wireframes, design system, accessibility and the delivered screens"
docid: "G8-UX-001"
version: "1.0"
authors: "Bhavin (design system, app shell), with frontend owners Jay, Kaushal, Rahul and Kavish"
---

# UI/UX Design

## 1. Users and design goals

ConvoySync is used in two very different situations: **planning** at a desk, and **travelling** with a phone in a moving car. The design serves both.

| User situation | What they need | Design response |
|---|---|---|
| Host planning a trip on a laptop | Overview of the whole plan, a map, many details | Desktop trip workspace with tabs; the planner gives the map most of the screen |
| Friend joining from a shared link | Get in quickly, understand the trip | Join by link or code; the trip overview card answers "where, when, who, next stop" |
| Member in a car | Glanceable map, large controls, little typing | Live Convoy tab is map-first; status is shown as words and colour; location sharing continues across pages |
| Member in trouble | Send for help without mistakes | SOS needs a 2-second hold, then gives a 5-second cancel window; works with an SMS fallback offline |
| Group settling money after the trip | Trust the numbers | Every balance is traceable to expenses; disputes are visible; ended trips stay readable |

**Design principles**

1. **Map first when travelling, list first when planning.** The convoy screen and planner centre on the map; overview, expenses and lists centre on readable lists.
2. **One place per trip.** Everything about a trip lives in one workspace with ten tabs, so members never hunt across pages.
3. **Status is never colour alone.** Live, stale, Ghost, ended and SOS states always have a text label.
4. **Safe by default.** Destructive or alarming actions (end trip, remove member, SOS) need confirmation or a hold; read-only states are shown clearly.
5. **Works on a poor connection.** Saved trips open offline; buttons that need the network are disabled with an explanation.

## 2. Information architecture

```mermaid
flowchart LR
  L["Landing /"] --> S["Sign up /signup"]
  L --> I["Sign in /login"]
  I --> R["Reset password /reset-password"]
  I --> H["Dashboard /home"]
  S --> H
  H --> T["My trips /trips"]
  H --> C["Create trip /trips/create"]
  H --> J["Join trip /trips/join"]
  T --> W["Trip workspace /trips/:id"]
  C --> W
  J --> W
  T --> TW["Travel workspace: Atlas, Collections, Journey, Vacay"]
  W --> P["Plan"]
  W --> CV["Live Convoy"]
  W --> O["Overview"]
  W --> RS["RSVP and Members"]
  W --> B["Bookings"]
  W --> E["Expenses /trips/:id/expenses"]
  W --> F["Files"]
  W --> LS["Lists"]
  W --> CO["Collaboration"]
  W --> JO["Journal"]
  E --> AE["Add expense /trips/:id/expenses/add"]
  H --> AD["Admin /admin (administrators only)"]
```

**Navigation**

| Device | Primary navigation | Trip navigation |
|---|---|---|
| Desktop | Top bar: Dashboard, Trips, (Admin), New trip button, notifications, theme toggle, user menu | Horizontal tab bar under the trip header |
| Phone (below 760 px) | Bottom bar within thumb reach: Home, Trips, New trip, Join | Horizontally scrolling tab bar, 44 px tall targets |

When offline, the trip workspace shows only the tabs that can be read from the device (Plan and Overview).

## 3. Wireframes

Low-fidelity wireframes of the main screens. They show layout and priority, not colours; the delivered screens are in §8.

### 3.1 Dashboard (desktop)

```
+------------------------------------------------------------------------+
| [logo] ConvoySync   Dashboard  Trips          [+ New trip] [bell] [me]  |
+------------------------------------------------------------------------+
|  Good afternoon, <name>                                                 |
|  +--------------------------------------+  +-------------------------+  |
|  | NEXT TRIP  (destination photo)        |  | Quick actions           |  |
|  | Konkan Coast Road Trip               |  |  [Create a trip]        |  |
|  | 12-15 Dec . 6 going . Day 1 of 4     |  |  [Join with a code]     |  |
|  | [Open trip]                          |  +-------------------------+  |
|  +--------------------------------------+                               |
|  Upcoming          Live now           Past                              |
|  +-----------+  +-----------+  +-----------+                            |
|  | trip card |  | trip card |  | trip card |                            |
|  +-----------+  +-----------+  +-----------+                            |
+------------------------------------------------------------------------+
```

### 3.2 Trip workspace, Plan tab (desktop)

```
+------------------------------------------------------------------------+
| < Trips   Konkan Coast Road Trip   [Live . Day 2 of 4]   [Share] [...]  |
| Plan | Live Convoy | Overview | RSVP | Bookings | Expenses | Files | ... |
+------------------------------+-----------------------------------------+
| ITINERARY                    |                                         |
| Day 1  Sat 12 Dec            |                                         |
|  1 Pune (start)       08:00  |               M A P                     |
|  2 Lonavala breakfast 09:30  |     (stops numbered, route drawn,       |
|  [+ Add stop]                |      meeting point pinned)              |
| Day 2  Sun 13 Dec            |                                         |
|  ...                         |                                         |
+------------------------------+                                         |
| SAVED PLACES   [+ Save]      |   route: 152 km . 3 h 10 min            |
|  Tamhini Ghat viewpoint      |   [Smart stops: fuel / food / rest]     |
+------------------------------+-----------------------------------------+
```

### 3.3 Live Convoy (phone)

```
+------------------------------+
| < Konkan Coast   Live . D2   |
| Plan  [Live Convoy]  Overv > |
+------------------------------+
|                              |
|          M A P               |
|    (A)  (R)       (K)        |
|        route ------->        |
|                              |
+------------------------------+
| ! Kaushal is 2.4 km behind   |
+------------------------------+
| Sharing location   [ ON  ]   |
| Ghost Mode         [ OFF ]   |
+------------------------------+
| Aisha   Live  .  52 km/h     |
| Rohan   Live  .  48 km/h     |
| Kaushal Stale .  2 min ago   |
| Meera   Ghost                |
+------------------------------+
|  [ HOLD FOR SOS ]            |
+------------------------------+
| Home  Trips  New  Join       |
+------------------------------+
```

### 3.4 Add expense (phone)

```
+------------------------------+
| < Expenses     Add expense   |
+------------------------------+
| Title  [ Fuel at Lonavala  ] |
| Amount [ 2,400.00 ] [ INR ]  |
| Category [ Transport     v ] |
| Paid by  [ Aisha         v ] |
| Split    (Equal) Amount  %   |
|  [x] Aisha        600.00     |
|  [x] Rohan        600.00     |
|  [x] Kaushal      600.00     |
|  [x] Meera        600.00     |
|  Total 2,400.00  OK          |
+------------------------------+
|        [ Save expense ]      |
+------------------------------+
```

### 3.5 SOS (phone)

```
+------------------------------+        +------------------------------+
|  Hold for 2 seconds          |  -->   |  Sending SOS in 5            |
|                              |        |  Location: 15.49, 73.82      |
|     ( SOS )   [ring fills]   |        |  "Flat tyre near Mangaon"    |
|                              |        |                              |
|  Your group and host will    |        |     [   CANCEL   ]           |
|  be alerted.                 |        |                              |
+------------------------------+        +------------------------------+
         release early = nothing sent          no network = [Send SMS]
```

## 4. Visual design system

The design combines a neutral, consistent application foundation with a mobility status palette (live, stale, Ghost, SOS) and a warm travel personality (paper-coloured light theme, serif headings, destination photos). All components use semantic tokens from `frontend/src/styles/tokens.css`, so both themes come from one set of components.

### 4.1 Colour

| Token | Light theme | Dark theme | Used for |
|---|---|---|---|
| `--color-bg` | `#f6f4ef` warm paper | `#0d1012` graphite | Page background |
| `--color-surface` | `#ffffff` | `#15191c` | Cards and panels |
| `--color-text` | `#1b1d1f` ink | `#eceff1` | Body text |
| `--color-accent` | `#0e6b63` deep teal | `#3dbfae` luminous teal | Primary buttons, links, the route |
| `--color-live` | `#12804c` | `#4fd18b` | Live GPS, success |
| `--color-warning` | `#9a5b0b` | `#f1b45a` | Stale data, caution |
| `--color-danger` | `#b4291c` | `#ff8a7c` | SOS, destructive actions |
| `--color-info` | `#23629f` | `#7fb6ec` | Information |
| `--color-ghost` | `#6b4fa3` | `#b9a1ec` | Ghost Mode (hidden location) |

The dark theme is designed separately rather than inverted. The theme follows the device setting until the user chooses one with the theme toggle; the choice is remembered on the device.

### 4.2 Typography and spacing

| Role | Font | Size |
|---|---|---|
| Interface text | Inter (system fallback) | 15 px body, 13 px secondary, 12 px captions |
| Headings, trip and destination names | Fraunces serif | 20 px section, 26 px page, 36–48 px hero |
| Join codes and figures | System monospace | as body |

Spacing uses a 4 px grid (`--space-1` = 4 px to `--space-16` = 64 px). Corners are 6, 10 or 14 px. Elevation uses four shadow levels.

### 4.3 Components

| Component | Purpose |
|---|---|
| Buttons: primary, secondary, ghost, danger; small and large; icon | One primary action per area; danger only for destructive actions |
| Form fields with hints and inline errors (`aria-invalid`) | Errors next to the field, in words |
| Cards, badges, status dots (with pulse for live) | Trip cards, roster entries, states |
| Segmented filters and sticky tab bars | Live / upcoming / past trips; trip workspace tabs |
| Dialogs, confirmations, toasts | Confirm destructive actions; short feedback after saving |
| Empty, loading and skeleton states | Every list explains what to do when empty |
| Destination photos | Eight licensed photos (Wikimedia Commons: public domain, CC0, CC BY and CC BY-SA) bundled with the app, added in pull request #100. The photo is chosen from the destination name or coordinates; otherwise a nearby place in the same region is used and labelled with its real location; otherwise a neutral road photo, which also replaces any image that fails to load. No image is fetched from a third party at runtime. The photo credits are recorded in `destinationPhotos.js` but are not yet shown in the interface (follow-up, see `13_Unimplemented_Requirements`) |

## 5. Responsive behaviour

| Width | Layout |
|---|---|
| ≥ 980 px | Desktop: top navigation; two-column panels; planner with side panel and large map |
| 760–980 px | Tablet: panels stack where needed; map stays above lists |
| < 760 px | Phone: bottom navigation; one column; scrolling tab bar; map-first convoy view; map-first planner with **Map**, **Schedule** and **Places** buttons that switch which panel is shown |
| < 480 px | Small phone: tighter spacing; secondary information folded; expense and itinerary rows wrap (final pass in pull request #102, with further rules below 600 and 420 px) |

No page scrolls sideways on a 1440 px desktop, a 412 px phone or a 360 px phone, the lower bound of NFR-14 (tested by GT-1 in `10_GUI_Testing`).

## 6. Accessibility

- One `<main>` landmark and one visible `<h1>` per page; a skip link to the content.
- Every button, link and field has an accessible name or label.
- Checked automatically by Playwright (`e2e/responsive.spec.js`) in the desktop and phone profiles: on 20 signed-in views, exactly one `<main>` and one visible `<h1>`, and every control and form field named; on the 3 public pages (landing, sign-in, sign-up), every control named and every form field labelled.
- Visible keyboard focus rings (`:focus-visible`).
- Touch targets for navigation and tabs are at least 44 px tall.
- Status is shown in words as well as colour ("Live · Day 2 of 5", "Stale", "Ghost", "Ended").
- Animations are turned off when the user prefers reduced motion.
- Map tiles carry "© OpenStreetMap contributors".

## 7. Usability decisions

| Problem | Design decision |
|---|---|
| A one-tap SOS button would be pressed by accident in a pocket or bag | Hold for 2 seconds, then a 5-second cancel window |
| Members did not know whether their location was still being shared after leaving the convoy tab | Sharing runs app-wide with an indicator in the header; Ghost Mode is separate from sharing |
| Typing an address on a phone is slow and error-prone | Map location picker: tap the map, or search; works even when place search is unavailable |
| Ten tabs do not fit on a phone | Horizontally scrolling tab bar with 44 px targets; the selected tab scrolls into view |
| Members were unsure if an ended trip could still be changed | Ended status badge; editing controls hidden; settlements still allowed so debts can be cleared; the host can add, edit and delete journal entries, which open only after the trip ends |
| The free backend tier takes about 40 seconds to wake | "Server is waking up" notice instead of an error |
| Chat, notes and links in one list were hard to scan | Collaboration board in three columns: Chat, Notes, Links |

## 8. Delivered screens

Captured automatically from the final build (final `main`) with the seeded demo trip by `e2e/screens.spec.js`, run with `SCREENS=…` naming 20 screens and `SIZES=desktop,mobile` (the checked-in default is 17 screens at three sizes, saved to `frontend/test-results/screens/`). The four travel workspace pages (Atlas, Collections, Journey, Vacay) were captured with a local copy of the script that adds their routes. This section shows a selection; all 80 screenshots (20 screens × light and dark × desktop and phone) are in the `assets/screens/` folder next to this document (`docs/assets/screens/` in the submission package). Map tiles are grey because the test environment blocks external network access.

### 8.1 Desktop, light theme

<div class="shots">
<figure><img src="assets/screens/light-desktop-landing.jpg" alt="Landing page"><figcaption>Landing page</figcaption></figure>
<figure><img src="assets/screens/light-desktop-login.jpg" alt="Sign in"><figcaption>Sign in</figcaption></figure>
<figure><img src="assets/screens/light-desktop-home.jpg" alt="Dashboard"><figcaption>Dashboard</figcaption></figure>
<figure><img src="assets/screens/light-desktop-plan.jpg" alt="Trip planner"><figcaption>Trip planner</figcaption></figure>
<figure><img src="assets/screens/light-desktop-overview.jpg" alt="Trip overview"><figcaption>Trip overview</figcaption></figure>
<figure><img src="assets/screens/light-desktop-rsvp.jpg" alt="RSVP and members"><figcaption>RSVP and members</figcaption></figure>
<figure><img src="assets/screens/light-desktop-costs.jpg" alt="Costs"><figcaption>Costs and budget</figcaption></figure>
<figure><img src="assets/screens/light-desktop-lists.jpg" alt="Lists"><figcaption>Lists</figcaption></figure>
<figure><img src="assets/screens/light-desktop-journal.jpg" alt="Journal"><figcaption>Journal</figcaption></figure>
</div>

### 8.2 Travel workspace (desktop)

<div class="shots">
<figure><img src="assets/screens/light-desktop-atlas.jpg" alt="Atlas"><figcaption>Atlas</figcaption></figure>
<figure><img src="assets/screens/light-desktop-collections.jpg" alt="Collections"><figcaption>Collections</figcaption></figure>
<figure><img src="assets/screens/light-desktop-journey.jpg" alt="Journey"><figcaption>Journey</figcaption></figure>
<figure><img src="assets/screens/dark-desktop-vacay.jpg" alt="Vacay"><figcaption>Vacay (dark)</figcaption></figure>
</div>

### 8.3 Phone, light and dark

Each phone screenshot shows the first screen of the page (390 × 844 px); longer pages continue when scrolled.

<div class="shots phone">
<figure><img src="assets/screens/light-mobile-landing.jpg" alt="Landing" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Landing</figcaption></figure>
<figure><img src="assets/screens/light-mobile-trips.jpg" alt="My trips" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>My trips</figcaption></figure>
<figure><img src="assets/screens/light-mobile-convoy.jpg" alt="Live convoy" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Live convoy</figcaption></figure>
<figure><img src="assets/screens/light-mobile-plan.jpg" alt="Planner" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Planner</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-overview.jpg" alt="Overview (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Overview (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-expenses.jpg" alt="Expenses (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Expenses (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-bookings.jpg" alt="Bookings (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Bookings (dark)</figcaption></figure>
<figure><img src="assets/screens/dark-mobile-files.jpg" alt="Files (dark)" style="width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top"><figcaption>Files (dark)</figcaption></figure>
</div>

## 9. Other UI artefacts

| Artefact | Location |
|---|---|
| Design system notes and tokens | `docs/design-system.md`, `frontend/src/styles/tokens.css` |
| Sprint 1 concept poster | `docs/ConvoySync Sprint 1 Concept Poster.png` |
| User flows as activity diagrams (join, add expense, share location, SOS, settle up, offline) | `07_Design_Document` §2 |
| State diagrams (SOS alert, trip, expense, location sharing, convoy marker, RSVP) | `07_Design_Document` §3 |
| GUI test results | `10_GUI_Testing` |
| App icons and install manifest | `frontend/public/icons/`, `frontend/public/manifest.json` |
