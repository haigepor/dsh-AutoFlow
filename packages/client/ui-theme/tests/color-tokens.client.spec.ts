/** Feature client styles color through ui-theme aliases, never static palette steps or literal colors. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { packageFiles, parseRules } from './stylesheet-scan.ts'

/**
 * Files whose colors are owned artwork or run before ui-theme loads, keyed by
 * repo-relative suffix.
 */
const EXEMPT_FILES: Record<string, string> = {
  'packages/client/ui-primitives/src/client/FileTypeIcon.module.css': 'file-type artwork palette',
  'packages/client/ui-primitives/src/client/FileTypeIcon.tsx': 'file-type artwork palette',
  'packages/client/ui-primitives/src/client/ansi.ts': 'ANSI SGR palette mapping',
  'packages/client/web/src/boot-page.module.css': 'boot page paints before ui-theme loads',
  'packages/client/web/src/base.css': 'shell fallbacks before ui-theme loads',
}

/** Alpha masks and box-shadow ink are geometry, not themed surface or label colors. */
const EXEMPT_PROPERTIES = /^(-webkit-)?mask(-image)?$|^box-shadow$/

/**
 * Hex, color-function, and `white`/`black` literals; other CSS named colors are outside this check. `light-dark()` over
 * theme variables is the feature-CSS form of a palette difference; a literal among its arguments still matches here.
 */
const LITERAL_COLOR = new RegExp([
  String.raw`#[0-9a-f]{3,8}\b`,
  String.raw`\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)`,
  String.raw`(?<![\w-])(white|black)(?![\w-])`,
].join('|'), 'gi')

/** Whether a matched literal has zero alpha, so it paints nothing in any palette. */
function transparentLiteral(literal: string): boolean {
  return /\/\s*0(\.0*)?%?\s*\)$|^(rgba|hsla)\(([^,]*,){3}\s*0(\.0*)?%?\s*\)$/i.test(literal)
}

/** Whether a file is listed in {@link EXEMPT_FILES}. */
function exempt(file: string): boolean {
  return Object.keys(EXEMPT_FILES).some(suffix => file.endsWith(suffix))
}

/**
 * Color violations in one stylesheet.
 * @param css - stylesheet text.
 * @returns `selector { property: value }` descriptions of each violating declaration.
 */
function colorViolations(css: string): string[] {
  return parseRules(css).flatMap(rule => rule.declarations
    .filter(([property, value]) => !EXEMPT_PROPERTIES.test(property) && (
      value.includes('--dsw-static-')
      || [...value.matchAll(LITERAL_COLOR)].some(([literal = '']) => !transparentLiteral(literal))
    ))
    .map(([property, value]) => `${rule.selectors.join(', ')} { ${property}: ${value} }`))
}

/** Return unresolved theme variables, following a fallback only when its primary variable is absent. */
function unresolvedTokens(value: string, declared: ReadonlySet<string>): string[] {
  const missing: string[] = []
  for (let index = 0; index < value.length; index++) {
    if (!value.startsWith('var(', index)) continue
    let depth = 1, end = index + 4, comma = -1
    for (; end < value.length && depth > 0; end++) {
      if (value[end] === '(') depth++
      if (value[end] === ')') depth--
      if (value[end] === ',' && depth === 1 && comma === -1) comma = end
    }
    const name = value.slice(index + 4, comma === -1 ? end - 1 : comma).trim()
    if (!declared.has(name)) {
      if (comma !== -1) missing.push(...unresolvedTokens(value.slice(comma + 1, end - 1), declared))
      if (comma === -1 && name.startsWith('--dsw-')) missing.push(name)
    }
    index = end - 1
  }
  return missing
}

/** Stylesheets, scripts and manifests under packages/, collected in one directory walk shared by every test. */
const scanned = packageFiles(name => name === 'package.json' || name.endsWith('.css') || /\.tsx?$/.test(name))
const stylesheets = scanned.filter(file => file.endsWith('.css'))
const scripts = scanned.filter(file => /\.tsx?$/.test(file))

/** Package roots outside packages/client whose manifest declares `dsh.client`. */
const roots = scanned.filter(file => file.endsWith('/package.json')).flatMap((file) => {
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as { dsh?: { client?: object } }
  return manifest.dsh?.client === undefined ? [] : [file.slice(0, -'package.json'.length)]
})

/** Whether a file is feature source covered by the checks: Client package `src/`, not ui-theme sheets or exemptions. */
function featureSource(file: string): boolean {
  return (file.includes('/packages/client/') || roots.some(root => file.startsWith(root)))
    && file.includes('/src/')
    && !file.includes('/packages/client/ui-theme/src/styles/')
    && !exempt(file)
}

