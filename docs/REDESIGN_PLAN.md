# Redesign plan — design v2 rollout

Owner: design (designer-v2). Spec: [`DESIGN.md`](./DESIGN.md) v2. Tokens:
[`design-tokens-v2.css`](./design-tokens-v2.css). Fonts: [`fonts-v2/`](./fonts-v2/README.md).

**Goal:** move every surface from v1 (paper + ink, Instrument Serif, Geist) to v2 (premium,
modern, clean, corporate: Inter, white/gray-50, navy text, one blue accent) without changing
behaviour, copy (except removing italic accent `<em>` words), routes or component APIs.

## How it runs

1. **R1 lands first** (tokens + fonts + base.css + heading sweep). It starts only after the
   current frontend builders finish (board tasks #13, #16, #29, #31 — all done as of 2026-12-24, so #132 can start now). After R1 the whole app is
   already ~70% v2, because every colour, radius, shadow and font goes through tokens.
2. **R2–R17 run in parallel.** Each task owns a disjoint set of files (or clearly delimited
   sections of a shared stylesheet, listed below). Screen tasks style **their own layout only**
   and never restyle kit components (`frontend:ui-kit-api`); R2 owns the kit. A screen may look
   slightly off until R2 lands; that's expected, don't compensate in feature CSS.
3. **R18** removes deprecated tokens and retired font files once R2–R15 are done.
4. **R19** is the design QA pass (screenshots, contrast, light/dark, 375/1280).

## Rules for every task

- No hard-coded colours, font families, or `font-weight: 400` on headings. Tokens only.
  The deprecated v1 names (`--qs-paper-*`, `--qs-stone-*`, `--qs-ink-*`, MVP `--paper`, `--ink`,
  ...) must be replaced with semantic tokens in every file you touch.
- Headings: `font: var(--qs-weight-display) var(--qs-text-display-m)/var(--qs-leading-display-m)
  var(--qs-font-display); letter-spacing: var(--qs-tracking-display-m);` (pick the size per
  DESIGN.md §3.4). Remove `<em>` accent words from headings.
- Keep behaviour, copy, routes, test ids and ARIA unchanged. Typecheck must pass
  (`pnpm --filter @quillsign/web typecheck` or the workspace equivalent; backend/core: their package's
  typecheck + tests).
- Check light **and** dark (where the screen supports dark), at **375px and 1280px**.
- Save before/after screenshots to `.swarm/screenshots/<NN>-v2-<slug>.png` and record them in the
  `screenshots` table with the task id.
- Finish with `status='done'` + an `outcome` listing files changed and anything left over.

---

## Tasks

Board ids are in each heading and in the table at the end. Plan code ↔ board id: R1 = #132 … R19 = #150.

### R1 (#132) — Tokens, fonts, base.css, heading sweep (frontend, P0)

Depends on: current frontend builders #13, #16, #29, #31 being done.

Files:
- `apps/web/src/styles/tokens.css` ← replace with `docs/design-tokens-v2.css` verbatim.
- `apps/web/src/styles/base.css` (new) + import it in `apps/web/src/main.tsx` right after
  `tokens.css`. Contents per DESIGN.md §8.4: `:root` font baseline (`font-family:
  var(--qs-font-sans)`, `font-feature-settings: var(--qs-font-features)`,
  `font-optical-sizing: auto`, antialiasing, `color: var(--qs-text)`, `background:
  var(--qs-bg)`), `::selection`, `:focus-visible` outline, `:is(h1,h2,h3,h4) { margin: 0;
  font-weight: var(--qs-weight-display) }`, `:is(h1,h2,h3,h4) em { font-style: normal; color:
  inherit }`, `.qs-tabular`.
- `apps/web/public/fonts/`: add `inter-var-latin.woff2`, `inter-var-latin-ext.woff2`,
  `inter-var-other.woff2`, `OFL-Inter.txt` from `docs/fonts-v2/`; in `fonts.css` add the three
  `@font-face` rules from `docs/fonts-v2/inter.css` and delete the Geist (sans) and Instrument
  Serif faces; update `public/fonts/README.md`.
- `apps/web/index.html`: preload only `/fonts/inter-var-latin.woff2`; drop the Geist and
  Instrument Serif preloads.
- `apps/web/public/favicon.svg`: fill `#2456e6`, `rx="7"`.
- `apps/web/src/styles/mvp.css`: `:root` `font-family` → `var(--qs-font-sans)`; every
  `'Instrument Serif'` → `var(--qs-font-display)` with weight `var(--qs-weight-display)` and
  tracking `var(--qs-tracking-display)` (lines ~5, 51, 207, 682).
- **Mechanical sweep, all of `apps/web/src/**/*.css`**: wherever `var(--qs-font-display)` is used,
  replace a sibling `font-weight: 400` (or the `400` in a `font:` shorthand) with
  `var(--qs-weight-display)`. No other edits in feature files (they belong to R3–R15).
  Known spots: `ui/ui.css` ~569, `app/dev/gallery.css` 3, `settings/settings.css` 105,
  `signing/signing.css` 32, `verify/verify.css` 12, `auth/auth.css` 25, `composer/composer.css`
  76, 111, `envelope/detail.css` 19, `marketing/marketing.css` 39, `styles/shell.css` 186, 206.

Acceptance:
- `grep -rn "Instrument Serif\|'Geist'\|Geist," apps/web/src apps/web/index.html` returns nothing
  (Geist Mono is allowed).
- `grep -rn "font-weight: 400" apps/web/src` returns no line adjacent to a display-font rule.
- Network panel shows `/fonts/inter-var-latin.woff2` and no Geist/Instrument woff2 requests on `/`.
- Typecheck and `pnpm --filter @quillsign/web build` pass. Landing, dashboard, signer and Quick Sign render with
  no missing-variable fallbacks (DevTools: no invalid `var()` warnings).
- Screenshots: landing, dashboard, signer workspace (before/after).

### R2 (#133) — UI kit restyle (frontend, P0; owner frontend-shell)

Depends on: R1.

Files: `apps/web/src/ui/ui.css`; kit components whose markup needs a small change:
`StatusBadge.tsx` (icons per DESIGN §3.2: `pencil-line`, `pen-line`, `clock`, `circle-check`,
`circle-x`, `hourglass`, `circle-slash`), `RecipientStatusChip.tsx`, `Modal.tsx` (title
`heading-l`, description slot, footer `--qs-surface-subtle`), `EmptyState.tsx` (icon well),
`Dropzone.tsx` (icon well + "Choose file" secondary button), `Stepper.tsx`, `Toast.tsx` (tone
icon), `Notice.tsx`, `PlanBadge.tsx`, `Kbd.tsx`, `SearchField.tsx` (Kbd hint);
`apps/web/src/app/dev/UiGallery.tsx` + `gallery.css` (show every variant in light and dark).
Global Lucide stroke 1.8 → **1.75** (wherever it's applied).

Acceptance: every component matches DESIGN.md §4.1–4.5 and §4.6 Tabs/Stepper/Breadcrumb/Pagination
(heights 32/36/44, radius 6/8/12, 1px borders, shadows per token, focus rings, badge 22px radius 6
with icon, table header 40px overline, row 52px, modal header/footer). No API changes (`ui/index.ts`
exports identical). No hex values in `ui.css` (the dark `.qs-btn--danger` and `.qs-avatar` hex
overrides become tokens). Dev gallery screenshot light + dark.

### R3 (#134) — App shell, topbar, nav rail, logo (frontend, P1; owner frontend-shell)

Depends on: R1.

Files: `apps/web/src/styles/shell.css`, `apps/web/src/app/AppShell.tsx`, `AccountMenu.tsx`,
`Logo.tsx` (radius 7, wordmark Inter 600 17px −0.02em `--qs-text`), `PublicShell.tsx`,
`UsageCard.tsx`, `FeatureGate.tsx` (visual only), `NotFound.tsx`, `RouteError.tsx`,
`InProgress.tsx`, `RootLayout.tsx`.

Acceptance: DESIGN.md §4.6 Topbar/AppNav and §5.4: 56px white blurred topbar with hairline;
240px white rail with hairline, active item `--qs-surface-selected` + `--qs-accent-strong`, 36px
items, overline section labels, usage card at bottom; 64px icon rail between 760–1023px with
tooltips; menu sheet below 760px; content max 1200 with 32/24/16 padding; page header pattern.
Screenshots: dashboard shell at 1280, 900, 375; dark.

### R4 (#135) — Landing page (frontend, P1; owner frontend-site)

Depends on: R1, #56.

Files: `apps/web/src/features/marketing/LandingSections.tsx`, `landing/*`, `SiteFooter.tsx`;
`marketing.css` sections *shared section type*, *fact lists*, *privacy band*, *send section
cards*, *evidence*, *open source*, *pricing teaser*, *legal*, *closing call to action*, *site
footer*, *responsive* (everything except *pricing page*); `features/quick-sign/LandingHero.tsx` and
the *landing hero* section of `quick-sign.css`; the *landing* section of `styles/mvp.css`
(~lines 196–305).

Acceptance: DESIGN.md §5.1: plain hero h1 (no `<em>`), eyebrow chip, white hero dropzone card,
optional masked 1px grid behind the hero only, framed product shot (radius 12, border,
`--qs-shadow-xl`), feature cards with icon wells, inverse navy open-source band with terminal
block, 4-column footer. All 20+ hard-coded hex values in `marketing.css` replaced by tokens
(`--qs-inverse-*` for the dark band). Drop-anywhere and no-network guarantees untouched.
Screenshots 1280 + 375.

### R5 (#136) — Pricing page (frontend, P1; owner frontend-site)

Depends on: R1, #56.

Files: `apps/web/src/features/marketing/PricingPage.tsx`, `pricing/*` (not `catalog.ts` data);
the *pricing page* section of `marketing.css` (~lines 464–879) incl. its own responsive rules.

Acceptance: DESIGN.md §5.2: centred `display-l` header, segmented Monthly/Annual, 4 plan cards
(Pro: accent border + 3px softer ring + "Most popular" badge, the only primary button), tabular
prices, green check lists, comparison Table with sticky header and "Open source" tags, FAQ
accordion, mobile per-plan accordion. Screenshots 1280 + 375.

### R6 (#137) — Quick Sign workspace (frontend, P1)

Depends on: R1.

Files: `apps/web/src/features/quick-sign/QuickSignPage.tsx`, `QuickSignTopbar.tsx`,
`ToolIcon.tsx`, `quick-sign.css` (all sections except *landing hero*); `styles/mvp.css` sections
`:root`/base, *top bar*, *buttons*, *notices*, *workspace* (~lines 1–195, 306–441).

Acceptance: DESIGN.md §5.7 + §4.7 FieldPalette: 56px white topbar, 272px white sidebar with right
hairline, 64px tool tiles (radius 8, active = selected bg + 1px accent), privacy line with lock
icon, success Notice after download. Behaviour identical; still zero network requests with
document bytes (check DevTools). Mobile bottom panel + 44px tool chips. Screenshots: empty
workspace, placed fields, mobile.

### R7 (#138) — Document components: viewer, field boxes, signature modal (frontend, P1)

Depends on: R1.

Files: `apps/web/src/components/pdf/*` (`PageView.tsx`, `PdfPage.tsx`, `FieldBox.tsx`,
`RecipientField.tsx`, `FilledField.tsx`, `FieldKindIcon.tsx`, `SignatureModal.tsx`,
`DocumentPreview.tsx`, `fields.css`); `styles/mvp.css` sections *viewer*, *fields*, *modal*
(~lines 442–end).

Acceptance: DESIGN.md §3.3 + §4.7: gray-100 well, 16px page gap, `--qs-shadow-page`, page labels
caption tabular, floating zoom pill toolbar; fields 1.5px recipient border, radius 3, initials
chip (16px, radius 4, white 10/600), required dot; selection 1.5px accent + 8px white handles;
SignatureModal with SegmentedControl tabs, radius-10 pad with dashed baseline. The hex literals in
`fields.css` (`#fff`, `#0d0d14`) become tokens or stay only where they are pen-ink colours (comment
why). Works for Quick Sign, composer and signer modes. Screenshots of each mode.

### R8 (#139) — Auth pages (frontend, P2)

Depends on: R1.

Files: `apps/web/src/features/auth/*` (`AuthLayout.tsx`, `LoginPage.tsx`, `SignupPage.tsx`,
`ResetPasswordPage.tsx`, `VerifyEmailPage.tsx`, `auth.css`).

Acceptance: DESIGN.md §5.3: `--qs-bg` page, logo above a 400px card (border, `--qs-shadow-sm`,
padding 32, radius 8), `display-s` title + `small` muted subtitle, lg inputs, block lg primary,
"Forgot password?" on the label row, "or" divider for SSO, Quick Sign note under the card. Logo
wordmark no longer serif. Screenshots login/signup at 1280 + 375.

### R9 (#140) — Dashboard (frontend, P1)

Depends on: R1.

Files: `apps/web/src/features/dashboard/*` (`DashboardPage.tsx`, `EmptyEnvelopes.tsx`,
`EnvelopeRowMenu.tsx`, `dashboard.css`).

Acceptance: DESIGN.md §5.5: page header pattern (title + description + primary), underline Tabs
with counts, search + filters row, kit Table (no local table styling), inline "Sign now"
secondary sm, per-filter EmptyStates with the specified copy, over-quota warning Notice, 6
skeleton rows, mobile card list. Screenshots: populated, empty, mobile.

### R10 (#141) — Envelope composer (frontend, P1)

Depends on: R1.

Files: `apps/web/src/features/composer/**` (`Composer.tsx`, `ComposerBar.tsx`,
`ComposerPage.tsx`, `NewEnvelopePage.tsx`, `steps/*`, `fields/*`, `composer.css`).

Acceptance: DESIGN.md §5.6: 56px white composer bar (back, inline title `heading-m`, save state,
Stepper, actions); Documents step FileChips; Recipients in Cards (colour dot + avatar, Switch in
card header); Fields step 272 / viewer / 300 panes with hairlines; Review summary Cards + thumbnail
strip, error Notice with Fix links. `font: 400 …display` rules gone. Screenshots of all four steps.

### R11 (#142) — Envelope detail + audit trail (frontend, P1)

Depends on: R1, #55.

Files: `apps/web/src/features/envelope/**` (`EnvelopeDetailPage.tsx`, `RecipientsCard.tsx`,
`detail.css`, `kit/*`, `audit/*`, `actions/dialogs.tsx`).

Acceptance: DESIGN.md §5.10–5.11: breadcrumb, `display-m` title + StatusBadge, `small` tabular
meta line; 8/4 two-column layout on ≥ 1024; Recipients Card rows 56px; Activity Card; Evidence
Card with KeyValueList + HashText; audit Timeline grouped by day with overline labels, expandable
details. Screenshots: in-progress and completed.

### R12 (#143) — Signer flow: cards, consent, states, dialogs (frontend, P0)

Depends on: R1.

Files: `apps/web/src/features/signing/steps/*`, `screens/*`, `components/*`, `dialogs/*`,
`SignerPage.tsx`; `signing.css` sections *type + text helpers*, *topbar + footer*, *card
screens*, *state messages* (~lines 1–417).

Acceptance: DESIGN.md §5.8.1–5.8.2 and §5.8.5–5.8.8: `--qs-bg` page, 56px white topbar, 520px
card (padding 32), sender line with avatar, `display-s` title, quote block, consent scroll box,
block lg primaries, Done screen with success circle + `display-l`, StateMessage with 48px icon
well. No upsell added. Screenshots: access code, consent, done, declined, expired, mobile.

### R13 (#144) — Signer flow: document workspace, nav bar, branding (frontend, P0)

Depends on: R1.

Files: `apps/web/src/features/signing/workspace/*`, `branding.ts`; `signing.css` sections
*document workspace*, *signer fields on the page*, *SignerNavBar*, *adopt signature* and the
trailing block (~lines 418–end).

Acceptance: DESIGN.md §5.8.3, §5.8.3m, §5.8.4, §6: well + page shadow, current-field tag (accent
bg, white 12/600, radius 4), others' fields 40%, white sticky SignerNavBar with top hairline +
4px progress bar, mobile bottom bar 44px primary with safe-area; adopt dialog per §4.7.
`branding.ts` additionally sets `--qs-accent-strong` (darken 0.12) and `--qs-focus-ring` from the
brand colour. Keyboard flow unchanged. Screenshots: desktop, mobile, branded (non-blue accent).

### R14 (#145) — Settings (frontend, P2)

Depends on: R1.

Files: `apps/web/src/features/settings/*` (all sections, `SettingsLayout.tsx`, `settings.css`).

Acceptance: DESIGN.md §5.9: 220px sub-nav using nav-item styling, content max 720, setting groups
as Cards with header/description, label column 240 on ≥ 1024, per-card footer with "Save
changes"; locked sections inert under info Notice; Branding default accent `#2456e6` (both hex
literals in `BrandingSection.tsx`); plan name no longer serif. Screenshots: Profile, Branding
(locked + entitled), API keys.

### R15 (#146) — Public verify page (frontend, P2)

Depends on: R1.

Files: `apps/web/src/features/verify/*` (`VerifyPage.tsx`, `VerifyOutcome.tsx`, `verify.css`).

Acceptance: DESIGN.md §5.12: 640px column, `display-m` "Verify a document" (the `<em>` and
`.qs-verify-head h1 em` rule removed), lede, panel Dropzone, success/warning Notice with
KeyValueList and HashText. Hash still computed locally. Screenshots: idle, match, no match.

### R16 (#147) — Transactional email layout (backend, P1)

Depends on: — (server only; independent of R1).

Files: `apps/server/src/modules/notifications/layout.ts`, `apps/server/src/modules/auth/mail.ts`,
their tests/snapshots (`notify.test.ts` etc.); example-hex message in
`ee/server/src/branding/routes.ts` (`#1c2f8f` → `#2456e6`).

Acceptance: DESIGN.md §5.14: bg `#f7f8fa`, 560px white card radius 8 border `#dfe3e9`, wordmark
Inter 600 17px `#0d1526` (no serif, no Georgia), one sans stack, headline 22px/600 −0.3px,
button `#2456e6` radius 6 44px, quote block 2px left border on `#f7f8fa`, footer divider. Both
files share the same constants (extract to one module if they don't already). Plain-text parts
unchanged. Server tests pass; one rendered invite email saved from the dev outbox as a
screenshot.

### R17 (#148) — Certificate PDF typography (core, P1)

Depends on: — (core only; independent of R1).

Files: `packages/core/assets/fonts/` (add `Inter-Regular.ttf`, `Inter-SemiBold.ttf`,
`InterDisplay-SemiBold.ttf` (+ `Inter-Medium.ttf` if used) and `OFL-Inter.txt` from
`docs/fonts-v2/`), `packages/core/src/fonts-node.ts` (display → InterDisplay-SemiBold, ui →
Inter-Regular, uiMedium → Inter-SemiBold), `certificate/typography.ts` (display fallback →
`StandardFonts.HelveticaBold`), `certificate/build.ts` (colours: text `#0d1526`, muted
`#4f5a6d`, rule `#dfe3e9`, accent `#2456e6`; title 22pt; overline labels 7.5pt SemiBold
+0.06em), `certificate/layout.ts` (title accent = 64pt × 2pt bar), tests;
`packages/core/src/api/schemas.ts` example-hex message (`#1c2f8f` → `#2456e6`). Remove
`InstrumentSerif-Regular.ttf` / `Geist-*.ttf` only if nothing else loads them (stamping text
fields may use `ui`; keep `GeistMono-Regular.ttf` and `NotoSans-Regular.ttf`). Update the
server build's font copy step if file names are listed there.

Acceptance: DESIGN.md §5.13; core tests pass; a generated sample certificate (two signers, one
non-Latin name) rendered to PNG and posted as a screenshot; prints legibly in grayscale.

### R18 (#149) — Remove deprecated v1 tokens and font files (frontend, P3)

Depends on: R2–R15.

Files: `apps/web/src/styles/tokens.css` (delete the *DEPRECATED v1 PRIMITIVE NAMES* block),
`apps/web/public/fonts/` (delete `geist-*.woff2` except mono, `instrument-serif-*.woff2`, their
OFL files), any straggler references.

Acceptance: `grep -rnE "\-\-qs-(paper|stone|ink)-" apps/web/src` returns nothing; MVP aliases
(`--paper`, `--ink`, ...) stay only if `styles/mvp.css` still uses them; build passes; no 404
font requests.

### R19 (#150) — Design QA of v2 (design, P1)

Depends on: R2–R17.

Files: none to edit (file bugs as tasks for the owner); screenshots in `.swarm/screenshots`.

Acceptance: every screen in DESIGN.md §5 checked against the spec at 375 and 1280, light and dark;
contrast spot-checks on real renders; consistent radii/heights; one primary per region; findings
filed as tasks with exact selectors; summary posted to the board.

---

## Parallelism map

```
#13 #16 #29 #31 (current builders)
        │
        ▼
       R1 ──┬── R2 (kit) ─┐
            ├── R3 shell  │
            ├── R4 landing (+#56)
            ├── R5 pricing (+#56)
            ├── R6 quick sign
            ├── R7 pdf components
            ├── R8 auth
            ├── R9 dashboard          ├──► R18 cleanup
            ├── R10 composer          │
            ├── R11 envelope (+#55)   │
            ├── R12 signer cards      │
            ├── R13 signer workspace  │
            ├── R14 settings          │
            └── R15 verify ───────────┘
R16 emails (backend) ─┐
R17 certificate (core)┴──► R19 design QA (after R2–R17)
```

Shared-file split (surgical edits only, re-read before editing):
- `styles/mvp.css`: R1 (font lines only) → then R4 *landing*, R6 *base/topbar/buttons/notices/workspace*, R7 *viewer/fields/modal*.
- `marketing.css`: R4 everything except *pricing page*; R5 *pricing page*.
- `quick-sign.css`: R4 *landing hero*; R6 the rest.
- `signing.css`: R12 lines up to *state messages*; R13 from *document workspace* on.

## Board task ids

| Plan | Board id | Department | Depends on |
|---|---|---|---|
| R1 | #132 | frontend | #13, #16, #29, #31 |
| R2 | #133 | frontend | #132 |
| R3 | #134 | frontend | #132 |
| R4 | #135 | frontend | #132, #56 |
| R5 | #136 | frontend | #132, #56 |
| R6 | #137 | frontend | #132 |
| R7 | #138 | frontend | #132 |
| R8 | #139 | frontend | #132 |
| R9 | #140 | frontend | #132 |
| R10 | #141 | frontend | #132 |
| R11 | #142 | frontend | #132, #55 |
| R12 | #143 | frontend | #132 |
| R13 | #144 | frontend | #132 |
| R14 | #145 | frontend | #132 |
| R15 | #146 | frontend | #132 |
| R16 | #147 | backend | — |
| R17 | #148 | core | — |
| R18 | #149 | frontend | #133–#146 |
| R19 | #150 | design | #133–#148 |
