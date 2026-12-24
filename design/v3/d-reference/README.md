# Quillsign v3 · d-reference

This round copies the visual system of the reference site (chatbase.com) as closely as we can. All content and branding are Quillsign's own.
Founder brief: "don't reinvent the wheel, use their icons, UI, colours and font."

Files: `landing.html` (marketing page), `dashboard.html` (Envelopes app shell), `quicksign.html` (signing workspace),
`styles.css` (one stylesheet; tokens are CSS custom properties in `:root`). Reference captures and computed styles: `ref/`,
notes: `ANALYSIS.md`. Screenshots: `shots/`.

## Fonts
- **Geist** 500 for display. H1 64/1.1 with -0.04em tracking. H2 48/1.1 with -0.02em. Lede 20/28 with -0.02em, in grey with the key phrase in ink. Logo uses Geist 600.
- **Inter** for UI and body text (14px).
- **Geist Mono** for uppercase footer column headings and small app labels.
- All three load from Google Fonts.

## Icons
Lucide, pinned to `lucide@0.469.0` (UMD from unpkg). They use `<i data-lucide="…">` plus `lucide.createIcons({attrs:{'stroke-width':1.5}})`.
Default size is 16px; 18–20px in feature rows and trust cells; 24px on the launcher.

## Tokens (from the reference's computed styles)
| Token | Value | Use |
|---|---|---|
| `--ink` | #09090b | text, primary button, dark sections |
| `--grey` | #71717a | secondary text, second half of two-tone headings |
| `--grey-400 / -300` | #a1a1aa / #d4d4d8 | faint text, dotted underlines |
| `--line` | #e4e4e7 | hairlines, rails, borders |
| `--fill` | #f4f4f5 | hover, subtle fills |
| `--canvas` | #fafafa | page and panels (white for the story block and CTA) |
| `--field-blue` | #2c41b3 | hero field, pricing bar (Free) |
| `--field-magenta` | #b0067e | lifecycle field, pricing bar (Pro) |
| `--field-green` | #224f2e | evidence field |
| `--field-orange` | #c24722 | founder-note field |
| `--bar-team / --bar-ent` | #ec9a13 / #3888c1 | pricing bars |
| `--accent` | #fe6737 | icons in dark sections, outlined badges |
| `--night-line` | #27272a | rails/borders on dark |
| `--r` | 8px | buttons; cards on fields 16px; fragments 12px |
| `--sh-card` | 4-layer soft shadow | product cards on colour fields |
| `--container` | 1240px | ruled rails; nav max 1280px |
| `--gap-h` | 80px | gap between panels: full-width hairline, centre stub, diamond node |

Colour fields get `--pattern`, an SVG diamond line lattice at 22% white, plus `--grain`, an feTurbulence noise overlay.

## Layout rules mirrored
- Sticky 60px nav on the canvas colour. Order: logo, links with chevrons, Login, bordered button, black button.
- Ruled grid: every section is a bordered panel inside 1240px rails. Panels are joined by an 80px gap with a hairline and a diamond node.
- Hero is a 60/40 split at 720px height. The text panel sits on the left. On the right, the colour field holds a white product card with a cursor.
- A 5-column grid of cells with "+" marks sits under the hero.
- Bento cells share borders and have no gaps, radii or shadows. Each cell has a two-tone label and a cropped UI fragment that fades at the edge.
- Numbered lifecycle stepper: the active step has a coloured left rule, next to a field with matching UI. Below it, a strip with an icon trio and "Learn more".
- Evidence section: tab row over a colour field, a row of channel chips, then three bento cells.
- Two near-black sections: Open source & API, and Security with three diamond-emblem cells and three icon columns.
- Pricing: four columns, each with a coloured top bar, a large price with a small "/month", a quota line and a full-width button (Popular tier in black). Feature lists use dotted underlines.
- FAQ is a bordered accordion. The final CTA is centred. The footer is near-black with mono uppercase headings and a giant low-contrast wordmark.
- A round launcher floats at the bottom right. Ours is a "Sign a PDF" signature button.
- Mobile (≤860px): rails drop away, the hero stacks with full-width buttons and the field follows the text, bento cells go to one column, and the nav collapses to a burger menu.

## Ours vs reference
**Reference (reused style; generic or open-licensed):** Geist/Inter/Geist Mono, Lucide icons, the zinc greys and colour-field
hues, the ruled-grid layout, button and card styling, the section structures listed above.

**Ours (nothing of theirs is copied):**
- Logo: a black rounded square with a white pen nib, plus "Quillsign" in Geist 600.
- All copy, product UI fragments and data.
- A grid of trust facts instead of customer logos.
- A founder note ("Quillsign founder") instead of customer testimonials. It has no stats and names no real people or companies.
- The diamond pattern and the iso cubes are redrawn as our own SVGs. No images, video, G2 badge or case-study photos are used.
- Prices and limits come from `packages/core/src/plans.ts`: Free $0 with 10 envelopes; Pro $12 with 200; Team $25 per user (min 2) with 500 per user; Enterprise custom. Yearly billing gives 2 months free.

## Screenshots
`shots/landing-1440-full.png`, `shots/landing-1440x900.png`, `shots/landing-390-full.png`, `shots/dashboard-1440x900.png`,
`shots/quicksign-1440x900.png`, plus `shots/compare-hero-1440.png` (reference first screen | ours).
