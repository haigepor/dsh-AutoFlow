/**
 * Elevation stylesheet contract, asserted against the CSS text on disk:
 * gradient-shadow-text.css composes the elevation tokens from a rebindable
 * 0.5px hairline stroke plus soft layers, and no package rule pairs an
 * lv/elevation box-shadow with a neutral-border-token border — elevated
 * surfaces draw their neutral stroke inside the elevation shadow (border: 0),
 * never as a layout-consuming border beside it. State-colored borders (for
 * example the warn approval panels) stay real borders and are out of scope.
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { atRuleBlock, packageStylesheets, parseRules } from './stylesheet-scan.ts'

/** Stroke-color indirection components may rebind per surface or state. */
const STROKE_COLOR = '--dsw-elevation-stroke-color'
/** Shadow-token references that mark a rule as an elevated surface. */
const ELEVATED_SHADOW = /--dsw-(?:shadow-lv|elevation-)/
/** Neutral border tokens; the state palette (--dsw-alias-state-*) stays allowed. */
const NEUTRAL_BORDER = /--dsw-alias-border-/

const sheetCss = readFileSync(
  fileURLToPath(new URL('../src/styles/gradient-shadow-text.css', import.meta.url)), 'utf8')
const platformCss = readFileSync(
  fileURLToPath(new URL('../src/styles/design-platform.css', import.meta.url)), 'utf8')
const webCss = readFileSync(
  fileURLToPath(new URL('../../web/src/base.css', import.meta.url)), 'utf8')

function declarationsIn(rules: ReturnType<typeof parseRules>) {
  return (selector: string) => new Map(rules
    .filter(rule => rule.selectors.length === 1 && rule.selectors[0] === selector)
    .flatMap(rule => rule.declarations))
}

