# Quillsign Design System — v2

Owner: design (designer-v2). Status: **v2, approved direction** (board decisions
`design:redesign-pending`, `design:direction-v2`, `design:v2-*`). Supersedes v1 (warm paper + ink
blue, Instrument Serif, Geist), which the founder rejected.

- Tokens: [`docs/design-tokens-v2.css`](./design-tokens-v2.css) → replaces
  `apps/web/src/styles/tokens.css` verbatim (same variable names, so the swap restyles the app
  centrally).
- Fonts: [`docs/fonts-v2/`](./fonts-v2/README.md) (Inter v4.1 variable, OFL, self-hosted).
- Rollout: [`docs/REDESIGN_PLAN.md`](./REDESIGN_PLAN.md) (parallel tasks on the board).
- Product vocabulary (envelope statuses, roles, field types, plans): [`PRODUCT.md`](./PRODUCT.md) §4.

What did **not** change: the screen inventory, flows, copy rules, accessibility rules, component
inventory and API (`frontend:ui-kit-api`), recipient colour *mechanics*, the signer flow, the
locked-feature pattern, and the branding rules. v2 replaces the **visual language** only.

---

## 1. Direction

**Premium, modern, clean, corporate.** Quillsign handles legal documents for businesses. It should
look like serious financial-grade software: calm white space, precise lines, a single confident
blue, crisp sans-serif type, nothing decorative. Think "a well-made bank or infrastructure
dashboard", not "a stationer" and not "a growth-hacked SaaS".

### 1.1 Principles

1. **Precise.** 1px hairlines, a 4px grid, aligned edges, consistent radii (6 controls / 8
   containers / 12 overlays). Nothing approximately placed.
2. **Quiet surfaces, one accent.** White and gray-50 do the work. Blue appears only where it
   means something: the primary action, links, selection, focus, "your turn". Never decorative
   blue panels or gradients.
3. **Type carries the hierarchy.** Inter only. Size, weight (400/500/600) and tight tracking on
   large sizes create hierarchy; colour and boxes don't. No serif, no italics for emphasis, no
   accent-coloured words in headings.
4. **Trustworthy evidence.** Hashes, timestamps and audit trails are presented like a financial
   statement: tabular numbers, mono for IDs, labelled key/value grids.
5. **Zero confusion.** One primary action per view region. Signers are guided field by field.
6. **The document is the hero.** PDF pages sit on a light gray well, always white, with a
   precise page shadow. Chrome recedes.
7. **Never colour alone.** Every status = icon + label + colour; every recipient colour has an
   initials chip; every error has text.
8. **Restrained motion.** 120–240ms, ease-out, no bounce, no scale-ups larger than 1%, no confetti.
9. **Free means good.** Community features aren't visually second-class; commercial ones are shown
   with a quiet PlanBadge, never nagging inside the signing flow.

### 1.2 What to remove everywhere (v1 → v2)

| v1 | v2 |
|---|---|
| Warm paper `#f5f2ec` backgrounds, warm-tinted shadows | Cool white / gray-50 (`--qs-bg`), navy-tinted low-opacity shadows |
| Ink blue `#1c2f8f` | Quill blue `#2456e6` (`--qs-accent`) |
| Instrument Serif display, weight 400 | Inter 600 with negative tracking (`--qs-weight-display`, `--qs-tracking-display-*`) |
| `<em>` in headings = italic accent word ("Sign any PDF. *Properly.*") | Plain headings. Remove `<em>`; if emphasis is needed, use a second muted line, never colour/italic |
| Geist UI | Inter UI (`--qs-font-sans`), `font-feature-settings: var(--qs-font-features)` |
| Pill-shaped status badges | 6px-radius badges, 22px high, dot/icon + label |
| Radii 8/10/16 | 6/8/12 |
| Modal title in display serif 28px | Modal title `heading-l` 18/600 |

### 1.3 Voice (unchanged)

| Do | Don't |
|---|---|
| "Sign a PDF now" | "Get started for free today!" |
| "Waiting for Dana Okafor" | "Pending recipient action" |
| "Couldn't open that PDF. It may be damaged." | "Error 422: invalid input" |
| "This can't be undone." | "Are you sure?" |
| "Envelope" in sender UI, "document" in signer UI | "Envelope" shown to signers |

Corporate does not mean stiff: copy stays plain, short and human. Sentence case everywhere.

### 1.4 Stripe-grade craft (founder directive, 2026-12-24)

The founder wants Quillsign to take its **design principles and level of craft from Stripe**: the
dashboard, the marketing site and the docs. We borrow *principles and patterns*, never identity.
**Do not copy:** Stripe's name, logo, purple (`#635BFF`), navy (`#0A2540`), the diagonal
"wave"/mesh gradient, their fonts, illustrations, icons, copy or exact layouts. Our accent stays
Quill blue `#2456e6`; our type stays Inter.

**Principles we adopt**

1. **Clarity is the product.** Every screen answers "what is this, what state is it in, what can I
   do next" in the first glance. Object header = title + status badge + primary fact + actions.
2. **Information density with hierarchy.** Dashboard text is 14px (13px secondary); tables are
   compact (row 44px, cell padding 12/16) but breathe through alignment and hairlines, not empty
   space. Marketing is the opposite: very generous whitespace, big confident type.
3. **Precision in the details.** Tabular figures, right-aligned numbers, mono IDs with a one-click
   copy button, relative times with exact timestamp on hover, perfectly aligned baselines.
4. **Surfaces by layering, not borders everywhere.** Cards: white, 8px radius, a hairline ring
   (`0 0 0 1px rgb(13 21 38/6%)`) plus a very soft drop shadow (`--qs-shadow-sm`). Avoid
   heavy 1px gray borders boxing every block.
5. **Progressive disclosure.** Summary first; details in sections lower on the page, drawers, or
   "Show more". Advanced options collapse.
6. **Consistent object pages.** Breadcrumb → header (title, id with copy, status, key metric,
   actions right) → two-column body: main column (documents, timeline/events, recipients)
   + right rail of key/value **Details** (label in muted 13px above or left, value 14px).
7. **Events timeline** like a financial event log: dot + verb sentence + relative time, newest
   first, each expandable to the raw event (JSON/hash) in mono.
8. **Filter chips.** List filters are small dashed-outline chips ("+ Status", "+ Date",
   "+ Sender") that become solid when set; search is inline; results count shown.
9. **Forms like a great checkout.** Labels above, 36px inputs (40px on mobile), soft accent focus
   halo (`0 0 0 3px` accent at 20%), inline validation on blur, grouped inputs share borders,
   helper text muted below.
10. **Empty states teach.** Small line illustration/icon, one sentence, primary action, a link to
   the relevant doc/guide.
11. **Keyboard first.** `/` focuses search, `n` new envelope, `?` shortcut sheet, Esc closes;
   command menu (Cmd-K) for navigation where practical.
12. **Marketing pages sell with the product itself.** Hero: large tight headline (56–72px,
   600, tracking -0.03em), one-line subhead, two CTAs, and a **layered, real-looking product UI
   composition** (floating cards with `--qs-shadow-xl`, slight overlap). Sections start with a
   small accent eyebrow label, then headline, then a grid of features with small icons.
   Subtle background: faint grid lines or a soft blue radial wash in *our* palette, used once
   per page at most. One dark section (our navy `--qs-gray-950`/ink) for developer/API content
   with a real code sample.
13. **Docs-quality developer surface.** API docs and the API keys / webhooks screens show code
   samples (curl / JS) with copy buttons, mono, syntax-tinted in our palette.
14. **Motion with purpose.** 150–200ms ease-out on hover/press/open; skeleton loaders that match
   final layout; no spinners for page loads where a skeleton fits.
15. **Polish is a feature.** Focus rings visible, hover states on every interactive row, cursor
   correct, truncation with tooltips, no layout shift on load.

---

## 2. Brand

- **Name**: Quillsign, one word, capital Q only.
- **Mark**: the existing signature-stroke glyph (path unchanged) in a 32×32 rounded square,
  **radius 7** (was 8), fill `--qs-accent` (`#2456e6`), white stroke 2.4. Optional
  "navy" variant (fill `#0d1526`) for monochrome contexts (certificate, favicon on light tabs is
  the blue one). Files: `apps/web/public/favicon.svg` (update fill), `apps/web/src/app/Logo.tsx`.
