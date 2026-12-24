# Self-hosted web fonts

- **Geist** variable (wght 100–900): the display / heading face (design v3 D, weight 500).
  `geist-var-latin.woff2` (preloaded in `apps/web/index.html`), `geist-var-latin-ext.woff2`.
  Source: `@fontsource-variable/geist` 5.3.1 (`npm pack`), built from the official
  vercel/geist-font release; files `geist-latin-wght-normal.woff2` / `geist-latin-ext-wght-normal.woff2`
  renamed. Licence: `OFL-Geist.txt`.
- **Inter** v4.1 variable (wght 100–900, opsz 14–32): the body and UI face.
  `inter-var-latin.woff2` (preloaded in `apps/web/index.html`), `inter-var-latin-ext.woff2`,
  `inter-var-other.woff2` (Cyrillic, Greek, Vietnamese). Licence: `OFL-Inter.txt`. Source and
  subsetting: `docs/fonts-v2/README.md`.
- **Geist Mono**: IDs, hashes, API keys.
- **Dancing Script, Great Vibes, Caveat, Mrs Saint Delafield**: typed signatures only.

All SIL Open Font License 1.1 (`OFL.txt`, `OFL-Inter.txt`, `OFL-Geist.txt`).

`fonts.css` is linked from `apps/web/index.html`; each family is split into per-script woff2
subsets selected by `unicode-range`, so a browser only downloads what a page actually renders,
and the app makes no third-party font request (the CSP needs only `'self'` for fonts and styles).
The non-Inter files were taken from the Google Fonts css2 API (woff2 user agent); to refresh them,
request the css2 URL for the family, download each `src` file under the name used here, and keep
the `unicode-range` lines.
