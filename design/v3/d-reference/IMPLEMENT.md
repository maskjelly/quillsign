# Implementing design v3 D in the real app: shared rules for every agent

Source of truth for the look: `design/v3/d-reference/` (`landing.html`, `dashboard.html`,
`quicksign.html`, `styles.css`, `README.md`, `ANALYSIS.md`, `shots/`). Founder approved it. The goal is
that the live app looks like those mockups (Chatbase-style visual system, Quillsign content).

## Token contract (owned by the foundation agent, values in `apps/web/src/styles/tokens.css`)
Keep every existing `--qs-*` token NAME (hundreds of usages); the foundation agent re-values them to
the D palette. In addition these tokens exist (use them, don't hardcode):
- `--qs-font-display` Geist (headings, weight 500, tight tracking), `--qs-font-sans` Inter (body/UI),
  `--qs-font-mono` Geist Mono.
- `--qs-ink` near-black for primary buttons and headings; `--qs-text-muted` grey for two-tone
  heading continuations and secondary text.
- `--qs-canvas` off-white page, `--qs-surface` white panels, `--qs-border` hairline,
  `--qs-rail` ruled-grid line colour.
- Field colours (large colour panels only, never small accents): `--qs-field-blue` #2c41b3,
  `--qs-field-magenta` #b0067e, `--qs-field-green` #224f2e, `--qs-field-orange` #c24722.
- `--qs-accent` = cobalt (#2c41b3 family) for links, selection, focus; primary BUTTONS are ink
  (black bg, white text), secondary are white with 1px border; radius 8px; 14px/500 (hero 16px).
- Radii: buttons/inputs 8px, cards 12px, product cards on fields 16px.
Until the foundation lands, write CSS against these names; they will resolve.

## Visual rules (from the mockups)
1. Monochrome chrome: white/off-white, near-black ink, greys, hairlines. Colour only as large fields
   behind product UI on marketing, and small status chips in the app.
2. Headings Geist 500 with negative tracking (h1 -0.04em, h2 -0.02em); never bold headings.
   Two-tone headings/descriptions where the mockup does it.
3. Icons: `lucide-react` (already a dependency), strokeWidth 1.5, 16px in UI, 20px in feature cells.
4. Hairline borders and shared-border grids instead of shadows; shadows only on floating things
   (menus, dialogs, product cards on colour fields).
5. App: white sidebar with workspace switcher, black "New envelope" button, quiet nav items with a
   white bordered selected state, usage card at bottom (see `shots/dashboard-1440x900.png`).
6. Dense, calm tables: 14px Inter, grey header row, status chips = tiny pill with dot.

## Hard rules
- Do NOT change behaviour, routes, API calls, data flow, accessibility names, ARIA roles, labels,
  `data-testid`s or user-visible copy that tests assert on, unless your task says so. This is a
  visual rebuild: markup restructuring is fine when needed for the layout, but keep e2e selectors
  working. Check `e2e/tests/` for selectors touching your area before renaming anything.
- Stay inside the files/directories your task owns. If you need a change in a shared file
  (`apps/web/src/ui/*`, `apps/web/src/app/*`, `styles/*`) that the foundation agent owns, add a
  local override in your own CSS instead and mention it in your report.
- Never copy Chatbase's logo, name, copy, images, customer logos or testimonials.
- No git commits. Stop any server you start by PID only (never pkill). Never print secrets.
- Do not touch `apps/server/drizzle/`.
- Verify: `npx tsc --noEmit -p apps/web/tsconfig.app.json` (or the ee/web tsconfig) clean, and
  screenshot your screens with Playwright at 1440x900 (and 390 wide for public pages) into
  `design/v3/d-reference/impl-shots/<area>-*.png`; compare with the mockup and fix
  clipping/overlap. Run the dev stack with `pnpm dev` from the repo root only if nothing is already
  serving; prefer your own ports (`pnpm --filter @quillsign/web dev -- --port <unique>` + server) to
  avoid clashing with other agents. Run vitest for your package if you touched tested code.
- Report: files changed, screenshots, anything left undone.
