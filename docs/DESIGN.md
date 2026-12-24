# Quillsign Design System

Owner: designer (design). Status: **v1 baseline**. Tokens live in
[`docs/design-tokens.css`](./design-tokens.css); the platform agent moves that file into
`apps/web/src/styles/tokens.css`. Binding design decisions are mirrored on the swarm board
(`decisions`, topics prefixed `design:`). Product vocabulary (envelope statuses, roles, field
types, plans) comes from [`PRODUCT.md`](./PRODUCT.md) §4 and is not redefined here.

This system **evolves the Quick Sign MVP** (`src/index.css`, `src/App.tsx`, `src/components/*`).
Paper, ink blue, Instrument Serif headings, Geist UI text, the tool tiles, the dropzone, the
signature modal and the field handles are the foundation. Nothing here asks for them to be
redrawn; it asks for them to be named, tokenized and extended.

---

## 1. Principles

1. **Calm.** Signing is a moment of mild anxiety ("what am I agreeing to?"). The UI is quiet:
   warm paper background, one accent colour, generous whitespace, no flashing, no confetti, no
   countdowns. Motion is short and only explains change.
2. **Trustworthy.** We look like a careful stationer, not a growth-hacked SaaS. Plain words,
   honest statements ("Your document never leaves this device"), visible evidence (hashes,
   timestamps, audit trail) presented as a feature, not hidden in fine print.
3. **Zero confusion.** At every moment the user knows *what this is*, *what to do next*, and
   *what happens when they do it*. One primary action per screen. Signers are guided field by
   field; nobody hunts for a missing box.
4. **The document is the hero.** PDF pages sit on a sunken well, always on white, at a readable
   zoom. Chrome gets out of the way, especially on mobile.
5. **Never colour alone.** Every status has an icon and a label; every recipient colour has an
   initials chip; every error has text.
6. **Free means good.** Community features are not visually second-class. Commercial features are
   shown (with a quiet plan badge) rather than hidden, and never nag inside the signing flow.
7. **Plain, original language.** Sentence case everywhere. Short verbs on buttons ("Send",
   "Finish signing", "Decline"). No legalese except in the disclosure, and that is plain too.

### Voice cheat-sheet
| Do | Don't |
|---|---|
| "Sign a PDF now" | "Get started for free today!" |
| "Waiting for Dana Okafor" | "Pending recipient action" |
| "Couldn't open that PDF. It may be damaged." | "Error 422: invalid input" |
| "This can't be undone." | "Are you sure?" |
| "Envelope" in sender UI, "document" in signer UI | "Envelope" shown to signers |

---

## 2. Brand

- **Name**: Quillsign, one word, capital Q only.
- **Mark**: the MVP logo: ink-blue rounded square (radius 8 on 32) with a white signature
  stroke. Wordmark is "Quillsign" set in Instrument Serif 24px next to the mark (gap 9px).
  Files: `public/favicon.svg` (keep). Minimum mark size 16px; clear space = half the mark.
- **Colours**: paper + ink. Ink blue `#1c2f8f` is the only brand colour.
- **Display type**: Instrument Serif (headings, hero, modal titles, wordmark). Italic `<em>` in
  a display heading is set in the accent colour (MVP: "Sign any PDF. *Properly.*").
- **UI type**: Geist. **Mono**: Geist Mono for IDs, hashes, API keys, timestamps in the audit view.
- **Signature fonts** (typed signatures only, never UI): Dancing Script, Great Vibes, Caveat,
  Mrs Saint Delafield (already in the MVP).
- **Icons**: one stroke icon set, 24px grid, 1.8 stroke, round caps/joins, `currentColor`
  (matches the MVP's hand-drawn icons). Recommended: Lucide (ISC) at `strokeWidth={1.8}`;
  the MVP's custom tool icons (signature squiggle, initials, text, date, check) are kept as our
  own field-type icons. Icons are 16px in dense UI, 20px in tiles, 24px in empty states.
- **Illustration**: none in v1 beyond line icons and the document glyph. Empty states use a
  44px line icon, not cartoons.

---

## 3. Tokens

All tokens are CSS custom properties prefixed `--qs-`. Components use **semantic** tokens
(`--qs-bg`, `--qs-accent`, ...), never primitives (`--qs-ink-600`). The MVP names (`--paper`,
`--ink`, `--line`, ...) are aliased so the Quick Sign CSS ports with zero edits; new code must
not use them.

### 3.1 Colour

| Role | Token | Light | Use |
|---|---|---|---|
| App background | `--qs-bg` | `#f5f2ec` paper | Page background |
| Sunken | `--qs-bg-sunken` | `#ece8df` | Document viewer well, table header, code blocks |
| Surface | `--qs-surface` | `#fffdf9` | Cards, modals, sidebars |
| Raised | `--qs-surface-raised` | `#ffffff` | Inputs, menus, popovers |
| Border | `--qs-border` / `-strong` | `#ddd7ca` / `#c9c2b3` | Dividers, inputs / hover borders |
| Text | `--qs-text` | `#1b1c22` | Body and headings |
| Muted text | `--qs-text-muted` | `#62615d` | Hints, meta. (MVP `#6b6a66` darkened to pass AA on the sunken surface too) |
| Subtle text | `--qs-text-subtle` | `#8a877f` | Placeholders and disabled only (3.5:1; never essential info) |
| Accent | `--qs-accent` / `-hover` / `-active` | `#1c2f8f` / `#2a42c4` / `#16236b` | Primary buttons, links, selection, focus |
| Accent soft | `--qs-accent-soft` | `#e6e9f8` | Selected rows/tiles, hover on dropzone |
| Success | `--qs-success` (+`-soft`, `-border`) | `#24704a` | Completed, signed, "saved" |
| Danger | `--qs-danger` (+`-soft`, `-border`) | `#b4321f` | Declined, destructive, errors |
| Warning | `--qs-warning` (+`-soft`, `-border`) | `#7a4f06` | Expiring, expired, over-quota |
| Page | `--qs-page` | `#ffffff` | PDF page background, in every theme |

Contrast (checked): text on all surfaces ≥ 13:1; muted ≥ 4.9:1 on bg, sunken and surface;
status badge fg/bg pairs ≥ 6.3:1; recipient fg on white ≥ 5.3:1 and on their own tint ≥ 4.7:1.

### 3.2 Envelope status colours (badges)

Statuses are `PRODUCT.md` §4. Each badge = icon + label + colour, pill shaped.

| Status (code) | Sender label | Icon | Token set | Style |
|---|---|---|---|---|
| `draft` | Draft | pencil | `--qs-status-draft-*` | Neutral fill |
| `sent`, current user must act | **Needs your signature** | pen-nib | `--qs-status-action-*` | **Solid ink**, white text (the only solid badge) |
| `sent`, others must act | Waiting for others | clock | `--qs-status-sent-*` | Ink tint |
| `completed` | Completed | check-circle | `--qs-status-completed-*` | Green tint |
| `declined` | Declined | x-circle | `--qs-status-declined-*` | Red tint |
| `expired` | Expired | hourglass | `--qs-status-expired-*` | Amber tint |
| `voided` | Voided | slash-circle | `--qs-status-voided-*` | Outline only, muted text |

**Recipient status chips** reuse the same token sets, smaller (no pill fill for `pending`):

| Recipient status | Label | Tokens |
|---|---|---|
| `pending` | Waiting their turn | voided (outline, muted) |
| `sent` | Sent | sent |
| `viewed` | Viewed | sent, eye icon |
| `signed` | Signed | completed |
| `declined` | Declined | declined |
| `cc` role, any | Gets a copy | draft (neutral), mail icon |

### 3.3 Recipient colours (field colours)

Each recipient in an envelope gets a colour by order of addition (1 to 8, then cycles; cycled
recipients get a dashed field border to stay distinguishable). Ink blue is **never** a recipient
colour: on the page, ink means "selected" (builder) or "you / current field" (signer).

| # | Name | `--qs-recipient-N-fg` (border, label, chip bg) | `--qs-recipient-N-bg` (field fill) |
|---|---|---|---|
| 1 | Saffron | `#925c06` | `#fdf1d8` |
| 2 | Teal | `#0f7470` | `#dcf2f0` |
| 3 | Plum | `#833b97` | `#f3e6f7` |
| 4 | Moss | `#52741a` | `#ebf2db` |
| 5 | Rose | `#b02f62` | `#fae3ec` |
| 6 | Sky | `#23689f` | `#e0edf8` |
| 7 | Sienna | `#85562c` | `#f2e8dc` |
| 8 | Slate | `#4f5d75` | `#e6e9ef` |

Rules:
- Field on page: fill `-bg`, 1.5px border `-fg`, type icon + label (e.g. "Signature") in `-fg`,
  and an **initials chip** (e.g. "DO") on the top-left corner, `-fg` background, white text,
  10px/600. The chip is what makes colour non-essential.
- Everything drawn on a PDF page sits inside `.qs-on-page`, which pins light-theme values (the
  page is always white).
- In recipient lists the colour appears as a 10px dot plus the same initials avatar.
- Colour assignment is stable for the envelope's life (store `colorIndex` with the recipient, do
  not recompute from list order after reordering).

