---
name: xlsx-toolkit
description: Create, inspect, edit, and repair Excel (.xlsx/.xlsm) and delimited (.csv/.tsv) spreadsheets while preserving formulas, pivot tables, charts, styles, and CJK layout, with mandatory recalculation and visual verification.
---

# Spreadsheet Toolkit Workflow

Use this workflow whenever creating, modifying, analyzing, or repairing `.xlsx`, `.xlsm`, `.csv`, or `.tsv` files.

## 1. Choose the Right Editing Layer

- **New workbooks & clean analytical models**: Use `openpyxl` with dynamic Excel formulas (`SUM`, `SUMIFS`, `XLOOKUP`, `INDEX/MATCH`), explicit number formats (`#,##0`, `0.0%`, `yyyy-mm-dd`), frozen header rows, and clear hierarchy.
- **Existing workbooks with pivot tables, macros (`.xlsm`), slicers, or complex charts**: Never blindly round-trip through a destructive writer that drops unknown parts. Inspect the ZIP/OPC structure first (`zipfile` + `lxml`/`xml.etree.ElementTree`) and either patch only the targeted worksheet XML/sharedStrings in place or verify `openpyxl(..., keep_vba=True)` preserves every part (`pivotTables/`, `charts/`, `vbaProject.bin`).
- **CSV / TSV**: Detect encoding (`utf-8-sig`, `gb18030`, `utf-8`) and delimiter before reading; preserve UTF-8 with BOM (`utf-8-sig`) when the user opens files in Excel on Windows with Chinese text.

## 2. Authoring & Formatting Standards

- **Formulas over hardcoded totals**: Never compute summary totals in Python and paste static values when an Excel formula expresses the relationship.
- **Explicit column widths & row heights**: Account for CJK double-width glyphs (count CJK characters as ~2.1 width units plus padding) and wrap long text cells with explicit row heights so nothing clips or shows `###`.
- **Consistent typography & visual hierarchy**: Use one clean sans-serif font family (`Microsoft YaHei` / `Calibri`), subtle header fills, thin light borders, right-aligned numbers, left-aligned labels, and clean page setup (`fitToWidth=1`, landscape for wide tables) for print/PDF export.
- **Zero formula errors**: Never leave `#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`, `#N/A`, or `#NUM!` unless intentionally handled with `IFERROR`.

## 3. Mandatory Recalculation & Visual Verification

1. After writing or editing any `.xlsx`/`.xlsm`, run DSH's `document_recalculate` tool (when available) so cached formula values are refreshed by LibreOffice Calc and every formula error is surfaced immediately.
2. Render the workbook pages with DSH's `document_render` tool (or LibreOffice -> PDF -> PNG) and inspect the rendered pages visually to catch clipped text, awkward page breaks, overlapping charts, or `###` overflow before reporting completion.
3. For data analysis tasks, verify row counts, null handling, and reconciliation totals programmatically and summarize key findings concisely alongside exact sheet/cell references.