- **Wordmark**: "Quillsign" in **Inter 600, 17px, tracking −0.02em, `--qs-text`** (navy), 8px
  after a 24px mark in the app topbar; 28px mark + 19px wordmark on marketing. Never in the
  accent colour, never serif. Minimum mark size 16px; clear space = half the mark.
- **Colour**: neutral cool grays + navy text + one blue. No secondary brand colours. Recipient
  and status colours are functional, not brand.
- **Type**: Inter (variable) for all text including headings and the wordmark. Geist Mono for IDs,
  hashes, API keys and the audit view. Signature fonts (Dancing Script, Great Vibes, Caveat, Mrs
  Saint Delafield) for typed signatures only, never UI.
- **Icons**: Lucide (ISC), 24px grid, **stroke 1.75** (was 1.8; reads crisper with Inter),
  `currentColor`, round caps. 16px in dense UI (buttons, menus, table), 18px in nav, 20px in
  tiles, 24px in empty states (inside a 48px rounded-square well). MVP custom field-type icons are
  kept, redrawn at 1.75 stroke if needed.
- **Illustration**: none. Marketing uses real product UI (screens rendered from the app, or built
  in HTML/CSS) inside a framed "product shot" (§5.1). Empty states use a single icon in a soft
  well, no cartoons.

---

## 3. Tokens

All tokens are CSS custom properties prefixed `--qs-`. Components use **semantic** tokens
(`--qs-bg`, `--qs-accent`, ...), never primitives. v1 primitive names (`--qs-paper-*`,
`--qs-stone-*`, `--qs-ink-*`) still exist as deprecated aliases to v2 primitives so nothing breaks
on swap; redesign tasks replace their uses. MVP aliases (`--paper`, `--ink`, ...) are kept for
`styles/mvp.css`.

### 3.1 Colour (light, default)

Primitives: `--qs-gray-{0,25,50,100,150,200,300,400,500,600,700,800,850,900,950}`,
`--qs-blue-{50…950}`, `--qs-green-*`, `--qs-red-*`, `--qs-amber-*`.

| Role | Token | Value | Use |
|---|---|---|---|
| App background | `--qs-bg` | `#f7f8fa` gray-50 | Page background (app, marketing, signer) |
| Sunken | `--qs-bg-sunken` | `#f0f2f5` gray-100 | Document viewer well, code blocks, segmented-control track |
| Surface | `--qs-surface` | `#ffffff` | Cards, tables, modals, topbar, nav rail |
| Raised | `--qs-surface-raised` | `#ffffff` | Inputs, menus, popovers (lifted by shadow) |
| Subtle surface | `--qs-surface-subtle` NEW | `#fbfcfd` | Table header row, modal/card footers |
| Hover / pressed / selected | `--qs-surface-hover` / `-pressed` / `-selected` | `#f0f2f5` / `#e9ecf1` / `#f3f6ff` | Rows, items, ghost buttons; selected = faint blue |
| Border | `--qs-border` | `#dfe3e9` | Every hairline: cards, tables, dividers |
| Strong border | `--qs-border-strong` | `#c6ccd6` | Secondary buttons, emphasized separators |
| Input border | `--qs-border-input` NEW / `-hover` | `#c6ccd6` / `#a3abb9` | Text inputs, selects, textareas |
| Control outline | `--qs-border-control` NEW | `#858fa0` | Checkbox, radio, switch-off (3.2:1, WCAG 1.4.11) |
| Text | `--qs-text` | `#0d1526` navy near-black | Body and headings (18:1 on white) |
| Muted | `--qs-text-muted` | `#4f5a6d` | Hints, meta, table secondary line (≥ 5.9:1 on every light surface) |
| Subtle | `--qs-text-subtle` | `#677285` | Placeholders, disabled (4.9:1 white, 4.6:1 bg). Never essential info |
| Accent | `--qs-accent` / `-hover` / `-active` | `#2456e6` / `#1c45c4` / `#18399e` | Primary buttons, links, selection, focus, "your turn" |
| Accent soft | `--qs-accent-soft` / `-softer` / `-border` / `-strong` | `#ebf1ff` / `#f3f6ff` / `#c5d5ff` / `#1c45c4` | Selected tiles, info notices, sent badge; `-strong` = text on soft |
| Success | `--qs-success` (+`-strong`, `-soft`, `-border`) | `#0e7a4d` | Completed, signed, saved |
| Danger | `--qs-danger` (+`-hover`, `-strong`, `-soft`, `-border`) | `#c4302b` | Declined, destructive, errors |
| Warning | `--qs-warning` (+`-strong`, `-soft`, `-border`) | `#a15c07` | Expiring, expired, over quota |
| Info | `--qs-info` (+`-strong`, `-soft`, `-border`) | `#2456e6` | Info notices |
| Inverse | `--qs-inverse-{bg,surface,border,text,text-muted,accent}` NEW | navy `#0d1526` … | Tooltips, dark marketing band, terminal/code block |
| Page | `--qs-page` | `#ffffff` | PDF page, every theme |

**Contrast (computed, WCAG 2.x):** text ≥ 16.2:1 on all light surfaces; muted ≥ 5.88:1 on
white/bg/sunken/hover; subtle 4.86:1 white, 4.57:1 bg; accent on white 5.92:1; white on accent
5.92:1 (hover 7.78:1); white on danger 5.52:1; status badge fg/bg ≥ 5.92:1 (all seven); recipient
fg on white ≥ 5.14:1 and on own tint ≥ 4.64:1; control outline 3.26:1 on white.

### 3.2 Status badges

Each badge = **icon (14px) + label + colour**. Shape: **22px high (sm 20px), radius 6, padding
0 8px, 1px border, `--qs-text-caption` 12px / 500**, icon gap 6px. Statuses are `PRODUCT.md` §4.

| Status (code) | Sender label | Icon (Lucide) | Tokens | Style |
|---|---|---|---|---|
| `draft` | Draft | `pencil-line` | `--qs-status-draft-*` | Gray tint |
| `sent`, current user must act | **Needs your signature** | `pen-line` | `--qs-status-action-*` | **Solid blue**, white text — the only solid badge |
| `sent`, others must act | Waiting for others | `clock` | `--qs-status-sent-*` | Blue tint |
| `completed` | Completed | `circle-check` | `--qs-status-completed-*` | Green tint |
| `declined` | Declined | `circle-x` | `--qs-status-declined-*` | Red tint |
| `expired` | Expired | `hourglass` | `--qs-status-expired-*` | Amber tint |
| `voided` | Voided | `circle-slash` | `--qs-status-voided-*` | Outline only, muted text |

**Recipient status chips** (RecipientStatusChip): 20px, same radius and token sets, icon 12px.

| Recipient status | Label | Tokens |
|---|---|---|
| `pending` | Waiting their turn | voided (outline) |
| `sent` | Sent | sent |
| `viewed` | Viewed | sent, `eye` icon |
| `signed` | Signed | completed |
| `declined` | Declined | declined |
| `cc` role, any | Gets a copy | draft, `mail` icon |

### 3.3 Recipient colours (field colours, tuned for white pages)

8 slots, assigned on add and stored as `color_index` 0–7 (stable across reordering; cycles after
8 with a **dashed** field border). **Blue is never a recipient colour**: on the page, blue means
"selected" (builder) or "you / current field" (signer).

| # | Name | `--qs-recipient-N-fg` (border, label, chip bg) | `--qs-recipient-N-bg` (field fill) | fg on white / on bg |
|---|---|---|---|---|
| 1 | Amber | `#a65a00` | `#fdf2e1` | 5.14 / 4.64 |
| 2 | Teal | `#0b7268` | `#def5f1` | 5.80 / 5.09 |
| 3 | Violet | `#7340c8` | `#f1ebfd` | 6.37 / 5.47 |
| 4 | Leaf | `#45751c` | `#ebf4e1` | 5.51 / 4.87 |
| 5 | Magenta | `#bb1f63` | `#fce8f0` | 6.02 / 5.14 |
| 6 | Cyan | `#0a6e8c` | `#dff2f8` | 5.80 / 5.02 |
| 7 | Vermilion | `#b2421c` | `#fdebe4` | 5.69 / 4.93 |
| 8 | Slate | `#4b5870` | `#edf0f4` | 7.17 / 6.27 |

Rules:
- Field on page: fill `-bg` at 100%, **1.5px** border `-fg`, radius 3, type icon (14px) + label
  ("Signature") in `-fg` 12px/500; **initials chip** top-left, outside-overlapping by 6px:
  `-fg` background, white 10px/600 text, radius 4, height 16. The chip makes colour non-essential.