describe('elevation tokens', () => {
  const rules = parseRules(sheetCss)
  const bodyOnly = new Map(rules
    .filter(rule => rule.selectors.length === 1 && rule.selectors[0] === 'body')
    .flatMap(rule => rule.declarations))
  const perElement = new Map(rules
    .filter(rule => rule.selectors.includes('body *'))
    .flatMap(rule => rule.declarations))

  it('defaults the stroke color on body alone, so a surface rebind inherits', () => {
    // Declared per element, `body *` would beat inheritance on every
    // descendant and a surface's rebind could not reach the box that carries
    // the shadow; declared on body alone, the rebind inherits down.
    expect(bodyOnly.get(STROKE_COLOR)).toBe('var(--dsw-alias-border-l4)')
    expect(perElement.has(STROKE_COLOR)).toBe(false)
  })

  it('declares the derived values per element, so a stroke rebind takes effect', () => {
    // A custom property computes with var() already substituted, and
    // descendants inherit that computed value: derived tokens declared only on
    // body would bake in body's stroke color, making every
    // --dsw-elevation-stroke-color rebind a no-op. Per-element declarations
    // re-substitute against the color each element sees (the same contract
    // scrollbar.css states for --dsh-scrollbar-thumb).
    expect(perElement.get('--dsw-elevation-stroke')).toBe(`0 0 0 0.5px var(${STROKE_COLOR})`)
    for (const name of ['--dsw-elevation-panel', '--dsw-elevation-prominent', '--dsw-elevation-menu', '--dsw-elevation-soft']) {
      expect(perElement.get(name), name).toMatch(
        /^var\(--dsw-elevation-stroke\), inset 0 1px 0 var\(--dsw-glass-highlight\), var\(--dsw-elevation-shadow-/,
      )
      expect(bodyOnly.has(name), name).toBe(false)
    }
  })

  it('defines the translucent menu material for both palettes', () => {
    expect(bodyOnly.get('--dsw-menu-backdrop-filter')).toBe('blur(16px) saturate(108%)')
    expect(bodyOnly.get('--dsw-menu-stroke-color')).toBe('var(--dsw-alias-border-l3)')
    expect(bodyOnly.get('--dsw-elevation-shadow-menu')).toBe('0 2px 8px -3px rgba(41, 41, 39, 0.025), 0 9px 24px -10px rgba(41, 41, 39, 0.045)')
    expect(declarationsIn(parseRules(sheetCss))('body[data-ds-dark-theme]').get('--dsw-menu-stroke-color'))
      .toBe('var(--dsw-alias-border-l3)')
    expect(bodyOnly.get('--dsw-dialog-backdrop-filter')).toBe('blur(22px) saturate(105%)')
    const platformRules = parseRules(platformCss)
    const value = (selector: string, property: string): string | undefined => platformRules
      .filter(rule => rule.selectors.includes(selector))
      .flatMap(rule => rule.declarations)
      .findLast(([name]) => name === property)?.[1]
    expect(value('body', '--dsw-specific-menu')).toBe('rgba(255, 255, 255, 0.94)')
    expect(value('body[data-ds-dark-theme]', '--dsw-specific-menu')).toBe('rgba(40, 40, 40, 0.94)')
    expect(value('body', '--dsw-menu-surface-fill')).toBe('rgba(255, 255, 255, 0.88)')
    expect(value('body[data-ds-dark-theme]', '--dsw-menu-surface-fill')).toBe('rgba(40, 40, 40, 0.88)')
    expect(value('body', '--dsw-menu-standalone-fill')).toBe('rgba(255, 255, 255, 0.92)')
    expect(value('body[data-ds-dark-theme]', '--dsw-menu-standalone-fill')).toBe('rgba(40, 40, 40, 0.92)')
    expect(value('body', '--dsw-specific-dialog')).toBe('rgba(255, 255, 255, 0.96)')
    expect(value('body[data-ds-dark-theme]', '--dsw-specific-dialog')).toBe('rgba(35, 35, 35, 0.96)')
  })

  it('uses opaque material when blur is unavailable or transparency is reduced', () => {
    const assertFallback = (prelude: string) => {
      const block = atRuleBlock(platformCss, prelude)
      expect(block, prelude).toBeDefined()
      const rules = parseRules(platformCss.slice(block!.start + 1, block!.end))
      const declarations = declarationsIn(rules)

      expect(declarations('html body').get('--dsw-specific-menu')).toBe('rgb(255 255 255)')
      expect(declarations('html body').get('--dsw-menu-surface-fill')).toBe('rgb(255 255 255)')
      expect(declarations('html body').get('--dsw-menu-standalone-fill')).toBe('rgb(255 255 255)')
      expect(declarations('html body').get('--dsw-specific-dialog')).toBe('rgb(255 255 255)')
      expect(declarations('html body').get('--dsw-menu-backdrop-filter')).toBe('none')
      expect(declarations('html body').get('--dsw-dialog-backdrop-filter')).toBe('none')
      expect(declarations('html body[data-ds-dark-theme]').get('--dsw-specific-menu')).toBe('rgb(40 40 40)')
      expect(declarations('html body[data-ds-dark-theme]').get('--dsw-menu-surface-fill')).toBe('rgb(40 40 40)')
      expect(declarations('html body[data-ds-dark-theme]').get('--dsw-menu-standalone-fill')).toBe('rgb(40 40 40)')
      expect(declarations('html body[data-ds-dark-theme]').get('--dsw-specific-dialog')).toBe('rgb(35 35 35)')
      expect(declarations('html body[data-ds-dark-theme]').get('--dsw-menu-backdrop-filter')).toBe('none')
      expect(declarations('html body[data-ds-dark-theme]').get('--dsw-dialog-backdrop-filter')).toBe('none')
    }

    assertFallback('@supports not (backdrop-filter: blur(1px))')
    assertFallback('@media (prefers-reduced-transparency: reduce)')
  })

  it('keeps standalone menus readable over macOS window vibrancy', () => {
    const declarations = declarationsIn(parseRules(webCss.slice(0, webCss.indexOf('@supports not (backdrop-filter: blur(1px))'))))
    expect(declarations("html[data-platform='darwin'] body").get('--dsw-menu-standalone-fill'))
      .toBe('rgba(255, 254, 252, 0.94)')
    expect(declarations("html[data-platform='darwin'] body").get('--dsw-specific-menu'))
      .toBe('rgba(255, 254, 252, 0.94)')
    expect(declarations("html[data-platform='darwin'] body[data-ds-dark-theme]").get('--dsw-menu-standalone-fill'))
      .toBe('rgba(39, 39, 37, 0.94)')
    for (const prelude of ['@supports not (backdrop-filter: blur(1px))', '@media (prefers-reduced-transparency: reduce)']) {
      const block = atRuleBlock(webCss, prelude)
      expect(block, prelude).toBeDefined()
      const fallback = declarationsIn(parseRules(webCss.slice(block!.start + 1, block!.end)))
      expect(fallback("html[data-platform='darwin'] body").get('--dsw-menu-standalone-fill'))
        .toBe('rgb(255 254 252)')
      expect(fallback("html[data-platform='darwin'] body").get('--dsw-specific-menu'))
        .toBe('rgb(255 254 252)')
      expect(fallback("html[data-platform='darwin'] body[data-ds-dark-theme]").get('--dsw-menu-standalone-fill'))
        .toBe('rgb(39 39 37)')
      expect(fallback("html[data-platform='darwin'] body[data-ds-dark-theme]").get('--dsw-specific-menu'))
        .toBe('rgb(39 39 37)')
    }
  })
})

/** Elevated or isolated-background menu-fill rules that omit the shared backdrop filter. */
function translucentMenusWithoutBackdrop(css: string): string[] {
  return parseRules(css)
    .filter(rule => rule.declarations.some(([property, value]) =>
      (property === 'background' || property === 'background-color')
      && /^var\(--dsw-(?:specific-menu|menu-surface-fill|menu-standalone-fill)\)$/.test(value)))
    .filter(rule => rule.declarations.some(([property, value]) =>
      property === 'box-shadow' && ELEVATED_SHADOW.test(value))
      || rule.selectors.some(selector => /::(?:before|after)$/.test(selector)))
    .filter(rule => !rule.declarations.some(([property, value]) =>
      property === 'backdrop-filter' && value === 'var(--dsw-menu-backdrop-filter)'))
    .map(rule => rule.selectors.join(', '))
}

describe('translucent menu surfaces pair fill and filter', () => {
  it('rejects a menu fill without the shared backdrop filter', () => {
    expect(translucentMenusWithoutBackdrop(
      '.a { background: var(--dsw-specific-menu); box-shadow: var(--dsw-elevation-panel); }',
    )).toEqual(['.a'])
    expect(translucentMenusWithoutBackdrop(
      '.a { background: var(--dsw-specific-menu); box-shadow: var(--dsw-elevation-panel); backdrop-filter: var(--dsw-menu-backdrop-filter); }',
    )).toEqual([])
    expect(translucentMenusWithoutBackdrop(
      '.a::before { background: var(--dsw-specific-menu); }',
    )).toEqual(['.a::before'])
    expect(translucentMenusWithoutBackdrop(
      '.a::before { background: var(--dsw-specific-menu); backdrop-filter: var(--dsw-menu-backdrop-filter); }',
    )).toEqual([])
  })

  it('rejects a backed menu fill without the shared backdrop filter', () => {
    expect(translucentMenusWithoutBackdrop(
      '.a { background: var(--dsw-menu-surface-fill); box-shadow: var(--dsw-elevation-panel); }',
    )).toEqual(['.a'])
    expect(translucentMenusWithoutBackdrop(
      '.a { background: var(--dsw-menu-surface-fill); box-shadow: var(--dsw-elevation-panel); backdrop-filter: var(--dsw-menu-backdrop-filter); }',
    )).toEqual([])
  })

  it('covers every package menu-fill consumer', () => {
    const missing = packageStylesheets().flatMap(file =>
      translucentMenusWithoutBackdrop(readFileSync(file, 'utf8'))
        .map(selectors => `${file} ${selectors}`))
    expect(missing).toEqual([])
  })

  it('keeps backdrop filtering on background layers when descendants use fixed positioning', () => {
    const surfaces = [
      ['packages/client/ui-primitives/src/client/MenuSurface.module.css', '.surface', '.material'],
      ['packages/extensions/ui-cordis/src/client/CordisPanel.module.css', '.panel', '.panel::before'],
    ] as const
    const files = packageStylesheets()
    for (const [suffix, container, background] of surfaces) {
      const file = files.find(candidate => candidate.endsWith(suffix))
      expect(file, suffix).toBeDefined()
      const rules = parseRules(readFileSync(file!, 'utf8'))
      const declarations = declarationsIn(rules)
      expect(declarations(container).has('backdrop-filter'), container).toBe(false)
      expect(declarations(background).get('background'), background).toBe(container === '.surface' ? 'var(--dsw-menu-surface-fill)' : 'var(--dsw-specific-menu)')
      expect(declarations(background).get('backdrop-filter'), background)
        .toBe('var(--dsw-menu-backdrop-filter)')
    }
  })

  it('uses the hero workspace header surface for the goal strip', () => {
    const files = packageStylesheets()
    const read = (suffix: string, selector: string) => {
      const file = files.find(candidate => candidate.endsWith(suffix))
      expect(file, suffix).toBeDefined()
      return declarationsIn(parseRules(readFileSync(file!, 'utf8')))(selector)
    }
    const context = read('packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css', '.composerContext')
    const goal = read('packages/client/ui-goal/src/client/GoalBar.module.css', '.bar')
    const queue = read('packages/client/ui-conversation/src/client/queue/QueueDock.module.css', '.panel')
    const hero = read('packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css', '.heroWorkspaceRow')
    for (const property of ['background', 'border-radius', 'max-width']) {
      expect(context.get(property), property).toBe(hero.get(property))
    }
    expect(goal.get('padding')).toBe(hero.get('padding'))
    expect(goal.get('min-height')).toBe(hero.get('min-height'))
    expect(queue.get('background')).toBe('transparent')
    expect(goal.get('background')).toBe('transparent')
    expect(context.get('margin')).toContain('-10px - var(--dsh-composer-stack-gap)')
    expect(context.has('backdrop-filter')).toBe(false)
    expect(goal.has('box-shadow')).toBe(false)
    expect(goal.has('backdrop-filter')).toBe(false)
  })
})

/**
 * Rules pairing an lv/elevation box-shadow with a neutral-border-token border.
 * @param css - stylesheet text.
 * @returns the offending selectors, in source order.
 */
function neutralBordersBesideElevation(css: string): string[] {
  return parseRules(css)
    .filter(rule => rule.declarations
      .some(([property, value]) => property === 'box-shadow' && ELEVATED_SHADOW.test(value)))
    .filter(rule => rule.declarations.some(([property, value]) =>
      property.startsWith('border') && !property.startsWith('border-radius') && NEUTRAL_BORDER.test(value)))
    .map(rule => rule.selectors.join(', '))
}

describe('elevated surfaces carry no neutral border', () => {
  it('rejects a rule that pairs the shadow with a neutral border', () => {
    expect(neutralBordersBesideElevation(
      '.a { box-shadow: var(--dsw-elevation-panel); border: 0.5px solid var(--dsw-alias-border-l2); }',
    )).toEqual(['.a'])
    expect(neutralBordersBesideElevation(
      '.a { box-shadow: var(--dsw-elevation-panel); border: 0; }',
    )).toEqual([])
  })

  it('never pairs an lv/elevation shadow with a neutral border token under packages/', () => {
    // A 1px border beside the elevation stroke double-draws the outline and
    // shifts layout by the border width; the hairline belongs to the shadow.
    const paired = packageStylesheets().flatMap(file =>
      neutralBordersBesideElevation(readFileSync(file, 'utf8'))
        .map(selectors => `${file} ${selectors}`))
    expect(paired).toEqual([])
  })
})

/** Border properties that carry a width in their shorthand. */
const BORDER_EDGE = /^border(?:-top|-bottom|-left|-right)?$/

/**
 * Solid neutral-token borders wider than the 0.5px hairline. The width test is
 * lexical and order-sensitive: `border: solid 0.5px …` would be reported (a
 * loud false positive to normalize), while split `border-width`/`border-color`
 * declarations fall outside BORDER_EDGE and are not seen; no sheet under test
 * writes either form.
 * @param css - stylesheet text.
 * @param exempt - `<selector> <property>` pairs allowed to keep their width.
 * @returns the offending `<selectors> <property>: <value>` lines, in source order.
 */
function wideNeutralBorders(css: string, exempt: Set<string> = new Set()): string[] {
  const wide: string[] = []
  for (const rule of parseRules(css)) {
    for (const [property, value] of rule.declarations) {
      if (!BORDER_EDGE.test(property)) continue
      if (!value.includes('solid') || !NEUTRAL_BORDER.test(value)) continue
      if (value.startsWith('0.5px ') || value.startsWith('.5px ')) continue
      if (rule.selectors.some(selector => exempt.has(selector))) continue
      wide.push(`${rule.selectors.join(', ')} ${property}: ${value}`)
    }
  }
  return wide
}

/** Centered, zero-blur inset strokes with literal widths and neutral border colors. */
function wideNeutralInsetShadows(css: string): string[] {
  return parseRules(css).flatMap(rule => rule.declarations
    .filter(([property, value]) => property === 'box-shadow'
      && [...value.matchAll(/\binset\s+(?:0(?:px)?\s+){3}(\d*\.?\d+)([a-z%]+)\s+var\(--dsw-alias-border-[\w-]+\)/g)]
        .some(([, width, unit]) => unit !== 'px' || Number(width) > 0.5))
    .map(([property, value]) => `${rule.selectors.join(', ')} ${property}: ${value}`))
}

/**
 * Filled divider lines (a border-token background on a 1px-tall or 1px-wide
 * box) that keep the pre-hairline weight.
 * @param css - stylesheet text.
 * @returns the offending `<selectors> <property>: <value>` lines, in source order.
 */
function wideFilledDividers(css: string): string[] {
  const wide: string[] = []
  for (const rule of parseRules(css)) {
    const paintsLine = rule.declarations.some(([property, value]) =>
      (property === 'background' || property === 'background-color') && NEUTRAL_BORDER.test(value))
    if (!paintsLine) continue
    for (const [property, value] of rule.declarations) {
      if ((property === 'height' || property === 'width') && value === '1px') {
        wide.push(`${rule.selectors.join(', ')} ${property}: ${value}`)
      }
    }
  }
  return wide
}

function hasRetainedWorkspaceDivider(css: string): boolean {
  return parseRules(css).some(rule => rule.selectors.join(', ') === '.taskGroupList::before'
    && rule.declarations.some(([property, value]) => property === 'width' && value === '1px')
    && rule.declarations.some(([property, value]) => property === 'background' && value === 'var(--dsw-alias-border-l2)'))
}

describe('neutral solid borders are hairlines', () => {
  /**
   * Spinner ring tracks, keyed `<basename> <selector>`: the border is the
   * drawn graphic (a rotating ring), not an outline, so it keeps its width.
   */
  const RING_TRACKS = new Set([
    'boot-page.module.css .spinner',
  ])

  it('rejects a wide neutral border and a wide filled divider', () => {
    expect(wideNeutralBorders('.a { border: 1px solid var(--dsw-alias-border-l2); }'))
      .toEqual(['.a border: 1px solid var(--dsw-alias-border-l2)'])
    expect(wideNeutralBorders('.a { border: 0.5px solid var(--dsw-alias-border-l2); }')).toEqual([])
    expect(wideNeutralBorders('.a { border: .5px solid var(--dsw-alias-border-l2); }')).toEqual([])
    expect(wideFilledDividers('.a { background: var(--dsw-alias-border-l2); height: 1px; }'))
      .toEqual(['.a height: 1px'])
    expect(wideFilledDividers('.a { background: var(--dsw-alias-border-l2); height: 0.5px; }')).toEqual([])
  })

  it('keeps shared hairlines and exact retained AutoFlow borders', () => {
    // Buttons, inputs, cards, and separators share the hairline weight;
    // dashed affordances and state-colored borders are out of scope.
    const wide = packageStylesheets().flatMap((file) => {
      const base = basename(file)
      const exempt = new Set([...RING_TRACKS]
        .filter(track => track.startsWith(`${base} `))
        .map(track => track.slice(base.length + 1)))
      return wideNeutralBorders(readFileSync(file, 'utf8'), exempt)
        .map(line => `${file} ${line}`)
    })
    // 已接受的 1px 边框逐项固定；新增选择器、属性或宽度仍会使检查失败。
    const retained = JSON.parse(readFileSync(new URL('./expected/autoflow-neutral-borders.expected.json', import.meta.url), 'utf8')) as Record<string, string[]>
    const actual = Object.fromEntries(packageStylesheets().map((file): [string, string[]] => {
      const rows = wide.filter(line => line.startsWith(file + ' ')).map(line => line.slice(file.length + 1))
      return [file.slice(file.indexOf('/packages/') + '/packages/'.length), rows]
    }).filter(([, rows]) => rows.length > 0))
    expect(actual).toEqual(retained)
  })

  it('does not extend a retained border to a new selector, property or value', () => {
    const retained = JSON.parse(readFileSync(new URL('./expected/autoflow-neutral-borders.expected.json', import.meta.url), 'utf8')) as Record<string, string[]>
    const expected = retained['client/ui-chat/src/client/chat/ContextInjectionRow.module.css']!
    expect(wideNeutralBorders('.detail + .detail { border-top: 1px solid var(--dsw-alias-border-l3); }')).toEqual(expected)
    expect(wideNeutralBorders('.other { border-top: 1px solid var(--dsw-alias-border-l3); }')).not.toEqual(expected)
    expect(wideNeutralBorders('.detail + .detail { border-bottom: 1px solid var(--dsw-alias-border-l3); }')).not.toEqual(expected)
    expect(wideNeutralBorders('.detail + .detail { border-top: 2px solid var(--dsw-alias-border-l3); }')).not.toEqual(expected)
  })

  it('rejects thick neutral inset strokes while allowing hairlines and state colors', () => {
    expect(wideNeutralInsetShadows('.a { box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2); }'))
      .toEqual(['.a box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2)'])
    expect(wideNeutralInsetShadows('.a { box-shadow: inset 0 0 0 1em var(--dsw-alias-border-l2); }'))
      .toEqual(['.a box-shadow: inset 0 0 0 1em var(--dsw-alias-border-l2)'])
    expect(wideNeutralInsetShadows('.a { box-shadow: inset 0px 0px 0px 0.5px var(--dsw-alias-border-l2); }')).toEqual([])
    expect(wideNeutralInsetShadows('.a { box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l2); }')).toEqual([])
    expect(wideNeutralInsetShadows('.a { box-shadow: inset 0 0 0 2px var(--dsw-alias-state-business-primary); }')).toEqual([])
    expect(wideNeutralInsetShadows('.a { box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2), inset 0 0 0 2px var(--dsw-alias-border-l3); }'))
      .toEqual(['.a box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2), inset 0 0 0 2px var(--dsw-alias-border-l3)'])
  })

  it('keeps literal neutral inset strokes at or below 0.5px under packages/', () => {
    const wide = packageStylesheets().flatMap(file =>
      wideNeutralInsetShadows(readFileSync(file, 'utf8')).map(line => `${file} ${line}`))
    expect(wide).toEqual([])
  })

  it('keeps filled dividers at 0.5px except the retained Workspace tree line', () => {
    // A separator drawn as a filled box — 1px tall or wide with a border-token
    // background (menu separators, the conversation header seam, markdown hr,
    // vertical rails) — is the same hairline as a border. Visually-hidden 1px
    // clip boxes carry no border-token background and stay exempt.
    const wide = packageStylesheets().flatMap(file =>
      wideFilledDividers(readFileSync(file, 'utf8')).map(line => `${file.split('/packages/')[1]} ${line}`))
    expect(wide).toEqual(['client/ui-workspace/src/client/rows/WorkspaceBrowser.module.css .taskGroupList::before width: 1px'])
    const source = readFileSync(new URL('../../ui-workspace/src/client/rows/WorkspaceBrowser.module.css', import.meta.url), 'utf8')
    expect(hasRetainedWorkspaceDivider(source)).toBe(true)
  })

  it('does not retain a changed tree-line selector, width or surface', () => {
    const source = '.taskGroupList::before { width: 1px; background: var(--dsw-alias-border-l2); }'
    expect(hasRetainedWorkspaceDivider(source)).toBe(true)
    expect(hasRetainedWorkspaceDivider(source.replace('.taskGroupList', '.other'))).toBe(false)
    expect(hasRetainedWorkspaceDivider(source.replace('1px', '2px'))).toBe(false)
    expect(hasRetainedWorkspaceDivider(source.replace('border-l2', 'border-l3'))).toBe(false)
  })
})
