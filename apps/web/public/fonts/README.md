# Self-hosted web fonts

Geist, Geist Mono, Instrument Serif (UI and display) and Dancing Script, Great Vibes, Caveat,
Mrs Saint Delafield (typed signatures only). All SIL Open Font License 1.1 (`OFL.txt`).

`fonts.css` is linked from `apps/web/index.html`; each family is split into per-script woff2
subsets selected by `unicode-range`, so a browser only downloads what a page actually renders.
They were taken from the Google Fonts css2 API (woff2 user agent) with the same families and
weights the MVP loaded, so the app makes no third-party font request and the CSP needs only
`'self'` for fonts and styles. To refresh: request the css2 URL that `fonts.css` lists, download
each `src` file under the name used here, and keep the `unicode-range` lines.