### 3.4 Typography

| Token | Size / leading | Font, weight | Use |
|---|---|---|---|
| `display-xl` | clamp(40–68px) / 1.02 | Serif 400 | Landing hero only |
| `display-l` | clamp(34–48px) / 1.05 | Serif 400 | Pricing hero, done screens ("You're all set") |
| `display-m` | 32 / 1.1 | Serif 400 | Page titles (Envelopes, Settings) |
| `display-s` | 28 / 1.15 | Serif 400 | Modal titles (MVP), signer document title |
| `heading-l` | 20 / 1.3 | Geist 600 | Section titles, card titles on marketing |
| `heading-m` | 17 / 1.35 | Geist 600 | Panel titles, settings group titles |
| `heading-s` | 15 / 1.4 | Geist 600 | Table group headers, inline titles |
| `body-l` | 17 / 1.5 | Geist 400 | Ledes (MVP `.lede`) |
| `body` | 15 / 1.5 | Geist 400 | Reading text, disclosure |
| `ui` | 14 / 1.4 | Geist 400/500 | Buttons, inputs, table cells (MVP default) |
| `small` | 13 / 1.4 | Geist 400 | Hints, meta, helper text |
| `caption` | 12 / 1.35 | Geist 400 | Page labels, timestamps |
| `overline` | 12, +0.08em, uppercase | Geist 600, muted | Sidebar section labels (MVP `.sidebar h3`) |

Rules: display serif is never below 24px and never bold. Numbers in tables, zoom and counters
use `font-variant-numeric: tabular-nums`. Hashes and IDs use mono at `small`, with middle
truncation (`a3f9…41c2`) and a copy button. Line length for reading text ≤ 68ch.

### 3.5 Spacing, layout, radius, elevation, motion, z-index

- **Spacing**: 4px base: `--qs-space-1` (4) … `--qs-space-24` (96). Common rhythm: 8 inside
  controls, 12–16 between related items, 24 between groups, 48–96 between marketing sections.
- **Layout**: topbar 52px; MVP tool sidebar 270px; app nav 232px; builder inspector 300px;
  content max 1120px; forms max 440px; prose max 680px.
- **Breakpoints** (literal values in `@media`): sm 480, **md 760** (MVP mobile switch), lg 1024,
  xl 1280. Below md: single column, bottom action bars, sheets instead of side panels.
- **Controls**: heights 30 / 36 / 44. **Touch targets ≥ 44×44px** on any screen a signer uses.
- **Radius**: xs 3 (handles) · sm 6 (icon buttons) · md 8 (buttons, inputs) · lg 10 (cards,
  tiles) · xl 12 (pads) · 2xl 16 (modals, dropzone) · pill. Placed fields: 2px.
- **Elevation**: `xs` hairline, `sm` (MVP `--shadow`) for notices and cards on hover, `md` for
  menus and toasts, `lg` for modals, `page` for PDF pages, `handle` for field handles. Shadows
  are warm-tinted in light mode. Cards at rest are flat (border only).
- **Motion**: 50ms press (translateY 1px, MVP), 150ms colour/hover, 200ms modal rise (8px) and
  fade, 300ms sheet slide and the field-to-field scroll. Easing `--qs-ease-out`. All durations
  collapse to 0 under `prefers-reduced-motion`.
- **Z-index**: fields 1, handles 2, sticky 10, dropdown 20, busy 30, modal 40, toast 50,
  tooltip 60.

### 3.6 Focus and accessibility

- Keyboard focus: `outline: var(--qs-focus-outline); outline-offset: var(--qs-focus-offset)`
  on `:focus-visible`. Inputs additionally get `--qs-focus-ring` (MVP behaviour).
- Target WCAG 2.2 AA everywhere; signer flow is tested with keyboard only and with VoiceOver
  (iOS) and TalkBack.
- Every icon-only button has `aria-label`; every status uses text.
- Live regions: toasts `role="status"`, errors `role="alert"`; signer progress announces
  "Field 3 of 7: Signature, required".

### 3.7 Dark mode (optional, v1 ships it for app chrome)

"Night desk": `#15161b` background, `#1d1f26` surfaces, light ink `#8ea0f0` accent with dark
text on primary buttons. **PDF pages and anything drawn on them stay light** (`.qs-on-page`).
User setting: Light / Dark / System (Settings → Profile). The app writes `data-theme="light|dark"`
on `<html>`; an inline head script resolves System before first paint. Signer pages follow the
system preference; marketing pages are light-only in v1.

---

## 4. Component inventory

Naming: React components in `apps/web/src/ui/` (shared, owned by frontend-shell), PascalCase,
one component per file, CSS class prefix `qs-` (e.g. `.qs-btn`). Feature-specific components stay
in their feature folder. MVP origin is noted where a component already exists.

