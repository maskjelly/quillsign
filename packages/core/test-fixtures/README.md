# PDF test fixtures

Shared by core, server and e2e tests (`fixturePath(name)` / `readFixture(name)` from
`@quillsign/core/fonts-node`). All pages are labelled "Quillsign test fixture. Not a real document."

| File | What it covers |
|---|---|
| `simple.pdf` | 1 page, Letter portrait |
| `rotated-90.pdf` | 1 page, Letter with `/Rotate 90` (displayed 792 × 612) |
| `rotated-270.pdf` | 1 page, Letter with `/Rotate 270` |
| `cropbox-offset.pdf` | 1 page, MediaBox Letter, CropBox at (36, 50) 500 × 600 |
| `multi-page.pdf` | 3 pages: Letter, A4, Letter landscape |
| `encrypted.pdf` | `simple.pdf` encrypted with AES-128, empty user password, owner password, print-only permissions. pdf-lib refuses to edit it (`PdfEncryptedError`, server `422 pdf_encrypted`); pdf.js opens it (Quick Sign rebuild fallback). |

Regenerate all but `encrypted.pdf` with `node scripts/make-fixtures.ts` (from `packages/core`).
`encrypted.pdf` was produced from `simple.pdf` with pypdf 7:
`PdfWriter(clone_from=reader).encrypt(user_password="", owner_password="quillsign-fixture-owner", algorithm="AES-128", permissions_flag=PRINT)`.