- Everything drawn on a PDF page sits inside `.qs-on-page` (pins light values).
- In recipient lists: 8px dot + the same initials avatar (RecipientAvatar, 24/32px circle).
- Dark mode lifts `-fg` for chrome only (chips, lists); the page keeps light values.

### 3.4 Typography — Inter only

Inter variable (wght 100–900, opsz 14–32). Global baseline (in `styles/base.css`, §8):
`font-family: var(--qs-font-sans); font-feature-settings: var(--qs-font-features);
font-optical-sizing: auto; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility`.
Inter's optical-size axis automatically switches to the Display cut at large sizes; the tracking
values below are tuned for that.

| Token | Size / leading | Weight | Tracking | Use |
|---|---|---|---|---|
| `display-xl` | clamp(40–64px) / 1.05 | 600 | −0.032em | Landing hero only |
| `display-l` | clamp(32–44px) / 1.1 | 600 | −0.028em | Pricing hero, marketing section titles, signer "Done" |
| `display-m` | 28 / 1.2 | 600 | −0.022em | App page titles (Envelopes, Settings, envelope title) |
| `display-s` | 24 / 1.25 | 600 | −0.019em | Auth card title, signer document title, edge-state titles |
| `heading-l` | 18 / 1.4 | 600 | −0.014em | **Modal titles**, card titles, marketing feature titles |
| `heading-m` | 16 / 1.45 | 600 | −0.011em | Panel titles, settings group titles |
| `heading-s` | 14 / 1.45 | 600 | −0.006em | Inline titles, table primary cell (500) |
| `body-l` | 17 / 1.6 | 400 | −0.012em | Ledes (marketing, auth subtitle) |
| `body` | 15 / 1.6 | 400 | −0.009em | Reading text, disclosure, email body |
| `ui` | 14 / 1.43 | 400/500 | −0.006em | Buttons (500), inputs, table cells, nav (500) |
| `small` | 13 / 1.45 | 400 | −0.003em | Hints, meta, helper text, table secondary line |
| `caption` | 12 / 1.4 | 400/500 | 0 | Badges (500), page labels, timestamps |
| `overline` | 11 / 1.4, uppercase | 600 | +0.06em | Table headers, sidebar section labels, certificate labels; muted |

Rules:
- Headings are **600**, never 700+ (700 only for big stat numbers). Body 400, controls 500.
- Never italic for emphasis or decoration. `<em>` inside headings renders upright and inherits
  colour (base.css guard); remove such `<em>` from copy as screens are touched.
- `font-variant-numeric: tabular-nums` for tables, counters, prices, zoom, timestamps, progress.
- Hashes and IDs: mono 12–13px with middle truncation (`a3f9…41c2`) + copy button.
- Reading line length ≤ 68ch.

### 3.5 Spacing, layout, radius, elevation, motion, z-index

- **Spacing — 4px grid**: `--qs-space-1` (4) … `--qs-space-32` (128). Only `0-5` (2) and `1-5`
  (6) are off-grid, for icon gaps. Rhythm: 8 inside controls, 12–16 between related items, 24
  between groups, 32 between page sections in the app, 96–128 between marketing sections.
- **Layout**: topbar 56; nav rail 240 (collapsed 64 between md and lg); Quick Sign sidebar /
  builder left panel 272; inspector 300; content max 1200 (padding 32 desktop, 16 mobile); forms
  max 400; prose 680.
- **Breakpoints** (literal in `@media`): sm 480 · **md 760** · lg 1024 · xl 1280. Below md: single
  column, bottom action bars, sheets instead of side panels.
- **Controls**: heights **32 / 36 / 44** (sm / md / lg). Touch targets ≥ 44×44 on signer screens.
- **Radius**: xs 4 (handles, kbd, field initials chip) · sm 6 (icon buttons, badges, menu items) ·
  md 6 (buttons, inputs, notices) · lg 8 (cards, tables, menus, popovers, toasts, tool tiles) ·
  xl 10 (dropzone, signature pad) · 2xl 12 (modals, sheets) · pill (avatars, switch, progress).
  Placed fields 3.
- **Borders**: 1px everywhere (`--qs-border`). Exceptions: placed fields 1.5px; dropzone 1.5px
  dashed; focused input border 1px accent + ring.
- **Elevation** (navy-tinted, layered): `xs` cards at rest (with border), `sm` secondary buttons
  and hover-lift cards, `md` menus/popovers/toasts, `lg` modals/sheets, `xl` marketing product
  shot, `page` PDF pages (includes a 1px 6% ring so pages read on gray-100), `handle`, `inset`
  inputs. In light mode **never a shadow without a border** (except PDF pages and toasts).
- **Motion**: press 50ms (translateY 0.5px, no scale); hover/colour 120ms; menus, toasts, modal
  rise (4px + fade) 180ms; sheets and the signer field-to-field scroll 240ms. Easing
  `--qs-ease-out` in, `--qs-ease-in` out. Skeleton shimmer 1.4s linear. No bounce, no spring, no
  rotation. All durations collapse to 0 under `prefers-reduced-motion`.
- **Z-index**: fields 1, handles 2, sticky 10, dropdown 20, busy 30, modal 40, toast 50,
  tooltip 60.

### 3.6 Focus and accessibility

- Keyboard focus on everything: `outline: var(--qs-focus-outline); outline-offset:
  var(--qs-focus-offset)` on `:focus-visible` (2px blue, 2px offset). Never remove outlines
  without replacing them.
- Inputs/selects/textareas: on focus, border → `--qs-accent` and `box-shadow: var(--qs-focus-ring)`
  (3px 20% blue halo), no outline. Invalid: border `--qs-danger`; focused invalid uses
  `--qs-focus-ring-danger`.
- Buttons inside a dark/inverse band use `outline-color: var(--qs-inverse-accent)`.
- WCAG 2.2 AA everywhere; signer flow tested with keyboard, VoiceOver iOS and TalkBack.
- Every icon-only button has `aria-label` + tooltip; every status uses text.
- Live regions: toasts `role="status"`, errors `role="alert"`; signer progress announces
  "Field 3 of 7: Signature, required".
- `::selection { background: var(--qs-selection-bg) }`.

### 3.7 Dark mode (optional second theme)

Shipped as tokens; app chrome only. Deep navy-black `#0a0e15` background, `#121822` surfaces,
`#1a212d` raised, hairlines `#232b38`, text `#e9edf4`, muted `#9ba5b6`, accent lifts to
`#7aa0ff` with **dark text on primary buttons** (`--qs-text-on-accent: #06122e`, 7.3:1). Shadows
become black + a 1px 4–5% white ring. **PDF pages and anything on them stay light**
(`.qs-on-page`). User setting Light / Dark / System (Settings → Profile); `data-theme` on `<html>`
set before paint by `public/theme-init.js`. Signer pages follow the system preference; marketing
pages are light-only.

---

## 4. Components (UI kit, `apps/web/src/ui`)

API is unchanged (decision `frontend:ui-kit-api`). This section is the **visual** spec each kit
component must match. All values via tokens.

### 4.1 Actions

- **Button** `.qs-btn`: height 32/36/44 (sm/md/lg), padding x 12/14/18, radius md (6), `ui` 14px
  **500** (lg: 15px), icon 16px, gap 8 (sm 6). Transition background, border-color, box-shadow
  120ms.
  - `primary`: bg `--qs-accent`, text `--qs-text-on-accent`, border 1px same as bg, inner highlight
    `inset 0 1px 0 rgb(255 255 255 / 12%)` + `--qs-shadow-xs`. Hover `--qs-accent-hover`, active
    `--qs-accent-active`.
  - `secondary`: bg `--qs-surface`, 1px `--qs-border-strong`, text `--qs-text`, `--qs-shadow-xs`.
    Hover bg `--qs-surface-hover`, border `--qs-border-input-hover`.
  - `subtle`: transparent, text `--qs-text-muted`; hover bg `--qs-surface-hover`, text `--qs-text`.
  - `danger`: bg `--qs-danger`, white text; hover `--qs-danger-hover`. Confirmations only.
  - `danger-subtle`: transparent, text `--qs-danger`; hover bg `--qs-danger-soft`.
  - `link`: no box, `--qs-text-link`, 500, underline on hover only (offset 3px, thickness 1px).
  - Disabled: 50% opacity, no shadow, `cursor: not-allowed`. Loading: spinner replaces the
    leading icon, label stays, width fixed, `aria-busy`. Press: translateY(0.5px) 50ms.
  - One primary per view region.
