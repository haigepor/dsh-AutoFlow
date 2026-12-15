---
name: docx-toolkit
description: Create, inspect, and edit Word (.docx) documents in place at the OpenXML layer while preserving styles, headers, footers, numbering, tables, comments, and tracked changes, with mandatory rendered-page verification.
---

# Word Document Toolkit Workflow

Use this workflow whenever creating, revising, reviewing, or formatting `.docx` documents.

## 1. Preserve Existing Structure via OpenXML

- **In-place edits on existing `.docx` files**: Unpack and inspect `word/document.xml`, `word/styles.xml`, `word/numbering.xml`, `word/header*.xml`, `word/footer*.xml`, and `word/comments.xml` before editing.
- **Never destroy run formatting**: When replacing text inside an existing paragraph, preserve the run's `<w:rPr>` (font, East Asia font `<w:rFonts w:eastAsia="...">`, size, color, bold/italic) and avoid flattening paragraph styles or numbering references (`<w:numPr>`).
- **Tracked changes & comments**: When the user asks for redlines or review suggestions, emit valid `<w:ins>` / `<w:del>` elements with monotonic `w:id`, `w:author`, and ISO-8601 `w:date`, rather than overwriting text silently.
- **Repack cleanly**: Preserve `[Content_Types].xml`, `_rels/.rels`, `word/_rels/document.xml.rels`, and untouched media/embedded parts when re-zipping.

## 2. Authoring & Chinese Document Typography

- **New documents**: Use `python-docx` with explicit East Asia font settings (`w:eastAsia`) alongside Latin fonts (`w:ascii`, `w:hAnsi`) — setting only `run.font.name` is insufficient for Chinese characters in Microsoft Word and LibreOffice.
- **Chinese official / formal layout (`公文/报告`)**:
  - Set clear margins (e.g. A4, top 37mm / bottom 35mm / left 28mm / right 26mm for GB/T 9704 official style, or 25.4mm standard report margins).
  - Use explicit first-line indent (`first_line_indent`) for body paragraphs, explicit table column widths (`w:tblGrid` + `w:tcW`), repeating header rows (`w:tblHeader`), and `cantSplit` on table rows.
  - Keep headings attached to their following paragraph (`keep_with_next = True`).

## 3. Mandatory Rendered-Page Verification

1. After writing or patching a `.docx`, render pages with DSH's `document_render` tool (or LibreOffice -> PDF -> PNG) and inspect the rendered output visually.
2. Confirm: headers/footers intact, numbering continuous, tables cleanly aligned without clipped cells, Chinese fonts rendered properly, and zero XML corruption.
