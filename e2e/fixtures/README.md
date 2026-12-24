# e2e sample documents

Realistic documents for e2e tests and screenshots. Geometry edge cases (rotation, CropBox, encryption)
live in `packages/core/test-fixtures/`; `fixturePath(name)` in `e2e/helpers/pdfs.ts` finds both sets.

| File | Contents |
|---|---|
| `sample-agreement.pdf` | 2-page Letter "Consulting Services Agreement" between two fictional companies. Page 2 has two signature lines that line up with `defaultSignatureBox(0)` and `(1)` (the default fields `createEnvelope` places). |
| `sample-one-page.pdf` | 1-page Letter "Equipment Loan Acknowledgement" with the same two signature lines. |
| `not-a-pdf.pdf` | Plain text with a `.pdf` name, for upload rejection (`415`). |

Every page carries the footer "Sample document for Quillsign tests. Not a real agreement."
Regenerate with `pnpm --filter @quillsign/e2e fixtures` (`node e2e/fixtures/make-samples.ts`; no dependencies).