- **IconButton** `.qs-icon-btn`: 32×32 (lg 44×44), radius sm 6, icon 16 (lg 20), muted → text on
  hover with `--qs-surface-hover` fill. Requires `label` (aria-label + tooltip).
- **Menu** `.qs-menu`: `--qs-surface-raised`, 1px `--qs-border`, radius lg 8, `--qs-shadow-md`,
  padding 4, min-width 200. Items 32px, radius sm 6, padding 0 8, `ui` 14/400, icon 16 muted;
  hover/active `--qs-surface-hover`; separator 1px `--qs-divider` with 4px margin; destructive
  items last, `--qs-danger` text + icon. Enter animation 180ms: opacity + translateY(−2px).
- **Tooltip** `.qs-tooltip`: `--qs-tooltip-bg` / `--qs-tooltip-text`, `caption` 12/500, padding
  4×8, radius sm 6, no arrow, 400ms delay, 120ms fade.

### 4.2 Inputs

- **TextField / Textarea / Select / SearchField** (`.qs-input`, `.qs-textarea`, `.qs-select`,
  `.qs-search`): height 36 (lg 44), padding x 12, radius md 6, bg `--qs-surface-raised`, 1px
  `--qs-border-input`, `--qs-shadow-inset` + `--qs-shadow-xs`; `ui` 14px (16px on mobile signer to
  avoid iOS zoom); placeholder `--qs-text-subtle`. Hover border `--qs-border-input-hover`. Focus
  border `--qs-accent` + `--qs-focus-ring`. Error border `--qs-danger`. Disabled bg `--qs-bg`,
  text `--qs-text-subtle`. Leading icon 16 muted at 12px inset (padding-left 36). Select uses a
  16px `chevrons-up-down` at right 10. SearchField shows a Kbd hint "/" at right.
- **FormField / labels**: label above, `ui` 14/500 `--qs-text`, gap 6. Hint below `small`
  muted. Error below `small` `--qs-danger` with 14px `circle-alert` icon, `aria-describedby`.
  Required marker: none by default (mark *optional* fields with "(optional)" in muted).
- **Checkbox / Radio** `.qs-check`: 16px box, radius 4 (radio round), 1px `--qs-border-control`,
  bg raised; checked = `--qs-accent` fill, white 12px check (stroke 2.5); label `ui`, description
  `small` muted under it; row min-height 20 (`--touch` 44).
- **Switch** `.qs-switch`: track 32×18 pill, off `--qs-border-control` 1px outline on
  `--qs-bg-sunken`, on `--qs-accent`; thumb 14px white with `--qs-shadow-sm`; 120ms.
- **SegmentedControl** `.qs-segmented`: track `--qs-bg-sunken`, 1px `--qs-border`, radius md 6,
  padding 2; items height 28 (sm 24), radius 4, `ui` 13/500 muted; selected item `--qs-surface`,
  `--qs-text`, `--qs-shadow-sm`. Used: Draw/Type/Upload, Light/Dark/System, Monthly/Annual.
- **Dropzone** `.qs-dropzone`: 1.5px dashed `--qs-border-strong`, radius xl 10, bg `--qs-surface`;
  centred 40px icon well (radius 8, `--qs-accent-softer` bg, `--qs-accent` 20px `file-up` icon),
  title `heading-m`, hint `small` muted, plus a secondary "Choose file" button. Hover/drag-over:
  border `--qs-accent` (solid), bg `--qs-accent-softer`. No scale. Variants `hero` (min-height
  240), `panel`, `compact` (single row, 56px).
- **ColorSwatch**: 24px circles with 1px inner ring; selected = 2px accent ring offset 2px.

### 4.3 Data display

- **Table** `.qs-table-wrap` / `.qs-table`: container `--qs-surface`, 1px `--qs-border`, radius
  lg 8, `--qs-shadow-xs`, overflow hidden. Header row height 40, bg `--qs-surface-subtle`, bottom
  1px border, labels `overline` 11/600 muted. Body rows `--qs-row-height` 52 (single-line 44),
  1px `--qs-divider` between rows, cell padding x 16; primary cell `ui` 14/500 `--qs-text` +
  secondary line `small` muted; numeric/date columns right-aligned, tabular. Row hover
  `--qs-surface-hover`; clickable rows `cursor: pointer` and a real `<a>` on the title. Sticky
  header. Below md → cards (title, badge, meta line) with 1px border, radius lg.
- **StatusBadge / RecipientStatusChip**: §3.2.
- **RecipientAvatar** `.qs-avatar`: circle 24/32, `-fg` bg, white initials 10/11px 600, 2px
  `--qs-surface` ring when stacked (AvatarGroup overlap −6px, "+N" in gray).
- **ProgressMeter** `.qs-meter`: "2 of 3 signed" `small` muted tabular + segmented bar 4px high,
  2px gaps, radius pill, done `--qs-success`, todo `--qs-border`.
- **ProgressBar**: 4px track `--qs-bg-sunken`, fill `--qs-accent`, radius pill.
- **Timeline** `.qs-timeline`: left rail 1px `--qs-border`; event marker = 24px circle
  `--qs-surface` with 1px border and 12px icon in tone colour; title `ui` 14/500, meta `small`
  muted, time right-aligned `caption` tabular (UTC in tooltip); expandable details in a
  `--qs-bg` box with KeyValueList and HashText.
- **HashText** `.qs-hash`: mono 12px, `--qs-text`, middle truncation, 24px copy IconButton; full
  value in `title`.
- **KeyValueList** `.qs-kv`: two columns (label 160px `small` muted, value `ui`), rows separated
  by 1px `--qs-divider`, 10px vertical padding. Stacks below sm.
- **Card** `.qs-card`: `--qs-surface`, 1px `--qs-border`, radius lg 8, `--qs-shadow-xs`; padding
  md 20 / lg 24; optional header (title `heading-m`, description `small` muted, actions right)
  separated by 1px divider when the body is a list/table; optional footer `--qs-surface-subtle`.
  Interactive cards: hover border `--qs-border-strong` + `--qs-shadow-sm`.
- **PlanBadge** `.qs-plan-badge`: 20px, radius sm 6, `--qs-accent-softer` bg, 1px
  `--qs-accent-border`, `--qs-accent-strong` text `caption` 12/500, 12px `sparkles` (or `lock`
  when locked) icon.
- **Kbd** `.qs-kbd`: mono 11px, height 20, padding 0 5, radius xs 4, 1px `--qs-border`, bottom
  border 2px, bg `--qs-surface-subtle`, muted.
- **Skeleton** `.qs-skeleton`: `--qs-skeleton-base` with a `--qs-skeleton-highlight` shimmer,
  radius sm.

### 4.4 Feedback

- **Notice** `.qs-notice`: radius md 6, 1px `--qs-{tone}-border`, bg `--qs-{tone}-soft`, padding
  12×14, 16px tone icon, title `ui` 14/600 `--qs-{tone}-strong`, body `small` `--qs-text`; action
  as `link` button; dismiss IconButton sm. Tones info (blue), success, warning, error.
- **Toast** `.qs-toast`: `--qs-surface-raised`, 1px `--qs-border`, radius lg 8, `--qs-shadow-md`,
  min-width 320, max 420, padding 12×14; 16px tone icon (success green, error red, info blue),
  message `ui` 14/500, optional action `link` button, close IconButton. Bottom-right 24px inset on
  desktop, bottom-centre on mobile; stack max 3 with 8px gap; enter 180ms (translateY 8px + fade);
  5s auto-dismiss (errors persist).
- **BusyOverlay** `.qs-busy`: `--qs-busy-overlay` + `backdrop-filter: blur(2px)`, centred card
  (surface, border, `--qs-shadow-md`, radius lg) with Spinner + sentence `ui` 14/500.
- **Spinner**: 16px ring, 2px stroke, `--qs-accent` on `--qs-border` track, 700ms linear.
- **EmptyState** `.qs-empty`: centred, max-width 400; 48px icon well (radius lg 8,
  `--qs-bg-sunken`, 1px `--qs-border`, 24px muted icon); title `heading-m`; description `small`
  muted (one sentence); primary action + optional secondary link. Padding 48 top/bottom. Copy is
  specific per context (§5).