### 4.1 Actions
- **Button** (`.btn` in MVP): variants `primary` (accent fill, white text), `secondary`
  (surface fill, border; MVP `ghost`), `subtle` (no border, hover fill), `danger` (danger fill,
  for confirmations only), `danger-subtle` (danger text, no fill, e.g. "Void envelope" trigger),
  `link` (MVP `.link-btn`). Sizes `sm` 30, `md` 36, `lg` 44. States: hover, active (1px press),
  focus-visible, disabled (45% opacity, MVP), **loading** (spinner replaces leading icon, label
  stays, width does not change, `aria-busy`). Leading/trailing icon slots, 6px gap.
  One primary per view region.
- **IconButton** (MVP `.icon-btn`): 30×30 (44×44 on signer mobile), radius sm, muted → text on
  hover. Requires `aria-label`; shows a tooltip on hover/focus.
- **Menu / DropdownMenu**: raised surface, radius md, `shadow-md`, items 32px, destructive items
  last and in danger colour, keyboard arrows + typeahead.
- **SplitButton** (builder "Send" + "Save as draft" / "Send test to myself" later).

### 4.2 Inputs
- **TextField** (MVP `.name-input`): label above (ui/500), optional hint below (small/muted),
  error below (small/danger, icon, `aria-describedby`). Height 36 (44 on mobile signer). Raised
  surface, border, radius md, focus = accent border + ring. Optional leading icon, trailing
  action (clear, show password, copy).
- **Textarea**, **Select** (native `<select>` styled, chevron icon), **Combobox** (recipient
  autocomplete from contacts, later), **SearchField** (leading search icon, `Esc` clears, `/`
  focuses on dashboard).
- **Checkbox** and **Radio**: accent-color ink (MVP `.check`), 16px box, label clickable,
  20px tap row on mobile signer becomes 44px.
- **Switch**: for settings booleans ("Set signing order", "Remember on this device").
- **SegmentedControl**: Draw / Type / Upload in the adopt dialog (MVP `.tabs`), Light/Dark/System,
  Monthly/Annual on pricing.
- **ColorSwatch picker** (MVP `.swatch`): signature ink (black / blue), branding accent.
- **Dropzone** (MVP `.dropzone`): dashed 1.5px border mixing ink 40%, radius 2xl, document icon,
  "Drop a PDF here" + "or click to choose a file"; hover/drag-over = accent-soft fill + ink
  border + scale 1.01. Errors render as an inline Notice beneath. Variants: `hero` (landing),
  `panel` (builder upload), `compact` (add another document).
- **DatePicker**: native date input styled, for expiration.
- **FileChip**: uploaded document row: doc icon, name (truncate middle), pages, size, remove.

### 4.3 Data display
- **Table** (envelope list, API keys, team members): surface container, radius lg, border;
  header row sunken, overline-style labels; rows 56px with 2-line cells (title + meta); row hover
  surface-hover; whole row is a link (with a real `<a>` on the title for a11y); sticky header;
  numeric columns right-aligned tabular. Below md, rows become **cards** (title, badge, meta line).
- **StatusBadge**: `status` prop = envelope status + `viewerMustAct` boolean; pill, 22px high,
  caption/600, 12px icon, see §3.2. **RecipientStatusChip**: 20px, same mapping.
- **RecipientAvatar**: initials in recipient colour circle (24/32px), stacked group shows up to
  4 then "+N".
- **ProgressMeter**: "2 of 3 signed" with a thin segmented bar (one segment per signer, filled in
  completed green).
- **Timeline** (audit trail): vertical, left rail with 8px dots, each event = icon, plain-language
  sentence, actor, timestamp (local, with UTC on hover/tooltip), expandable details (IP, user agent,
  event hash in mono). See §5.11.
- **HashText**: mono, middle-truncated, copy button, `title` holds the full value.
- **KeyValueList**: label (muted, small) / value rows for envelope details and certificate summary.
- **Skeleton**: shimmer reused from MVP `.page.loading` for table rows and PDF pages.
- **Card**: surface, border, radius lg, padding 20–24. Hover shadow-sm only if clickable.
- **PlanBadge**: small outline pill with a lock or sparkle icon and the plan name ("Pro",
  "Team", "Enterprise"), accent-soft background. Placed next to commercial feature titles.
- **Kbd**: keyboard hint, mono 12px, radius xs, border.

### 4.4 Feedback
- **Notice / Banner** (MVP `.notice`): inline, tone `info | success | warning | error`, icon,
  text, optional action, dismiss. Used for page-level persistent messages (over quota, envelope
  voided, PDF flattened).
- **Toast**: transient confirmation ("Reminder sent to Dana Okafor", "Link copied"). Bottom-
  centre on mobile, bottom-right on desktop, stack max 3, `shadow-md`, auto-dismiss 5s (errors do
  not auto-dismiss), optional Undo action. Never used for errors that block work (use Notice).
