# Fonts for design v2

Inter v4.1 (https://github.com/rsms/inter/releases/tag/v4.1), SIL Open Font License 1.1 (`OFL-Inter.txt`).
Downloaded 2026-12-24 from the official release asset `Inter-4.1.zip`.

| File | What | Use |
|---|---|---|
| `inter-var-latin.woff2` (108 KB) | Variable, wght 100–900 + opsz 14–32, Basic Latin + Latin-1 + punctuation, arrows, ✓ | Web UI. **Preload** in `index.html`. |
| `inter-var-latin-ext.woff2` (141 KB) | Same axes, Latin Extended | Web UI, loaded on demand by unicode-range |
| `inter-var-other.woff2` (106 KB) | Same axes, Cyrillic, Greek, Vietnamese | Web UI, loaded on demand |
| `InterVariable.woff2` / `InterVariable-Italic.woff2` | Full upstream variable files (all scripts) | Reference only; not loaded by default |
| `ttf/Inter-Regular.ttf`, `Inter-Medium.ttf`, `Inter-SemiBold.ttf`, `InterDisplay-SemiBold.ttf` | Static TTFs | Certificate PDF (pdf-lib + fontkit subset embedding), `packages/core/assets/fonts` |
| `inter.css` | `@font-face` rules for the three subsets | Paste into `apps/web/public/fonts/fonts.css` |

Subsets were made with fonttools 4.69 `pyftsubset --layout-features='*' --flavor=woff2`, so every
OpenType feature survives (`tnum` for tables, `cv05` for the tailed l set in `--qs-font-features`).

Geist Mono (already in `apps/web/public/fonts` and `packages/core/assets/fonts`) stays as the mono
face. Geist (sans) and Instrument Serif are retired by design v2: remove their `@font-face` rules,
preloads and woff2 files once no CSS references them.