### 4.5 Overlays

- **Modal** `.qs-modal` (native dialog): widths 480 / 640 / 800, radius 2xl 12, `--qs-surface`,
  1px `--qs-border`, `--qs-shadow-lg`; backdrop `--qs-overlay`. **Header**: padding 20 24 0,
  title `heading-l` 18/600, description `small` muted below (gap 4), close IconButton sm top-right.
  **Body** padding 16 24 24. **Footer**: `--qs-surface-subtle`, top 1px border, padding 16 24,
  actions right-aligned, gap 8, secondary left of primary. Enter 180ms (opacity + translateY 4px),
  exit 120ms. Below md: full-height sheet, radius 12 on top corners only, slides up 240ms.
- **ConfirmDialog**: title states the action ("Void this envelope?"), body one sentence of
  consequence, destructive button repeats the verb ("Void envelope"). Danger tone: no red header,
  just the danger button. Required reason fields live inside.
- **Sheet / Drawer**: mobile bottom sheet (grabber 36×4 pill `--qs-border-strong`), desktop right
  drawer 480 with left border + `--qs-shadow-lg`.
- **Popover**: as Menu container, padding 12–16.

### 4.6 Navigation

- **Topbar** `.qs-topbar`: 56px, `--qs-topbar-bg` + `backdrop-filter: saturate(1.4) blur(12px)`,
  bottom 1px `--qs-border`. Left: Logo. Middle: contextual. Right: actions + account menu
  (32px avatar button). Sticky.
- **AppNav** `.qs-appnav`: rail 240, `--qs-surface`, right 1px `--qs-border`, padding 12.
  "New envelope" primary button (block, md) at top. Nav items 36px, radius md 6, gap 10, 18px
  icon muted, label `ui` 14/500 `--qs-text-muted`; hover `--qs-surface-hover` + text; **active**
  `--qs-surface-selected` bg, `--qs-accent-strong` text and icon (no left bar). Counts as a
  right-aligned 20px tabular pill (`--qs-bg-sunken`, muted; Action-required count uses
  `--qs-accent` bg + white). Section labels `overline`. Usage card at the bottom (Card sm, ProgressBar).
  md–lg: collapses to 64px icon rail with tooltips. Below md: menu sheet from the topbar;
  "New envelope" moves to the topbar. No bottom tab bar, no FAB.
- **Tabs** `.qs-tabs`: `underline` = 40px items, `ui` 14/500 muted, active `--qs-text` with 2px
  `--qs-accent` bottom bar, container bottom 1px border; `pills` = segmented-like row, active
  `--qs-surface` + `--qs-shadow-sm` + border. Counts as small gray pills.
- **Stepper** `.qs-stepper`: horizontal, 4 steps **Documents → Recipients → Fields → Review**;
  24px circles (`caption` 12/600): upcoming = 1px `--qs-border-strong` outline + muted number;
  current = `--qs-accent` fill + white number, label `--qs-text` 500; complete = `--qs-accent-soft`
  fill + `--qs-accent` check (clickable); error = `--qs-danger` dot. Connectors 1px
  `--qs-border` (complete: `--qs-accent-border`). Below md: "Step 2 of 4 · Recipients" + 4px bar.
- **Breadcrumb**: `small` muted, `chevron-right` 14px separators, current item `--qs-text` 500.
- **Pagination**: "1–25 of 140" `small` muted tabular + secondary sm Previous/Next.

### 4.7 Document components

- **DocumentViewer**: well `--qs-bg-sunken`, pages centred with 16px gap, `--qs-shadow-page`,
  radius 2 on pages; page label `caption` muted tabular below each page. Zoom control: a
  segmented-style group (−, %, +, Fit width) in a floating pill toolbar (`--qs-surface`, border,
  `--qs-shadow-md`, radius lg) bottom-centre of the well.