- **Busy overlay** (MVP `.busy`): blurred paper overlay with a sentence ("Preparing your signed
  PDF…"); only for actions over ~300ms that block the whole screen.
- **Spinner**: 16px ring, accent. **ProgressBar** for uploads (determinate).
- **EmptyState**: centred, 44px line icon in muted ink, heading-m title, small/muted one-line
  explanation, one primary action. Copy is specific per context (see screens). No illustrations.
- **InlineError**: small/danger with icon, under the control.

### 4.5 Overlays
- **Modal / Dialog** (MVP `.modal`): width 480 (confirm) / 640 (adopt signature, MVP) / 800
  (preview), radius 2xl, `shadow-lg`, rise+fade. Head: serif display-s title + close IconButton.
  Body padding 20/22. Foot: paper background, top border, actions right, secondary left of
  primary. `Esc` closes unless the action is in progress. Focus trapped; returns focus to trigger.
  Below md, modals become **full-height sheets** (radius 2xl top corners only).
- **ConfirmDialog**: title states the action ("Void this envelope?"), body states consequence
  in one sentence, destructive button repeats the verb ("Void envelope"). Required reason fields
  (void, decline) live inside it.
- **Sheet / Drawer**: bottom sheet on mobile (signer field input, adopt signature, recipient
  list), right drawer on desktop for envelope details from the dashboard (optional v1).
- **Popover** and **Tooltip**: raised, radius md, shadow-md; tooltip dark (`--qs-text` bg,
  `--qs-bg` text, caption size, 6px radius, 400ms delay).

### 4.6 Navigation
- **Topbar** (MVP `.topbar`): 52px, `--qs-topbar-bg`, bottom border. Left: logo + wordmark.
  Middle: contextual (document name in MVP). Right: actions + account menu.
- **AppNav** (signed-in): left rail 232px on ≥ lg: "New envelope" primary button on top, then
  Envelopes (with Action required count), Templates, Quick Sign, Settings; plan/usage card at the
  bottom ("7 of 10 envelopes this month"). Between md and lg the rail collapses to icons with
  tooltips. Below md the rail becomes a menu sheet opened from the topbar, and "New envelope"
  moves into the topbar. No bottom tab bar and no floating action button.
- **Tabs** (MVP `.tabs`): underline 2px accent on active.
- **Stepper** (builder): horizontal, 4 steps: **Documents → Recipients → Fields → Review**.
  Each step: number circle (MVP `.steps b`), label; states `upcoming` (muted), `current` (accent
  number fill, text 600), `complete` (green check in circle, clickable to go back), `error`
  (danger dot when a later validation points back here). Below md: "Step 2 of 4 · Recipients"
  with a thin progress bar.
- **Breadcrumb**: Envelopes / *Envelope title* on detail pages.
- **Pagination**: "Previous / Next" with "1–25 of 140" range text; no numbered pages in v1.

### 4.7 Document components
- **DocumentViewer**: sunken well, pages centred with 14px gap, `shadow-page`, page label
  "Page 2 of 5" in caption. Lazy-renders pages (MVP `PageView`). Zoom control (MVP `.zoom`):
  −, %, +, Fit width. Thumbnails rail (optional, ≥ lg, builder only).
- **FieldBox** (MVP `FieldBox`): three modes:
  - `quick` — MVP behaviour unchanged (ink selection outline, delete ×, grip, resize handle).
  - `builder` — recipient colour fill/border, initials chip, type icon + label, required marker
    (small red asterisk top-right), selection = ink outline 1.5px + handles; double-click opens
    field properties in the inspector.
  - `signer` — own fields: recipient tint, gentle 1px border; **current** field: 2px ink outline,
    soft pulse once (300ms) on arrival, label tag outside the box ("Sign here", "Initial",
    "Date"); completed: filled value, small green check badge; others' fields: 40% opacity,
    not focusable, tooltip "For Dana Okafor".
- **FieldPalette** (MVP `.tool` tiles): builder variant lists field types for the selected
  recipient; tile icon tinted with that recipient's colour.
- **SignaturePad / AdoptSignatureDialog** (MVP `SignatureModal`): reused, with the adoption
  statement and a "Adopt and sign" primary label in the signer flow (§5.8.4).
- **SignerNavBar**: the guided "Next field" control (§5.8.3).

---

## 5. Screens

Conventions: wireframes are schematic (not to scale). "Primary" = the one primary button.
All copy shown is the intended v1 copy unless marked *(example data)*. Routes are proposals;
the architect's router decision wins.

### 5.1 Landing page (`/`) — Quick Sign is the hero

Purpose: let a visitor sign a PDF in under 60 seconds, and understand that Quillsign can also
send documents for signature, is open source, and is honest about data.

```
┌ Topbar: [logo] Quillsign        Pricing  Self-host  GitHub   [Sign in] [Send for signature] ┐
│                                                                                              │
│                         Sign any PDF. *Properly.*          (display-xl, MVP)                │
│     No printing, no scanning, no pasting screenshots into Word. Drop in a document,          │
│     add your signature, download it signed.                                                  │
│                ┌──────────── Dropzone (hero) ────────────┐                                   │
│                │  [doc icon]  Drop a PDF here             │                                   │
│                │        or click to choose a file         │                                   │
│                └──────────────────────────────────────────┘                                  │
│        ① Open the PDF you were sent  ② Draw, type, or photograph  ③ Click where it goes     │
│                 [lock] Your document never leaves this device. Nothing is uploaded.          │
├──────────────────────────────────────────────────────────────────────────────────────────────┤
│ Section: "Need someone else to sign?"  3 cards: Send to anyone · Guided signing · Proof       │
│          (certificate + audit trail)  →  [Send for signature] (secondary)                    │
│ Section: "Evidence you can check" — certificate thumbnail + 4 facts (SHA-256, hash-chained   │
│          audit trail, consent recorded, verify page)                                         │
│ Section: "Open source. Yours to run." — AGPL, self-host in one command (code block),         │
│          [View on GitHub] [Self-hosting guide]                                               │
│ Section: Pricing teaser — 4 plan names + "Quick Sign is free forever" → [See pricing]        │
│ Section: Legal note — what e-signatures are good for, excluded documents (PRODUCT §6.1)      │
│ Footer: product, open source, legal (Terms, Privacy, Disclosure), verify a document           │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Above the fold is the MVP landing, unchanged in layout. Dropping a PDF anywhere on the window
  opens the Quick Sign workspace in place (no navigation, no network).
- Topbar on landing: transparent over paper; becomes `--qs-topbar-bg` with border after 8px scroll.
- Signed-in visitors see "Go to dashboard" instead of Sign in / Send.
- Marketing sections: max 1120px, 96px vertical rhythm, `heading-l` titles in Geist with a
  `display-l` serif section title for the 2 major sections only (avoid serif overload).
- Mobile: hero h1 clamps to 40px; dropzone becomes "Choose a PDF" button-styled dropzone
  (tap opens file picker), 3 steps stack vertically.

### 5.2 Pricing page (`/pricing`)

```
           Simple pricing. Signing is never the paywall.        (display-l)
     Quick Sign is free forever, for everyone, with no account.   (body-l, muted)
                       [ Monthly | Annual · 2 months free ]       (segmented)
┌──────── Free ───────┐┌──────── Pro ────────┐┌─────── Team ──────┐┌──── Enterprise ────┐
│ $0                  ││ $12 /month          ││ $25 /user/month    ││ Custom             │
│ For occasional      ││ For freelancers     ││ For teams          ││ For regulated orgs │
│ senders             ││  [Most popular] tag ││ min 2 users        ││                    │
│ [Start free]        ││ [Start Pro] primary ││ [Start Team]       ││ [Talk to us]       │
│ ✓ 10 envelopes/mo   ││ Everything in Free +││ Everything in Pro +││ Everything in Team+│
│ ...                 ││ ...                 ││ ...                ││ ...                │
└─────────────────────┘└─────────────────────┘└────────────────────┘└────────────────────┘
  Self-hosting:  Community (AGPL, free, no quotas)  ·  Enterprise license (from $20/user/mo)
  Full comparison table (collapsible groups: Sending, Signing, Evidence, Teams, Branding,
  Developers, Security & compliance, Support)
  FAQ (do signers pay? what counts as an envelope? what happens over quota?)
```

- Numbers and plan contents come from `PRODUCT.md` §5.3; the page reads them from the shared
  plan catalog in `packages/core` (no hard-coded copy in two places).
- Plan cards: surface, radius lg; Pro card has a 1.5px accent border and an "Most popular" pill
  (accent-soft). Only one primary button on the page (Pro); the others are secondary.
- Price: `display-m` serif numerals, "/month" in small/muted. Annual toggle shows per-month
  equivalent and "billed yearly" note.
- Comparison table: ✓ (success icon) / — (muted dash) / text values; sticky plan header row;
  community features marked with a small "Open source" tag in the first column.
- Mobile: cards stack, comparison table becomes per-plan accordion.

### 5.3 Sign in / Sign up / Reset (`/login`, `/signup`, `/reset`)

- Centred single card (max 440px) on paper, logo above, serif `display-s` title:
  "Welcome back" / "Create your account" / "Reset your password".
- Sign up fields: Name, Email, Password (show/hide, strength hint "At least 10 characters"),
  terms checkbox sentence with links. Primary: "Create account". Below: "Already have an account?
  Sign in". SSO button area reserved above the form (Enterprise, shown only if the instance has
  SSO configured; never shown as locked here).
- Sign in: Email, Password, "Forgot password?" link right-aligned above the password field.
- Errors: one Notice at the top of the card for auth failures ("That email and password don't
  match"); field errors inline. Never reveal whether an email exists on reset ("If an account
  exists, we sent a link").
- After sign up with a document in Quick Sign (via "Send for signature"), return straight into
  the builder with the PDF carried along (state preserved; the copy says it will now be uploaded).
- Side note under the card: "Just need to sign something? [Use Quick Sign] — no account needed."

### 5.4 App shell (signed in)

Topbar (logo, global search ≥ lg, help, account menu) + AppNav rail (§4.6) + content area
(max 1120, padding 32/24). Plan usage card at the bottom of the rail. The shell never appears on
signer pages or Quick Sign.

### 5.5 Dashboard — Envelopes (`/dashboard`)

```
Envelopes (display-m)                                            [New envelope] (primary)
[ Action required 2 ][ Waiting for others 5 ][ Completed ][ Drafts 1 ][ Declined · voided · expired ][ All ]
[search: Search by title or recipient  /]   [Sent date ▾]  [Sender ▾ (Team)]
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLE                           STATUS                  RECIPIENTS      UPDATED      ⋯  │
│ Lease renewal 2027 *(example)*  ● Needs your signature  (DO)(MK) 0/2    2h ago       ⋯  │
│   to Dana Okafor, Mo Kim                                                                │
│ NDA - Halcyon Labs *(example)*  ◷ Waiting for others    (JR) 1/2 ▮▯     Yesterday    ⋯  │
│ ...                                                                                      │
└──────────────────────────────────────────────────────────────────────────────────────────┘
                                                        1–25 of 140   [Previous] [Next]
```

- **Filters** are the PRODUCT §7.1.8 set, as a segmented filter row with counts (counts for
  Action required and Waiting only; others unnumbered to stay calm). Filter state lives in the URL
  (`/dashboard?status=action`). Default view: Action required if non-empty, else All.
- Columns: Title (+ "to *names*" meta line), Status badge, Recipients (avatars + signed/total
  + ProgressMeter), Updated (relative, absolute in tooltip), row menu.
- Row menu by status: draft → Edit, Delete; sent → View, Remind…, Correct recipient…, Void…,
  Download original; completed → View, Download completed PDF, Download certificate;
  declined/voided/expired → View, Download original, Use as new draft (later).
- Row click → envelope detail (§5.10/5.11). "Needs your signature" rows have an inline
  secondary button "Sign now" that opens the signer flow.
- **Empty states** per filter:
  - All, first run: icon doc; "No envelopes yet"; "Send a PDF to one or more people and track it
    here."; [New envelope]; secondary link "Or sign something yourself with Quick Sign".
  - Action required: "Nothing needs your signature." (no button).
  - Waiting: "Nobody is holding anything up."
  - Completed: "Completed envelopes will appear here."
  - Search no results: "No envelopes match “*query*”." + [Clear search].
- Over-quota (Free): Notice warning above the table: "You've sent 10 of 10 envelopes this month.
  New envelopes will be saved as drafts until 1 Feb, or [upgrade to Pro]." Never blocks viewing.
- Loading: 6 skeleton rows. Mobile: card list, filter row scrolls horizontally, search full width.

### 5.6 Envelope builder (`/envelopes/new`, `/envelopes/:id/edit`)

Full-screen workspace (AppNav hidden), its own topbar:
`[← Envelopes]  Envelope title (inline editable)   Saved ✓   [Stepper]   [Save & close] [Next →]`.
Auto-save on every change (debounced); "Saving…" / "Saved" / "Couldn't save, retrying" text
indicator, never a modal. Back/forward between steps never loses data.

**Step 1 — Documents.** Panel dropzone (max width 640) + FileChips for uploaded PDFs (reorder by
drag, remove). Upload progress per file. Errors inline per chip: not a PDF, too large ("Max
25 MB"), password-protected (MVP copy). Envelope title defaults to the first file name without
extension. Next is enabled once ≥ 1 document is ready.

**Step 2 — Recipients.**
```
Who needs to sign or receive a copy?
[Switch] Set signing order
┌ (1) ● Saffron  Name [Dana Okafor        ]  Email [dana@…        ]  [Signer ▾]  [⋯] ┐
│ (2) ● Teal     Name [                   ]  Email [               ]  [Signer ▾]  [⋯] │
└────────────────────────────────────────────────────────────────────────────────────┘
[+ Add recipient]   [+ Add me]          ⋯ menu: Require access code…, Remove
Message:  Subject [Please sign: Lease renewal 2027]   Message [textarea]
Expires   [in 30 days ▾]
```
- Each row shows its colour dot (assigned on add) so the link to Step 3 is obvious.
- Signing order on: order number column with drag handles; equal numbers allowed (shown grouped
  "Step 1 · signs together"). Off: number column hidden.
- Role select: Signer / Gets a copy (cc). CC rows show no colour (they have no fields).
- Access code: ⋯ menu → inline sub-row "Access code [____] — share it with them yourself, not by
  email." with lock icon.
- Validation inline (email format, duplicate email warning not error). Message and expiration
  live here in v1 (not a separate step) to keep 4 steps.

**Step 3 — Fields.**
```
┌ Left panel 270 ───────────┐┌──────── Document viewer (sunken) ─────────┐┌ Inspector 300 ─┐
│ Placing fields for:       ││                                            ││ Selected field │
│ [● Dana Okafor       ▾]   ││   ┌───────────────┐                        ││ Type Signature │
│ FIELDS (overline)         ││   │(DO) ✎ Signature│ ← saffron field        ││ Recipient [▾]  │
│ [✎ Signature ]            ││   └───────────────┘                        ││ [x] Required   │
│ [AB Initials ]            ││                                            ││ Font size (txt)│
│ [Aa Full name] auto       ││                                            ││ [Delete field] │
│ [@  Email    ] auto       ││                                            ││                │
│ [📅 Date signed] auto     ││                                            ││ — or, nothing  │
│ [T  Text     ]            ││                                            ││ selected: per- │
│ [☐ Checkbox  ]            ││                                            ││ recipient field│
│ RECIPIENTS                ││                                            ││ checklist      │
│ ● Dana  3 fields ✓ sig    ││                                            ││                │
│ ● Mo    0 fields ! no sig ││                                            ││                │
└───────────────────────────┘└────────────────────────────────────────────┘└────────────────┘
```
- Reuses the Quick Sign placement interaction exactly (pick a tool, click on the page; text goes
  where you click; drag, resize, Delete/Backspace, Esc). Tool tiles are MVP `.tool` with the
  icon tinted in the active recipient's colour; "auto" fields carry a small "Auto-filled" caption.
- The **active recipient** selector is always visible; switching recipient is also possible with
  number keys 1–8. Placed fields use recipient colours (§3.3) and the initials chip.
- Field default sizes reuse MVP sizing; signature 200×42 placeholder, initials 90×30,
  checkbox 16×16, text by font size.
- Copy/paste (⌘C/⌘V) and Alt-drag to duplicate a field; arrow keys nudge 1pt (Shift = 10pt).
- Recipient list shows per-signer field count and a warning icon if they have **no signature
  field** ("Mo Kim has no signature field"), per PRODUCT §3.2.4. Below md the builder shows a
  Notice: "Placing fields works best on a larger screen" but remains usable (panels become sheets).

**Step 4 — Review & send.**
- Two columns: left = summary cards (Documents with page counts; Recipients in routing order with
  role, colour, field counts, access-code lock; Message preview as the email will look; Expires on
  *date*); right = document thumbnail strip with field overlays.
- Blocking problems listed at top as an error Notice with "Fix" links back to the step (stepper
  shows an error dot). Warnings (no signature field) need an explicit checkbox acknowledgement.
- Primary: **"Send envelope"** (lg). Confirm dialog not needed (Review is the confirmation), but
  the button shows loading and then routes to the envelope detail with toast "Sent to 2 people".
- Free over-quota: primary becomes "Save as draft" and a warning Notice explains why.

### 5.7 Quick Sign (`/`, after a PDF is dropped)

The MVP, moved not redrawn. Changes are additive:
- Tokens replace the hard-coded colours (aliases make this a no-op visually).
- Field types stay Signature, Initials, Text, Date, Checkmark (Quick Sign does not need name/email).
- Keyboard: tool tiles reachable by Tab; placed fields focusable; arrow nudge as in builder.
- After download, an info Notice: "Signed PDF downloaded." plus a quiet link-button
  "Need someone else to sign too? Send it for signature" (opens sign-in/up, states the document
  will be uploaded). Never a modal, never before the download.
- Signed-in users see the same screen with their account menu in the topbar and an option to use
  their **saved signature** (from Settings) in addition to device-remembered marks.
- Privacy line stays pinned at the bottom of the sidebar ("Your document never leaves this
  browser. Nothing is uploaded.").
- Mobile (existing MVP behaviour): sidebar becomes a bottom panel (max 40vh); keep it, but
  tool tiles become a horizontal scroller of 44px chips to give the page more height.

### 5.8 Signer experience (`/sign/:token`)

No AppNav, no account UI. Topbar shows sender branding if entitled (logo left, brand colour on
primary buttons; see §6), else Quillsign logo. A footer line: "Secured by Quillsign · Disclosure ·
Help". Copy says "document", never "envelope".

**5.8.1 Landing + access code** (if required)
- Card: sender avatar/name, "*Alex Rivera* sent you a document to sign", document title
  (display-s), sender message (quoted, body, max 6 lines with "Show more").
- If access code: TextField "Access code" + hint "*Alex* should have given you this separately."
  Primary "Continue". Wrong code: inline error with attempts left after 3 failures; locked at 5:
  "This link is locked after too many attempts. Ask *Alex* to resend it."

**5.8.2 Consent** (first visit only)
- Same card, below the message: the PRODUCT §6.4 disclosure in body text in a bordered,
  scrollable box (max 240px desktop, full on mobile), "Read the full disclosure" link, the
  required checkbox, primary **"Continue"** (disabled until checked), and secondary text actions:
  "Decline to sign" and "Request a paper copy" (opens a dialog with the sender's contact).
- The document preview is blurred behind the card on desktop to set context without exposing
  fields before consent.

**5.8.3 Document + guided navigation** — desktop
```
┌ Topbar: [logo]  Lease renewal 2027 *(example)*            [Other actions ▾]  [Finish] ┐
├──────────────────────────────────────────────────────────────────────────────────────┤
│                         (sunken well, pages at fit-width ≤ 900px)                      │
│     ┌───────────────────────────── page ─────────────────────────┐                    │
│     │                 ┌─────────────────┐                        │                    │
│     │   Sign here ▸   │ (current field) │  ← 2px ink outline     │                    │
│     │                 └─────────────────┘                        │                    │
│     └────────────────────────────────────────────────────────────┘                    │
├──────────────────────────── SignerNavBar (sticky bottom) ─────────────────────────────┤
│ [‹ Previous]   Field 2 of 5 required · Signature  ▮▮▯▯▯     [Next field ›] (primary)  │
└──────────────────────────────────────────────────────────────────────────────────────┘
```
- On load: a "Start" primary in the nav bar scrolls to the first required field (300ms smooth,
  centred), focuses it, and the label tag reads "Sign here" / "Initial here" / "Fill in" / "Check".
- **Next field** goes to the next *incomplete required* field in reading order (page, then y, then
  x); then optional fields once; when all required are done, the primary morphs into
  **"Finish signing"** (same position, still ink; green is reserved for the Done screen).
- Progress text counts required fields only; optional fields are labelled "Optional" on the tag.
- Auto-filled fields (name, email, date signed) display their values in a dimmed style with an
  "Auto-filled" tooltip and are not counted as steps.
- Other signers' fields: faded, not focusable. Earlier signers' completed values are shown.
- "Other actions" menu: Download original, Decline to sign…, View disclosure, Help.
- Keyboard: Tab/Shift-Tab move through own fields in the same order as Next; Enter activates
  (opens adopt dialog / focuses input / toggles checkbox).

**5.8.3m Document + guided navigation** — mobile (< 760px)
- Topbar 48px: logo, truncated title, "⋯" menu (Decline, Download original, Disclosure).
- Pages at fit-width (pinch-zoom allowed; we re-render at higher scale on zoom end).
- SignerNavBar is a **bottom action bar** (safe-area aware): left progress "2 of 5", right one
  big primary (44px, full remaining width): "Start" → "Next: Signature" → "Finish signing".
  Previous lives in the ⋯ menu (rarely needed).
- Tapping a text field opens a **bottom sheet** with a large input (16px font to avoid iOS zoom),
  the field label, and "Done" / "Next" buttons, instead of typing inside a tiny on-page box.
- Checkboxes toggle in place (hit area expanded to 44px invisible padding).

**5.8.4 Adopt signature**
- MVP `SignatureModal` (Draw / Type / Upload, ink black/blue), titled "Adopt your signature".
  Type tab is the default when the signer's name is known (pre-filled), because it is the most
  accessible; Draw is one tap away.
- Adoption statement above the footer (small, text colour, not muted): "This is the signature
  I will use on this document. By adopting it I agree it is my legally binding electronic
  signature, the same as signing by hand."
- Primary: **"Adopt and sign"**. Fills the current field; later signature fields fill with one
  tap ("Tap to sign" tag) without reopening. Initials have the same dialog, statement adapted.
- "Remember on this device" checkbox from MVP is hidden in signer flow (signers may be on shared
  devices); signed-in users may "Use my saved signature" (shown as a first option card).
- Mobile: full-height sheet; Draw pad uses full width, landscape hint "Turn your phone sideways
  for more room" shown once.

**5.8.5 Finish**
- ConfirmDialog: title "Finish signing?", body "You are about to sign *Lease renewal 2027*.
  This can't be undone.", primary "Sign document", secondary "Go back".
- Busy overlay "Signing…" then the Done screen.

**5.8.6 Decline**
- ConfirmDialog: title "Decline to sign?", body "*Alex Rivera* will be told you declined. The
  document will be cancelled for everyone.", required Textarea "Reason (shared with Alex)",
  danger primary "Decline", secondary "Keep reviewing".
- After: a calm Done-style screen, icon x-circle in muted (not alarming red), "You declined this
  document", "We've let *Alex* know." No further actions besides closing.

**5.8.7 Done**
- Centred, paper background: success check (green, 44px line icon), `display-l` "You're all
  set", body: "You signed *Lease renewal 2027*. When everyone has signed, we'll email the
  completed document to *you@example.com*." (If they were last: "Everyone has signed. The
  completed document is on its way to your inbox.")
- Secondary button "Download a copy" (copy so far / completed). Small Quick Sign mention:
  "Have a PDF of your own to sign? Quillsign is free: [Try Quick Sign]" (only if not white-label).

**5.8.8 Signer edge states** (one shared full-page message layout: icon, display-s title, one
sentence, optional action)
- Not your turn yet (sequential): "It isn't your turn yet. We'll email you when *Dana* has signed."
- Already signed: "You've already signed this document." + Download a copy.
- Voided: "*Alex* cancelled this document." + reason if provided.
- Expired: "This signing link has expired. Ask *Alex* to send it again."
- Declined by someone else: "This document was declined by another signer and is no longer
  available to sign."
- Invalid/unknown token: "This link isn't valid. Check you opened the latest email." (never
  reveal whether the envelope exists).

### 5.9 Settings (`/settings/*`)

Left sub-nav (Profile, Signature, Team, Branding, API keys, Webhooks, Billing & plan, Security)
and content (max 680). Each section: `heading-m` title, small/muted description, form, a sticky
"Save changes" bar that appears only when dirty. Commercial sections show a **PlanBadge** in the
sub-nav and the page; if not entitled, the page renders the real UI in a disabled state under an
upsell Notice ("Branding is part of Pro. [See plans]"), per PRODUCT §7.1.9 ("show locked
features with an upgrade hint instead of hiding them"). On self-hosted Community, the hint says
"Requires an Enterprise license" and links to docs, not to cloud pricing.

| Section | Edition | Contents |
|---|---|---|
| Profile | Community | Name, email (change with verification), avatar initials colour, theme (Light/Dark/System), time zone, sign out everywhere |
| Signature | Community | Saved signature and initials (preview cards, "Change" opens the adopt dialog), default ink; "Used when you sign envelopes and Quick Sign while signed in" |
| Team | **Commercial (Team)** | Members table (name, email, role owner/admin/member/viewer, status), Invite by email, role select, remove; pending invites |
| Branding | **Commercial (Pro)** | Logo upload (SVG/PNG, preview on light), accent colour picker with live contrast check, live preview of signer landing and email; white-label toggle marked Enterprise |
| API keys | Community (rate-limited on Free) | Table: name, prefix (`qs_live_ab12…`), created, last used, Revoke. "Create API key" → dialog with name → shows the key **once** in a mono field with Copy and the warning "You won't see this key again." |
| Webhooks | Community code; **cloud Pro** | Endpoint list, events, signing secret (reveal once), recent deliveries |
| Billing & plan | Cloud only | Current plan card, usage meters (envelopes this month, API calls), change plan; self-host shows license status instead (Enterprise key paste field) |
| Security | Community; SSO **Commercial (Enterprise)** | Password change, sessions list; SSO/SCIM section locked with PlanBadge |

### 5.10 Envelope detail — in progress (`/envelopes/:id`)

```
Envelopes / Lease renewal 2027                         [Remind…] [More ▾ Void, Correct, Download original]
Lease renewal 2027 (display-m)   ◷ Waiting for others      Sent 2 Jan · Expires 1 Feb
┌ Recipients (routing order) ───────────────────────┐ ┌ Document preview ─────────────┐
│ 1 (DO) Dana Okafor  dana@…  Signer  ✓ Signed 3 Jan │ │ thumbnail pages with field     │
│ 2 (MK) Mo Kim       mo@…    Signer  ◉ Viewed       │ │ overlays in recipient colours  │
│        [Remind] [Correct email]                     │ │ [Open full view]               │
│ – (JR) J. Ruiz      j@…     Gets a copy             │ └────────────────────────────────┘
└─────────────────────────────────────────────────────┘
Activity (Timeline, newest first, last 5) [View full audit trail]
```
- Remind: dialog with optional note, "Send reminder"; toast on success; disabled for 1h after a
  reminder with explanatory tooltip.
- Correct: dialog "Correct Mo Kim's email" with warning "Their current link will stop working."
- Void: ConfirmDialog with required reason; result banner on page: neutral Notice "Voided on
  *date* by *you*: *reason*".

### 5.11 Envelope detail — completed, with audit trail

Same layout; status badge Completed; primary actions **"Download completed PDF"** (includes the
certificate) and secondary "Download certificate only". Then:

- **Evidence card** (KeyValueList): Envelope ID (mono, copy), Original document SHA-256 (HashText),
  Completed document SHA-256, Audit chain head hash, Completed at (local + UTC). Link: "Verify a
  copy" → public verify page.
- **Audit trail** (full Timeline, oldest first, grouped by day): each event one plain sentence:
  - `envelope.created` → "*Alex Rivera* created the envelope"
  - `envelope.sent` → "*Alex* sent the envelope to 2 signers"
  - `recipient.viewed` → "*Dana Okafor* opened the document"
  - `recipient.consented` → "*Dana* agreed to use electronic records (disclosure v1)"
  - `recipient.signed` → "*Dana* signed" + small signature image
  - `envelope.completed` → "Everyone signed. Completed document generated."
  Each row expands to: timestamp UTC ISO 8601, IP, user agent summary, event hash and previous
  hash (HashText). Icons per event family (doc, send, eye, shield, pen, check, x, mail).
  "Export audit trail (JSON)" link for sender; org-wide audit log is Enterprise (separate page).
- **Public verify page** (`/verify`): dropzone "Drop a completed PDF to check it", hashes in the
  browser (file is not uploaded; only the hash is sent), result: success Notice "This document
  matches envelope *ID*, completed *date*" or warning "We have no record of this exact file. It
  may have been changed after signing, or it wasn't completed with this Quillsign instance."

### 5.12 Certificate of completion (PDF, generated by server)

Implemented by core (`packages/core`, pdf-lib). Must print well in black and white and stay
readable when faxed or photocopied: no tinted backgrounds carry meaning, no colour-only cues.

- **Page**: the original document's first-page size when it is A4 or Letter, otherwise Letter;
  48pt margins; one column; continued pages repeat a slim header ("Certificate of completion ·
  Envelope *ID* · Page n of N").
- **Fonts** (embed, subset): Instrument Serif for the title only; Geist 9.5/13pt body, 600 for
  labels; Geist Mono 8pt for IDs and hashes (wrap at 32 hex chars, two lines per SHA-256).
  Fallbacks: Times-Roman / Helvetica / Courier standard fonts if embedding fails.
- **Colour**: text `#1b1c22`, labels `#62615d`, rules 0.5pt `#c9c2b3`, a single 2pt ink
  (`#1c2f8f`) rule under the title. Brand logo replaces the Quillsign mark only if `branding`
  is entitled; "Generated by Quillsign" footer stays unless `white_label`.

```
┌────────────────────────────────────────────────────────────────────────┐
│ [mark] Quillsign                                 Envelope ID  9f2c…   │
│ Certificate of completion            (serif 24pt)                     │
│ ══════════════ (2pt ink rule) ═══════════════════════════════════════ │
│ SUMMARY                                                                │
│ Title        Lease renewal 2027          Status     Completed          │
│ Sender       Alex Rivera <alex@…>        Created    2027-01-02T09:12Z  │
│ Pages        4 (1 document)              Sent       2027-01-02T09:14Z  │
│                                          Completed  2027-01-03T16:40Z  │
│ DOCUMENTS                                                              │
│ Lease renewal 2027.pdf · 4 pages                                       │
│   Original SHA-256   3a7b… (full, mono, 2 lines)                       │
│   Completed SHA-256  c01d… (full, mono, 2 lines)                       │
│ RECIPIENTS (one block each, never split across pages)                  │
│ 1 · Dana Okafor <dana@…> · Signer · Routing order 1                    │
│   Authentication  Email link, access code       ┌──────────────────┐  │
│   Consent         2027-01-03T16:31Z, v1         │ signature image  │  │
│   Viewed          2027-01-03T16:30Z             │   160 × 48pt     │  │
│   Signed          2027-01-03T16:38Z             └──────────────────┘  │
│   IP / device     203.0.113.7 · Safari on iOS                          │
│ EVENT LOG  table: Time UTC · Event · Actor · IP, 0.5pt rules           │
│ VERIFICATION                                                           │
│   Audit chain head  5d1e… (mono)                                       │
│   To check a copy: open <instance>/verify and drop the PDF. The file   │
│   is hashed in your browser; only the hash is compared.                │
│ ─────────────────────────────────────────────────────────────────────  │
│ Generated by Quillsign · Page 1 of 2                                   │
└────────────────────────────────────────────────────────────────────────┘
```

- Section labels: overline style (Geist 600 8pt, +0.08em, uppercase, muted).
- Event log uses the same plain-language sentences as the web Timeline (§5.11) plus the event
  code in mono at 7pt beneath, so it reads for humans and maps to the data.
- All timestamps UTC ISO 8601 with `Z`; the summary repeats completed time in the sender's
  time zone in brackets.
- Declined signers get "Declined" + reason in place of the signature box; CC recipients list
  only name, email, role and "Received completed copy".
- *(Example data in the sketch only.)*

### 5.13 Transactional emails

Rendered by backend templates (dev adapter writes them to the outbox, so they must also read
well as plain text).

- **Layout**: 100% width paper (`#f5f2ec`) background; centred 560px white card, radius 12,
  1px `#ddd7ca` border; 32px padding (20px under 600px width). Logo (Quillsign mark + wordmark,
  or brand logo max 40px high if `branding`) above the card, left-aligned with it.
- **Type**: headline Instrument Serif 26px with Georgia fallback (web font optional in email);
  body 15/1.5 Geist → `-apple-system, Segoe UI, Helvetica, Arial`; meta 13px `#62615d`.
- **Button**: one per email, bulletproof table button, 44px high, radius 8, ink `#1c2f8f`
  background (brand accent if entitled, contrast-guarded per §6), white 15px/600 text.
  The raw link is repeated under the button in 13px for clients that strip buttons.
- **Sender message**: quoted block with a 3px `#ddd7ca` left border, sender name above it.
- **Footer** (13px muted): why you got this email, "Secured by Quillsign" (removed only with
  `white_label`), and for signing links: "Don't forward this email: the link lets anyone sign as
  you." No tracking pixels, no remote images except the logo.
- **Subjects and buttons**:

| Template | Subject | Headline | Button |
|---|---|---|---|
| Invite | *Alex Rivera* sent you "*Title*" to sign | Please review and sign | Review and sign |
| Reminder | Reminder: "*Title*" is waiting for your signature | Still waiting for your signature | Review and sign |
| Your turn (sequential) | It's your turn to sign "*Title*" | It's your turn to sign | Review and sign |
| Completed | Completed: "*Title*" | Everyone has signed | Download document |
| Declined (to sender + others) | Declined: "*Title*" | *Dana Okafor* declined to sign | View envelope (sender only) |
| Voided | Cancelled: "*Title*" | *Alex Rivera* cancelled this document | none |
| Expired | Expired: "*Title*" | This document expired before everyone signed | View envelope (sender only) |
| Corrected link | Updated signing link for "*Title*" | Your signing link has changed | Review and sign |
| Verify email / reset password | Confirm your email / Reset your Quillsign password | as subject | Confirm email / Reset password |

Access codes are never included in any email; invites for code-protected recipients add one
line: "You'll need an access code from *Alex* to open it."

---

## 6. Custom branding (commercial, Pro+)

- Brand accent overrides `--qs-accent`, `--qs-accent-hover`, `--qs-accent-soft` **only on signer
  pages and emails**, never in the sender app or Quick Sign.
- Contrast guard: if white text on the brand colour is below 4.5:1, darken it in OKLCH lightness
  steps until it passes; show the adjusted colour in the Branding preview with a note.
- Recipient colours, status colours, the consent wording and the "Secured by Quillsign" line are
  not brandable (the last only removable with Enterprise white-label).
- Logo: max height 32px in topbar, 40px in emails; auto-placed on a white chip if the logo has a
  transparent background and low contrast against paper.

---

## 7. Content rules

- Sentence case for all UI text; title case only for proper names.
- Dates: relative in lists ("2h ago", "Yesterday", then "3 Jan"), absolute in details
  ("3 Jan 2027, 14:05"), ISO 8601 UTC in evidence views and certificate.
- Names before emails; show email when names collide.
- Numbers: "1 field" / "2 fields" (always pluralize correctly).
- Never blame the user; say what happened and what to do.
- No lorem ipsum anywhere in shipped UI; example data in docs is marked *(example data)*.

---

## 8. Hand-off notes for frontend

1. Import `tokens.css` once in `apps/web` before any feature CSS; delete hard-coded hex values
   as features are touched (aliases keep MVP CSS working meanwhile).
2. Load fonts in `index.html` (MVP link + `Geist+Mono:wght@400;500`). Self-host fonts for
   self-hosted builds is a nice-to-have (privacy), tracked as a task.
3. Shared primitives first (Button, IconButton, TextField, Checkbox, Switch, Notice, Toast,
   Modal, StatusBadge, RecipientAvatar, EmptyState, Table, Stepper), then features.
4. Use the board for questions to `designer`; a screen that needs a decision not covered here
   gets a `question` message with audience `design`.