it('rejects static palette steps and literal colors outside box shadows, masks and alpha-0 literals', () => {
  expect(colorViolations(`
    .a { color: var(--dsw-static-blue-500); }
    .b { background: #2C2C2E; }
    .c { border-color: rgb(255 255 255 / 0.55); }
    .d { --local: color-mix(in srgb, var(--dsw-static-neutral-00) 5%, transparent); }
    .e { color: rgb(0, 0, 0); }
    .f { fill: white; }
    .g { color: oklch(70% 0.1 250); }
    .h { color: light-dark(#0f1115, var(--dsw-alias-label-primary)); }
  `)).toEqual([
    '.a { color: var(--dsw-static-blue-500) }',
    '.b { background: #2C2C2E }',
    '.c { border-color: rgb(255 255 255 / 0.55) }',
    '.d { --local: color-mix(in srgb, var(--dsw-static-neutral-00) 5%, transparent) }',
    '.e { color: rgb(0, 0, 0) }',
    '.f { fill: white }',
    '.g { color: oklch(70% 0.1 250) }',
    '.h { color: light-dark(#0f1115, var(--dsw-alias-label-primary)) }',
  ])
  expect(colorViolations(`
    .a { color: var(--dsw-alias-label-primary); }
    .b { box-shadow: 0 2px 6px rgba(0, 0, 0, 0.12); }
    .c { mask-image: linear-gradient(#000, transparent); }
    .d { border-left: 3px solid rgb(255 255 255 / 0); }
    .e { border-color: rgba(0, 0, 0, 0); transition: var(--white-space, none); }
    .f { --stroke: light-dark(var(--dsw-alias-border-l2), var(--dsw-alias-border-l3)); }
  `)).toEqual([])
})

it('keeps feature stylesheets on alias tokens', () => {
  const files = stylesheets.filter(featureSource)
  expect(files.length).toBeGreaterThan(0)
  const failures = files.flatMap(file => colorViolations(readFileSync(file, 'utf8')).map(violation => `${file}: ${violation}`))
  expect(failures).toEqual([])
})

it('rejects missing theme variables while accepting usable literal and declared fallbacks', () => {
  const declared = new Set(['--dsw-alias-label-primary'])
  expect(unresolvedTokens('var(--dsw-alias-label-error)', declared)).toEqual(['--dsw-alias-label-error'])
  expect(unresolvedTokens('var(--optional, var(--dsw-alias-label-error))', declared)).toEqual(['--dsw-alias-label-error'])
  expect(unresolvedTokens('var(--optional, var(--dsw-alias-label-primary))', declared)).toEqual([])
  expect(unresolvedTokens('var(--optional, transparent)', declared)).toEqual([])
  expect(unresolvedTokens('var(--dsw-alias-label-primary, var(--unused-fallback))', declared)).toEqual([])
})

it('resolves theme variables used by built-in and custom workspace stylesheets', () => {
  const customRoot = fileURLToPath(new URL('../../../../custom-plugins/workspace/', import.meta.url))
  const files = [...stylesheets, ...packageFiles(name => name.endsWith('.css'), customRoot)]
    .filter(file => file.includes('/src/'))
  const rules = files.map(file => ({ file, rules: parseRules(readFileSync(file, 'utf8')) }))
  const declared = new Set(rules.flatMap(source => source.rules.flatMap(rule => rule.declarations
    .map(([property]) => property).filter(property => property.startsWith('--')))))
  const missing = rules.flatMap(source => source.rules.flatMap(rule => rule.declarations.flatMap(([property, value]) =>
    unresolvedTokens(value, declared).map(name => `${source.file}: ${rule.selectors.join(', ')} { ${property}: ${name} }`))))
  expect(missing).toEqual([])
})

// The complete source-corpus read shares host I/O with concurrent suites.
it('keeps static palette steps out of feature scripts', { timeout: 20_000 }, () => {
  const files = scripts.filter(file => !file.endsWith('.d.ts') && featureSource(file))
  expect(files.length).toBeGreaterThan(0)
  expect(files.filter(file => readFileSync(file, 'utf8').includes('--dsw-static-'))).toEqual([])
})

it('names an existing file for every exemption', () => {
  for (const suffix of Object.keys(EXEMPT_FILES)) expect(scanned.some(file => file.endsWith(suffix)), suffix).toBe(true)
})