- **FieldBox** modes `quick` (MVP behaviour, blue selection outline 1.5px, handles 8px white with
  1px accent border + `--qs-shadow-handle`), `builder` (§3.3 visuals; selection = 1.5px accent
  outline offset 1px + handles; required marker red 6px dot top-right), `signer` (own fields
  tinted, **current** field 2px accent outline + label tag outside the box: `--qs-accent` bg,
  white `caption` 12/600, radius 4, arrow-less, 240ms single soft pulse on arrival; completed =
  value + 14px green check badge; others' fields 40% opacity, not focusable).
- **FieldPalette** (tool tiles): 2-column grid of 64px tiles, `--qs-surface`, 1px border, radius
  lg 8, 20px icon tinted with the active recipient's `-fg`, label `small` 500. Hover border
  strong + `--qs-shadow-xs`; active tool = `--qs-surface-selected` + 1px `--qs-accent`.
- **AdoptSignatureDialog / SignaturePad**: Modal md; SegmentedControl Draw/Type/Upload; pad =
  radius xl 10, 1px `--qs-border`, white, baseline 1px dashed `--qs-border-strong` with a muted
  "Sign above" caption; ink swatches; adoption statement `small` `--qs-text`.
- **SignerNavBar**: §5.8.3.

---

## 5. Screens

Conventions: wireframes are schematic. "Primary" = the one primary button. Copy is the intended
v1 copy unless marked *(example data)*. Routes follow the router (`apps/web/src/app/routes.ts`).
Each screen notes its **v2 visual treatment**.

### 5.1 Landing page (`/`) — Quick Sign is the hero

Purpose: sign a PDF in under 60 seconds; understand that Quillsign also sends documents for
signature, is open source, and is honest about data.

```
┌ Topbar (white/blur): [mark] Quillsign   Product  Pricing  Self-host  GitHub    [Sign in] [Send for signature] ┐
│                                                                                                               │
│                  [● Free · No account · Nothing uploaded]   (eyebrow chip)                                    │
│                       Sign any PDF in your browser.            (display-xl, 600, centred)                     │
│        No printing, no scanning. Drop in a document, add your signature, download it signed. (body-l muted)  │
│                  ┌──────────────── Dropzone (hero, white card, shadow-sm) ───────────────┐                   │
│                  │   [file-up well]  Drop a PDF here   or [Choose file]                   │                   │
│                  └────────────────────────────────────────────────────────────────────────┘                  │
│          [lock] Your document never leaves this device.   ·   ① Open  ② Sign  ③ Download                     │
├──────── Product shot: framed app screenshot (radius 12, border, shadow-xl) of the signer flow ───────────────┤
│ Section "Need someone else to sign?" — 3 feature cards (icon well + heading-l + small)                         │
│ Section "Evidence you can check" — certificate preview + 4 facts as a 2×2 key/value grid                      │
│ Band (inverse navy): "Open source. Yours to run." AGPL, terminal block, [View on GitHub] [Self-hosting guide]  │
│ Section Pricing teaser — 4 plan names + "Quick Sign is free forever" → [See pricing]                          │
│ Section Legal note (small, muted)                                                                              │
│ Footer: 4 columns, small links, hairline top border, © line                                                    │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Hero h1 copy is plain, no `<em>` accent word. Optional faint background: a 1px grid pattern
  (`--qs-border` at 40% opacity, 32px cells) masked with a radial fade behind the hero only. No
  gradients, no blobs.
- Dropping a PDF anywhere opens the Quick Sign workspace in place (no navigation, no network).
- Topbar on landing: transparent at top, white/blur with bottom border after 8px scroll.
  Signed-in visitors see "Go to dashboard".
- Sections: max 1200, 96–128px vertical rhythm; section title `display-l` 600 + `body-l` muted
  lede, left-aligned on desktop. Feature cards = Card with 40px icon well
  (`--qs-accent-softer` bg, `--qs-accent` icon).
- Open-source band: `--qs-inverse-bg`, text `--qs-inverse-text`, terminal block
  `--qs-inverse-surface` + 1px `--qs-inverse-border`, mono 13px.
- Mobile: h1 clamps to 40px; dropzone becomes a "Choose a PDF" button-styled dropzone; steps stack.

### 5.2 Pricing page (`/pricing`)

```
          Simple pricing. Signing is never the paywall.        (display-l, centred)
     Quick Sign is free forever, for everyone, with no account.   (body-l, muted)
                       [ Monthly | Annual  −17% ]       (segmented)
┌──── Free ─────┐┌──── Pro  [Most popular] ┐┌──── Team ─────┐┌── Enterprise ──┐
│ $0            ││ $12 /month              ││ $25 /user/mo  ││ Custom         │
│ For occasional││ For freelancers         ││ For teams     ││ Regulated orgs │
│ [Start free]  ││ [Start Pro] (primary)   ││ [Start Team]  ││ [Talk to us]   │
│ ── divider ── ││ Everything in Free, plus││ ...           ││ ...            │
│ ✓ 10 envelopes││ ✓ ...                   ││               ││                │
└───────────────┘└─────────────────────────┘└───────────────┘└────────────────┘
  Self-hosting band · Comparison table (grouped) · FAQ (accordion)
```

- Plan cards: Card lg; Pro card has a **1px `--qs-accent` border + `0 0 0 3px` accent-softer
  ring** and a "Most popular" badge (`--qs-accent-soft`, `--qs-accent-strong`). Only the Pro
  button is primary.
- Price: `display-m` 600 tabular, "/month" `small` muted. Feature list: 16px `check` icons in
  `--qs-success`, `ui` 14 text, 10px gaps.
- Comparison table: Table component; ✓ = `check` green, — = muted dash; sticky plan header;
  "Open source" tag (draft-style badge) on community rows. Mobile: per-plan accordion.
- Numbers come from the plan catalog (`packages/core` / `pricing/catalog.ts`), never duplicated.

### 5.3 Sign in / Sign up / Reset / Verify email (`/login`, `/signup`, `/reset`, `/verify-email`)

- Background `--qs-bg`. Centred column (max 400): Logo (28px mark + wordmark) above; card
  (`--qs-surface`, 1px border, radius lg 8, `--qs-shadow-sm`, padding 32); title `display-s`
  ("Welcome back" / "Create your account" / "Reset your password"), subtitle `small` muted.
- Inputs lg (44px) on auth for comfort; primary button block lg.
- Sign up: Name, Email, Password (show/hide, hint "At least 10 characters"), terms checkbox
  sentence. Primary "Create account". Below card: "Already have an account? Sign in".
  SSO buttons area above the form (secondary block buttons with provider-neutral icon; only when
  configured), separated by an "or" divider (hairline + `caption` muted).
- Sign in: Email, Password with "Forgot password?" link right-aligned on the label row.
- Errors: one error Notice at the top of the card; field errors inline. Reset never reveals
  whether an email exists.
- Under the card: "Just need to sign something? Use Quick Sign, no account needed." (`small`).

### 5.4 App shell (signed in)

Topbar (56) + AppNav rail (240, white, right hairline) + content area on `--qs-bg` (max 1200,
padding 32/24 desktop, 16 mobile). Page header pattern: Breadcrumb (optional) → title
`display-m` + optional `small` muted description on the left, actions right, 24px below it.
The shell never appears on signer pages or Quick Sign.

### 5.5 Dashboard — Envelopes (`/dashboard`)

```
Envelopes (display-m)                                                  [New envelope] (primary)
Send PDFs for signature and track every step.  (small muted)
[ Action required 2 | Waiting for others 5 | Completed | Drafts 1 | Declined · voided · expired | All ]   (Tabs underline)
[search: Search by title or recipient   / ]                             [Sent date ▾]  [Sender ▾]
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLE                          STATUS                   RECIPIENTS        UPDATED         ⋯ │ (header, overline)
│ Lease renewal 2027 *(example)* [✎ Needs your signature] (DO)(MK) 0/2 ▯▯   2h ago  [Sign now]⋯│
│   to Dana Okafor, Mo Kim                                                                    │
│ NDA - Halcyon Labs *(example)* [◷ Waiting for others]   (JR) 1/2 ▮▯       Yesterday       ⋯ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
                                                              1–25 of 140   [Previous] [Next]
```

- Filters (PRODUCT §7.1.8) as underline Tabs with counts (counts for Action required and Waiting
  only). State in the URL (`?status=action`). Default: Action required if non-empty, else All.
- Columns: Title (+ "to *names*" `small` muted), StatusBadge, Recipients (AvatarGroup +
  ProgressMeter), Updated (relative; absolute in tooltip; tabular, right), row Menu.
- Row menu by status: draft → Edit, Delete; sent → View, Remind…, Correct recipient…, Void…,
  Download original; completed → View, Download completed PDF, Download certificate;
  declined/voided/expired → View, Download original.
- "Needs your signature" rows get an inline secondary sm "Sign now".
- **Empty states** (EmptyState): All first run: icon `files`, "No envelopes yet", "Send a PDF to
  one or more people and track it here.", [New envelope] + link "Or sign something yourself with
  Quick Sign". Action required: "Nothing needs your signature." Waiting: "Nobody is holding
  anything up." Completed: "Completed envelopes will appear here." Search: "No envelopes match
  “*query*”." + [Clear search].
- Over quota (Free): warning Notice above the table. Loading: 6 skeleton rows. Mobile: card list,
  tabs scroll horizontally.

### 5.6 Envelope composer (`/envelopes/new`, `/envelopes/:id/edit`)

Full-screen workspace (AppNav hidden), own 56px topbar on white:
`[← Envelopes] | Envelope title (inline editable, heading-m)  · Saved ✓ (small muted) ··· [Stepper] ··· [Save & close] [Next →]`.
Auto-save (debounced) with "Saving…" / "Saved" / "Couldn't save, retrying" text; never a modal.

**Step 1 — Documents.** Panel dropzone (max 640, centred) + FileChips (Card-like rows 56px: 32px
file icon well, name `ui` 500 middle-truncated, "4 pages · 1.2 MB" `small` muted, drag handle,
remove IconButton). Per-file ProgressBar while uploading. Errors inline per chip.

**Step 2 — Recipients.** Content column max 760 on `--qs-bg`; recipients in one Card, each row:
order number (if signing order), colour dot + RecipientAvatar, Name and Email TextFields, Role
Select (Signer / Gets a copy), ⋯ Menu (Require access code…, Remove). Switch "Set signing order"
in the card header. Message (Subject TextField, Message Textarea) and Expires Select in a second
Card. CC rows show no colour. Validation inline.

**Step 3 — Fields.** Three panes: left 272 (`--qs-surface`, right border): "Placing fields for"
recipient Select, FieldPalette (overline "Fields"), recipient checklist with field counts and a
warning icon if no signature field; centre DocumentViewer; right Inspector 300 (`--qs-surface`,
left border): selected field properties (Type, Recipient, Required Switch, font size, Delete
field danger-subtle) or the per-recipient checklist when nothing is selected. Interaction reuses
Quick Sign placement exactly; number keys 1–8 switch recipient; ⌘C/⌘V, Alt-drag duplicate, arrow
nudge (Shift = 10pt). Below md: Notice "Placing fields works best on a larger screen", panels
become sheets.

**Step 4 — Review & send.** Two columns: left summary Cards (Documents; Recipients in routing
order with role, colour, field counts, access-code lock; Message preview; Expires); right
document thumbnail strip with field overlays. Blocking problems as an error Notice with "Fix"
links (stepper error dot); warnings need a Checkbox acknowledgement. Primary **"Send envelope"**
(lg) → loading → envelope detail + toast "Sent to 2 people". Over quota: primary becomes "Save as
draft" with a warning Notice.

### 5.7 Quick Sign (`/` after a PDF is dropped)

The MVP workspace, restyled by tokens: topbar 56 white; left sidebar 272 white with right border;
tool tiles per §4.7 FieldPalette; viewer per §4.7. Changes are additive:
- Field types: Signature, Initials, Text, Date, Checkmark.
- Keyboard: tiles reachable by Tab; placed fields focusable; arrow nudge.
- After download: success Notice "Signed PDF downloaded." + quiet link button "Need someone else
  to sign too? Send it for signature" (never a modal, never before download).
- Signed-in users: account menu in topbar; "Use my saved signature".
- Privacy line pinned at the bottom of the sidebar: 14px `lock` + `small` muted "Your document
  never leaves this browser. Nothing is uploaded."
- Mobile: sidebar → bottom panel (max 40vh); tiles → horizontal scroller of 44px chips.

### 5.8 Signer experience (`/sign/:token`)

No AppNav, no account UI. Background `--qs-bg`. Topbar 56 white: sender brand logo if entitled
(§6) else Quillsign logo; document title `heading-s` truncated. Footer line `caption` muted:
"Secured by Quillsign · Disclosure · Help". Copy says "document", never "envelope".

**5.8.1 Landing + access code.** Centred Card (max 520, padding 32): sender RecipientAvatar 32 +
"*Alex Rivera* sent you a document to sign" (`ui` muted with name 500 `--qs-text`), title
`display-s`, sender message as a quote block (`--qs-bg` bg, 2px left `--qs-border-strong`, `body`,
max 6 lines + "Show more"). Access code: TextField lg + hint; primary block lg "Continue". Wrong
code: inline error with attempts left after 3; locked at 5: "This link is locked after too many
attempts. Ask *Alex* to resend it."

**5.8.2 Consent** (first visit). Same card: disclosure in a bordered scroll box (radius md,
`--qs-surface-subtle`, max 240 desktop), "Read the full disclosure" link, required Checkbox,
primary block lg **"Continue"** (disabled until checked), subtle text actions "Decline to sign"
and "Request a paper copy". Document preview blurred behind the card on desktop.

**5.8.3 Document + guided navigation — desktop**
```
┌ Topbar: [logo]  Lease renewal 2027 *(example)*                  [Other actions ▾]  [Finish] ┐
├─────────────────────────────────────────────────────────────────────────────────────────────┤
│                        (gray-100 well, pages fit-width ≤ 900px, page shadow)                │
│        ┌────────────────────────────── page ──────────────────────────────┐                 │
│        │                  [Sign here]┌─────────────────┐                  │                 │
│        │                             │ (current field) │ ← 2px blue outline│                │
│        │                             └─────────────────┘                  │                 │
│        └──────────────────────────────────────────────────────────────────┘                 │
├──────────── SignerNavBar (sticky bottom, white, top hairline, shadow-md upward) ────────────┤
│ [‹ Previous]   Field 2 of 5 required · Signature   ▮▮▯▯▯ (4px bar)   [Next field ›] (primary)│
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```
- "Start" primary scrolls to the first required field (240ms, centred), focuses it; label tag:
  "Sign here" / "Initial here" / "Fill in" / "Check".
- **Next field** → next incomplete required field in reading order (page, y, x); then optional
  fields once; when all required are done, the primary morphs into **"Finish signing"** (same
  place, still blue; green is reserved for Done).
- Progress counts required fields only; optional fields tagged "Optional".
- Auto-filled fields dimmed with "Auto-filled" tooltip, not steps. Others' fields 40%, not
  focusable. "Other actions" Menu: Download original, Decline to sign…, View disclosure, Help.
- Keyboard: Tab/Shift-Tab through own fields in Next order; Enter activates.

**5.8.3m Mobile (< 760px).** Topbar 48: logo, truncated title, ⋯ menu. Pages fit-width
(pinch-zoom). SignerNavBar = bottom action bar (safe-area aware, white, top hairline): left
"2 of 5" `small` tabular, right one primary 44px filling the remaining width: "Start" → "Next:
Signature" → "Finish signing". Text fields open a bottom sheet with a 16px input and Done / Next.
Checkboxes toggle in place (44px invisible hit area).

**5.8.4 Adopt signature.** Modal md titled "Adopt your signature" (`heading-l`). Type tab default
when the name is known; Draw one tap away. Adoption statement above the footer (`small`,
`--qs-text`): "This is the signature I will use on this document. By adopting it I agree it is
my legally binding electronic signature, the same as signing by hand." Primary **"Adopt and
sign"**; later signature fields fill with one tap ("Tap to sign" tag). "Remember on this device"
hidden for signers. Mobile: full-height sheet; landscape hint once.

**5.8.5 Finish.** ConfirmDialog "Finish signing?" / "You are about to sign *Lease renewal 2027*.
This can't be undone." / primary "Sign document" / secondary "Go back". BusyOverlay "Signing…" →
Done.

**5.8.6 Decline.** ConfirmDialog "Decline to sign?", body "*Alex Rivera* will be told you
declined. The document will be cancelled for everyone.", required Textarea "Reason (shared with
Alex)", danger "Decline", secondary "Keep reviewing". After: calm message screen (muted `circle-x`
in a gray well), "You declined this document", "We've let *Alex* know."

**5.8.7 Done.** Centred on `--qs-bg`: 56px circle `--qs-success-soft` with 28px `--qs-success`
check; `display-l` "You're all set"; `body` muted: "You signed *Lease renewal 2027*. When everyone
has signed, we'll email the completed document to *you@example.com*." (last signer variant
unchanged). Secondary "Download a copy". Quiet Quick Sign mention (`small`) unless white-label.

**5.8.8 Edge states** (one StateMessage layout: 48px icon well, `display-s` title, one `body`
muted sentence, optional action). Copy unchanged: not your turn, already signed, voided, expired,
declined by someone else, invalid link (never reveals whether the envelope exists).

### 5.9 Settings (`/settings/*`)

Two columns: left sub-nav 220 (nav items as AppNav items, PlanBadge on commercial sections) and
content (max 720). Each section: header (title `display-m` on the section page, description
`small` muted), then **setting groups as Cards** — card header `heading-m` + description, body =
form rows (label column 240 + control column on ≥ lg; stacked below), card footer
(`--qs-surface-subtle`) holding that group's "Save changes" primary sm (enabled only when dirty).
Locked commercial sections: real UI disabled (`inert`) under an info Notice ("Branding is part of
Pro. See plans" / self-host: "Requires an Enterprise license").

| Section | Edition | Contents |
|---|---|---|
| Profile | Community | Name, email (change with verification), theme (SegmentedControl Light/Dark/System), time zone, sign out everywhere |
| Signature | Community | Saved signature and initials (preview cards on white, "Change" opens the adopt dialog), default ink |
| Team | **Commercial (Team)** | Members Table (name, email, role, status), Invite by email, role Select, remove; pending invites |
| Branding | **Commercial (Pro)** | Logo upload (preview on white), accent colour with live contrast check (default `#2456e6`), live preview of signer landing + email; white-label toggle (Enterprise) |
| API keys | Community | Table: name, prefix (`qs_live_ab12…` mono), created, last used, Revoke. Create → dialog → key shown **once** in a mono read-only field with Copy + warning Notice |
| Webhooks | Community code; cloud Pro | Endpoint list, events, signing secret (reveal once), recent deliveries |
| Billing & plan | Cloud only | Current plan card, usage meters, change plan; self-host shows license status |
| Security | Community; SSO Enterprise | Password change, sessions Table; SSO/SCIM locked with PlanBadge |

### 5.10 Envelope detail — in progress (`/envelopes/:id`)

```
Envelopes › Lease renewal 2027                                    [Remind…] [More ▾]
Lease renewal 2027 (display-m)  [◷ Waiting for others]
Sent 2 Jan · Expires 1 Feb  (small muted, tabular)
┌ Recipients (Card) ─────────────────────────────────────┐ ┌ Document (Card) ────────────┐
│ 1 (DO) Dana Okafor  dana@…  Signer   [✓ Signed] 3 Jan  │ │ thumbnails with field        │
│ 2 (MK) Mo Kim       mo@…    Signer   [◉ Viewed]  [Remind]│ │ overlays in recipient colours│
│ – (JR) J. Ruiz      j@…     Gets a copy                 │ │ [Open full view]             │
└─────────────────────────────────────────────────────────┘ └──────────────────────────────┘
Activity (Card: Timeline, newest first, last 5)                       [View full audit trail]
```
- Layout: 2 columns (8/4 of 12) on ≥ lg, stacked below. Recipients card rows 56px with dividers.
- Remind dialog (optional note), Correct dialog (warning "Their current link will stop
  working."), Void ConfirmDialog with required reason → neutral Notice "Voided on *date* by
  *you*: *reason*".

### 5.11 Envelope detail — completed, with audit trail

Same layout; Completed badge; primary **"Download completed PDF"**, secondary "Download
certificate only".
- **Evidence card** (Card + KeyValueList, mono values with HashText): Envelope ID, Original
  document SHA-256, Completed document SHA-256, Audit chain head hash, Completed at (local + UTC).
  Footer link "Verify a copy".
- **Audit trail** (Card, full Timeline, oldest first, grouped by day with `overline` day labels):
  one plain sentence per event (`envelope.created` → "*Alex Rivera* created the envelope", …,
  `envelope.completed` → "Everyone signed. Completed document generated."). Each row expands to
  timestamp UTC ISO 8601, IP, user agent, event hash and previous hash (HashText). "Export audit
  trail (JSON)" link.

### 5.12 Public verify page (`/verify`)

Centred column (max 640): title `display-m` "Verify a document" (no `<em>`), lede `body-l` muted
"Drop a completed PDF to check it against our records. It's hashed in your browser; the file
isn't uploaded." Dropzone panel. Result: success Notice "This document matches envelope *ID*,
completed *date*" with KeyValueList (envelope ID mono, completed at, signers count), or warning
Notice "We have no record of this exact file. It may have been changed after signing, or it
wasn't completed with this Quillsign instance." Computed hash shown as HashText.

### 5.13 Certificate of completion (PDF, `packages/core/src/certificate`)

Must print well in black and white: no tinted backgrounds carry meaning, no colour-only cues.

- **Page**: first-page size when A4 or Letter, else Letter; 48pt margins; one column; continued
  pages repeat a slim header ("Certificate of completion · Envelope *ID* · Page n of N").
- **Fonts** (embed, subset; files from `docs/fonts-v2/ttf` → `packages/core/assets/fonts`):
  **InterDisplay-SemiBold** for the title (22pt, tracking −0.02em ≈ −0.44pt via character
  spacing if supported, else none); **Inter-Regular** 9.5/13pt body; **Inter-SemiBold** for
  labels and recipient names (`uiMedium` role → Inter-SemiBold, or Inter-Medium if 600 reads too
  heavy at 9.5pt); Geist Mono 8pt for IDs and hashes (wrap at 32 hex chars). Fallbacks unchanged
  (Helvetica / Helvetica-Bold / Courier; display fallback becomes **Helvetica-Bold**, not
  Times-Roman).
- **Colour**: text `#0d1526`, labels `#4f5a6d`, rules 0.5pt `#dfe3e9`, header band rule 1pt
  `#c6ccd6`; a single **2pt `#2456e6` accent rule** under the title (only accent use). Section
  labels = overline style (Inter SemiBold 7.5pt, +0.06em, uppercase, `#4f5a6d`).
- Brand logo replaces the Quillsign mark only if `branding` is entitled; "Generated by
  Quillsign" footer stays unless `white_label`.
- Layout and content as v1 (summary key/value grid, documents with full hashes, one block per
  recipient never split across pages, signature image box 160×48pt with 0.5pt border radius 3,
  event log table with 0.5pt rules and event code in mono 7pt beneath, verification block).
  Timestamps UTC ISO 8601 with `Z`.

```
┌────────────────────────────────────────────────────────────────────────┐
│ [mark] Quillsign                                 ENVELOPE ID  9f2c…    │
│ Certificate of completion        (Inter Display SemiBold 22pt)         │
│ ━━━━━━━━ (2pt blue rule, 64pt wide, left-aligned) ━━━━                 │
│ SUMMARY (overline)                                                     │
│ Title     Lease renewal 2027          Status     Completed             │
│ ...                                                                    │
└────────────────────────────────────────────────────────────────────────┘
```
(The accent rule is now a short 64pt bar, not full width — more refined.)

### 5.14 Transactional emails (`apps/server/src/modules/notifications/layout.ts`, `auth/mail.ts`)

Rendered by backend templates (dev adapter writes them to the outbox; they must read well as
plain text too).

- **Layout**: background `#f7f8fa`; centred 560px white card, **radius 8**, 1px `#dfe3e9`
  border; 32px padding (20px under 600px). Logo above the card, left-aligned: 24px mark +
  "Quillsign" `#0d1526` 600 17px (or brand logo max 40px high if `branding`).
- **Type**: one stack for everything: `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI',
  Roboto, Helvetica, Arial, sans-serif` (no web font request). Headline 22px/600/1.3, letter-
  spacing −0.3px, `#0d1526`; body 15/1.6 `#0d1526`; meta 13px `#4f5a6d`.
- **Button**: one per email, bulletproof table button, 44px high, **radius 6**, `#2456e6` (brand
  accent if entitled, contrast-guarded per §6), white 15px/600. Raw link repeated under it in 13px.
- **Sender message**: quote block, 2px `#c6ccd6` left border, `#f7f8fa` background, 12×16
  padding, sender name above it in 13px/600.
- **Divider** before the footer: 1px `#dfe3e9`.
- **Footer** (13px `#4f5a6d`): why you got this email, "Secured by Quillsign" (removed only with
  `white_label`), and for signing links: "Don't forward this email: the link lets anyone sign as
  you." No tracking pixels, no remote images except the logo.
- Subjects, headlines and buttons: unchanged from v1:

| Template | Subject | Headline | Button |
|---|---|---|---|
| Invite | *Alex Rivera* sent you "*Title*" to sign | Please review and sign | Review and sign |
| Reminder | Reminder: "*Title*" is waiting for your signature | Still waiting for your signature | Review and sign |
| Your turn | It's your turn to sign "*Title*" | It's your turn to sign | Review and sign |
| Completed | Completed: "*Title*" | Everyone has signed | Download document |
| Declined | Declined: "*Title*" | *Dana Okafor* declined to sign | View envelope (sender only) |
| Voided | Cancelled: "*Title*" | *Alex Rivera* cancelled this document | none |
| Expired | Expired: "*Title*" | This document expired before everyone signed | View envelope (sender only) |
| Corrected link | Updated signing link for "*Title*" | Your signing link has changed | Review and sign |
| Verify email / reset | Confirm your email / Reset your Quillsign password | as subject | Confirm email / Reset password |

Access codes are never included in any email; invites for code-protected recipients add: "You'll
need an access code from *Alex* to open it."

---

## 6. Custom branding (commercial, Pro+) — unchanged rules, new default

- Brand accent overrides `--qs-accent`, `--qs-accent-hover`, `--qs-accent-soft` (and, new,
  `--qs-accent-softer`, `--qs-accent-border`, `--qs-accent-strong`, `--qs-focus-outline` derived
  from it) **only on signer pages and emails**, never in the sender app or Quick Sign.
- Default accent shown in the Branding UI and examples: **`#2456e6`**.
- Contrast guard: darken in OKLCH lightness until white text ≥ 4.5:1; show the adjusted colour.
- Recipient colours, status colours, consent wording and "Secured by Quillsign" are not brandable
  (the last only removable with Enterprise white-label).
- Logo: max height 32 in topbar, 40 in emails.

---

## 7. Content rules (unchanged)

- Sentence case for all UI text; title case only for proper names.
- Dates: relative in lists ("2h ago", "Yesterday", then "3 Jan"), absolute in details
  ("3 Jan 2027, 14:05"), ISO 8601 UTC in evidence views and certificate.
- Names before emails; show email when names collide.
- Pluralize correctly ("1 field" / "2 fields").
- Never blame the user; say what happened and what to do.
- No lorem ipsum in shipped UI; example data in docs is marked *(example data)*.

---

## 8. Hand-off notes for frontend (v2)

1. Rollout plan and task list: [`REDESIGN_PLAN.md`](./REDESIGN_PLAN.md). Task R1 (tokens + fonts
   + base.css) lands first; everything else depends on it and can run in parallel.
2. **Tokens**: copy `docs/design-tokens-v2.css` over `apps/web/src/styles/tokens.css`.
3. **Fonts**: Inter woff2 subsets + `OFL-Inter.txt` into `apps/web/public/fonts`; `@font-face`
   from `docs/fonts-v2/inter.css`; preload `inter-var-latin.woff2` only; drop Geist and
   Instrument Serif faces, preloads and files once unreferenced. Geist Mono and signature fonts
   stay.
4. **base.css** (new, `apps/web/src/styles/base.css`, imported right after tokens.css): global
   font baseline (§3.4), `::selection`, `:focus-visible` outline, `h1–h4` margins 0 + weight
   `--qs-weight-display` + tracking per size, `:is(h1,h2,h3,h4) em { font-style: normal; color:
   inherit }`, `.qs-tabular { font-variant-numeric: tabular-nums }`.
5. Feature CSS must not hard-code colours, font families or `font-weight: 400` on headings. Use
   `font: var(--qs-weight-display) var(--qs-text-display-m)/var(--qs-leading-display-m)
   var(--qs-font-display); letter-spacing: var(--qs-tracking-display-m);`.
6. Feature folders style only their own layout; never restyle kit components (decision
   `frontend:ui-kit-api`). Visual changes to shared components happen in `apps/web/src/ui` only.
7. Verify every screen in light and dark, at 375px and 1280px; post screenshots to the board.
8. Questions → board `question` message with audience `design`.
