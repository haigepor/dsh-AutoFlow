---
name: pdf-toolkit
description: Read, inspect, generate, merge, split, and visually review PDF documents by rendering pages with DSH document_render rather than relying solely on raw text extraction.
---

# PDF Toolkit Workflow

Use this workflow whenever reading, creating, editing, merging, or auditing `.pdf` files.

## 1. Visual-First Reading & Extraction

- **Inspect rendered pages first**: Raw text extraction (`pypdf` / `pdftotext`) often scrambles multi-column layouts, tables, math, headers, and scanned pages. Use DSH's `document_render` tool (or `pdfplumber` + rendered PNGs) to inspect key pages directly before summarizing or answering layout-sensitive questions.
- **Tables & structured figures**: Prefer `pdfplumber` with explicit table settings for tabular extraction, and cross-check totals/column alignment against the rendered page image.
- **Scanned PDFs**: If text extraction returns empty or garbled text, inspect rendered images directly or run OCR when available; never fabricate illegible text.

## 2. Generating Publication-Grade PDFs

- **Choose the right generator**:
  - Narrative reports, invoices, Chinese documents, modern dashboards: HTML/CSS -> headless Chromium/WeasyPrint, OR `reportlab` with registered TrueType/OTF CJK fonts (`Microsoft YaHei`, `SimSun`, `Noto Sans CJK` — never rely on built-in Helvetica for CJK glyphs, which renders tofu boxes).
  - Structural edits (merge, split, rotate, watermark, extract page ranges, fill AcroForm fields): use `pypdf` (`PdfReader` / `PdfWriter`) without rasterizing vector text.
- **Typography & pagination rules**:
  - Set explicit page margins (≥ 18–22mm), consistent heading scale, comfortable line height (1.45–1.65 for CJK body text), and avoid orphan headings or clipped tables across page boundaries (`KeepTogether` / CSS `break-inside: avoid`).
  - Include clean page numbers when the document exceeds 2 pages.

## 3. Mandatory Visual Audit Before Delivery

1. Render every generated or modified PDF page with DSH `document_render` (inspecting at least page 1, mid-document dense tables/charts, and the final page).
2. Verify: zero missing CJK glyphs (tofu/blank squares), zero text overlap, zero clipped margins, balanced whitespace, and accurate page count.
3. Report output file path, page count, and any caveats clearly.
