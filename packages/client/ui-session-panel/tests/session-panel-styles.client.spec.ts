/** CSS rules for overview sizing, responsive docking, section reordering, and shared rows. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/SessionPanel.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
const environmentRowCss = readFileSync(fileURLToPath(new URL('../src/client/ProjectEnvironmentRow.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
const projectRowCss = readFileSync(fileURLToPath(new URL('../src/client/ProjectRow.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')

/** The selector as a pattern that accepts any whitespace around its commas. */
const selectorPattern = (selector: string): string =>
  selector.split(',').map(part => part.trim().replace(/[.[\]():*+^$\\'=]/g, '\\$&')).join('\\s*,\\s*')

/** Parse one declaration block, with whitespace collapsed. */
function parseBlock(block: string): Record<string, string> {
  const entries = block.split(';').map(part => part.trim()).filter(Boolean).map((part): [string, string] => {
    const colon = part.indexOf(':')
    return [part.slice(0, colon).trim(), part.slice(colon + 1).replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()]
  })
  return Object.fromEntries(entries)
}

/** Declarations of the rule with exactly this selector list, with whitespace collapsed. */
function declarationsOf(selector: string): Record<string, string> {
  const rule = new RegExp(`(?:^|[{}])\\s*${selectorPattern(selector)}\\s*\\{([^{}]*)\\}`).exec(css)
  if (rule === null) throw new Error(`SessionPanel.module.css has no \`${selector}\` rule`)
  return parseBlock(rule[1] ?? '')
}

/**
 * The rules whose selector list has this selector as one of its members, in source order.
 * @param selector - one complex selector.
 * @returns each rule's source offset and declarations.
 */
function rulesWith(selector: string): { at: number; declarations: Record<string, string> }[] {
  const pattern = new RegExp(`(?:^|[{},])\\s*${selectorPattern(selector)}\\s*(?:,[^{}]*)?\\{([^{}]*)\\}`, 'g')
  const rules = [...css.matchAll(pattern)].map((rule) => {
    const start = css.lastIndexOf('}', rule.index) + 1
    return { at: start, declarations: parseBlock(rule[1] ?? '') }
  })
  if (rules.length === 0) throw new Error(`SessionPanel.module.css has no rule listing \`${selector}\``)
  return rules
}

describe('SessionPanel.module.css overview geometry', () => {
  it('lets the Conversation container decide docking at 920px', () => {
    expect(declarationsOf('.dockProbe')).toMatchObject({
      position: 'absolute', width: '0', height: '0', visibility: 'hidden', 'pointer-events': 'none',
    })
    expect(css).toMatch(/@container \(min-width: 920px\)\s*\{\s*\.dockProbe\s*\{\s*width: 1px;/)
  })

  it('caps the panel width and scrolls its content above the composer', () => {
    expect(declarationsOf('.panel')).toMatchObject({
      'width': 'var(--dsh-conversation-rail-width, 288px)', 'max-width': '100%', 'overflow': 'hidden',
      'max-height': 'calc(var(--dsh-conversation-viewport-height, 100dvh) - var(--dsh-composer-height, 152px) - 24px)',
    })
    expect(declarationsOf('.content')).toMatchObject({ 'min-height': '0', 'overflow-y': 'auto', 'scrollbar-gutter': 'auto' })
  })

  it('keeps the capsule a single line and gives text a constrained width', () => {
    expect(declarationsOf('.capsule')).toMatchObject({
      'height': '34px', 'min-height': '34px', 'min-width': 'min(100%, 196px)', 'max-width': 'min(100%, 288px)', 'white-space': 'nowrap', 'pointer-events': 'auto',
    })
    expect(declarationsOf('.capsulePrimary')).toMatchObject({
      'flex': '0 1 auto', 'min-width': '0', 'overflow': 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    })
  })

  it('draws the status pill at an inset concentric with the capsule', () => {
    expect(declarationsOf('.summary')).toMatchObject({
      'height': '22px', 'padding': '0 8px', 'border-radius': 'var(--dsw-radius-xl)', 'corner-shape': 'round', 'white-space': 'nowrap',
    })
  })

  it('fits the status pill inside the capsule with a label that holds its width', () => {
    // A 6px vertical inset in a 34px capsule leaves 22px for the pill.
    expect(Number.parseInt(declarationsOf('.capsule')['height'] ?? '', 10)
      - Number.parseInt(declarationsOf('.summary')['height'] ?? '', 10)).toBe(12)
    // The label holds its width while a status pill is present, so a long status
    // truncates inside the pill instead of eating the name of the control.
    expect(declarationsOf('.capsulePrimary:has(+ .activeTask)')).toEqual({ flex: 'none' })
  })

  it('keeps the hover surface opaque so the transcript below cannot show through', () => {
    const hover = [...css.matchAll(/@media \(hover: hover\) \{([\s\S]*?)\n\}/g)].map(block => block[1]).join('\n')
    expect(hover).toMatch(/\.capsule:hover \{\s*background: color-mix\(/)
    expect(hover).not.toMatch(/\.capsule:hover \{\s*background: var\(--dsw-alias-interactive-bg-hover\)/)
  })

  it('leaves transcript reservation to the Conversation body', () => {
    expect(css).not.toContain('--dsh-chat-end-reserve')
    expect(css).not.toContain('--dsh-chat-aside-gutter')
    expect(css).not.toContain('data-session-panel-reserve')
  })

  it('prioritizes attention summaries over running summaries', () => {
    expect(declarationsOf(".summary:has([data-panel-summary='attention'])")).toMatchObject({ '--panel-running-summary-display': 'none' })
    expect(declarationsOf(".summary :where([data-panel-summary='running'])")).toMatchObject({
      'display': 'var(--panel-running-summary-display, block)', 'min-width': '0', 'overflow': 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    })
    // A later running summary re-states the same status through the inherited
    // display value: the slot item itself keeps the inline `display: contents`
    // that the slot renderer owns.
    expect(declarationsOf(".summary [data-slot='conversation.session.panel.indicator'] > [data-slot-item]:nth-child(n + 2 of [data-slot-item]:has(> [data-panel-summary='running']))"))
      .toEqual({ '--panel-running-summary-display': 'none' })
  })
})

describe('SessionPanel.module.css section reordering', () => {
  it('gives a draggable title row the grab cursor and lays the handle over its end, on the More column, without taking room', () => {
    expect(declarationsOf('.head')).toMatchObject({ position: 'relative', cursor: 'var(--section-head-cursor)' })
    // Out of the row's flow: 2px in and 24px wide puts its center 14px from the row's end, the rows' More column.
    expect(declarationsOf('.grip')).toMatchObject({
      'position': 'absolute', 'top': '2px', 'right': '2px', 'width': '24px', 'height': '24px',
      'color': 'var(--dsw-alias-label-tertiary)', 'opacity': '0',
    })
    // A mark over the row's end: presses reach the title row, and at rest the trailing content, through it.
    expect(declarationsOf('.grip')['pointer-events']).toBe('none')
  })

  it('keeps the summary beside the handle on title-row hover and during a drag', () => {
    expect(declarationsOf('.section[data-dragging] .grip')).toEqual({ opacity: '1' })
    expect(declarationsOf('.actions')['margin-inline-end']).toBe('var(--grip-space)')
    // The pointer rules stay inside the hover media query, so a touch that latches hover shows no handle.
    // A title row without a handle, Environment's, keeps its trailing content on hover.
    const hover = [...css.matchAll(/@media \(hover: hover\) \{([\s\S]*?)\n\}/g)].map(block => block[1]).join('\n')
    expect(hover).toMatch(/\.head:hover > \.grip \{\s*opacity: var\(--section-grip-opacity\);/)
    expect(declarationsOf('.grip:focus-visible')).toEqual({ opacity: '1' })
  })

  it('dims the dragged section and draws the landing line on the edge of the section under the pointer', () => {
    expect(declarationsOf('.section')['position']).toBe('relative')
    expect(declarationsOf('.section[data-dragging]')).toEqual({ opacity: '0.5' })
    expect(declarationsOf('.section[data-drop-target]::after')).toMatchObject({
      'position': 'absolute', 'height': '2px', 'background': 'var(--dsw-alias-state-business-primary)', 'pointer-events': 'none',
    })
    expect(declarationsOf(".section[data-drop-target='before']::after")).toEqual({ top: '-1px' })
    expect(declarationsOf(".section[data-drop-target='after']::after")).toEqual({ bottom: '-2px' })
  })
})

describe('SessionPanel.module.css row rules', () => {
  /** A rule for marked row markup: `.panel :where(<row selector>)<tail>`. */
  const row = (inner: string, tail = ''): Record<string, string> => rulesWith(`.panel :where(${inner})${tail}`)[0]!.declarations
  /** Source offset of the first rule listing `.panel :where(<row selector>)<tail>`. */
  const rowAt = (inner: string, tail = ''): number => rulesWith(`.panel :where(${inner})${tail}`)[0]!.at

  it('lays a marked row out as one 28px line with the icon and the menu on fixed columns', () => {
    expect(row('[data-session-panel-row]')).toMatchObject({
      'display': 'flex', 'align-items': 'center', 'gap': '8px', 'min-height': '28px', 'padding': '0 6px',
    })
    expect(row("[data-session-panel-row] > [data-row-part='body']")).toMatchObject({ flex: '1 1 auto', height: '28px', gap: '8px' })
    // 6px of padding and half of the 16px box put the icon's center 14px from the row's start, and the menu's from its end.
    expect(row("[data-session-panel-row] [data-row-part='icon']")).toMatchObject({ width: '16px', height: '16px', flex: 'none' })
    expect(row("[data-session-panel-row] > [data-row-part='menu']")).toMatchObject({ 'width': '16px', 'justify-content': 'center' })
    expect(row("[data-session-panel-row] [data-row-part='content']")).toMatchObject({
      'overflow': 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    })
  })

  it('grows a row with a detail line and keeps the icon level with the first line', () => {
    const tall = "[data-session-panel-row] > [data-row-part='body']:has([data-row-part='detail'])"
    expect(row(tall)).toEqual({ 'align-items': 'flex-start', 'height': 'auto', 'padding': '4px 0' })
    expect(row(`${tall} > [data-row-part='icon']`)).toEqual({ height: '20px' })
    expect(row("[data-session-panel-row] [data-row-part='lines']")).toMatchObject({ 'display': 'flex', 'flex-direction': 'column', 'min-width': '0' })
    expect(row("[data-session-panel-row] [data-row-part='detail']")).toMatchObject({
      'color': 'var(--dsw-alias-label-tertiary)', 'font': 'var(--dsw-font-xxs-12)', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
    })
    // The two-line rules follow the one-line ones they adjust, since every rule for a part has the same specificity.
    expect(rowAt(tall)).toBeGreaterThan(rowAt("[data-session-panel-row] > button[data-row-part='body']"))
    expect(rowAt(`${tall} > [data-row-part='icon']`)).toBeGreaterThan(rowAt("[data-session-panel-row] [data-row-part='icon']"))
  })

  it('makes a button body the action of the whole row and rings the row when it has keyboard focus', () => {
    expect(row("[data-session-panel-row] > button[data-row-part='body']", '::after')).toMatchObject({ position: 'absolute', inset: '0' })
    expect(row("[data-session-panel-row] > [data-row-part='trailing'], [data-session-panel-row] > [data-row-part='menu']"))
      .toMatchObject({ 'position': 'relative', 'z-index': '1' })
    expect(row("[data-session-panel-row]:has(> button[data-row-part='body']:focus-visible)")['outline-offset']).toBe('-2px')
  })

  it('gives a plain button in the menu a 24px target and a tertiary glyph without a fill', () => {
    expect(row("[data-session-panel-row] > [data-row-part='menu']", ' button')).toMatchObject({
      width: '24px', height: '24px', margin: '-4px', background: 'transparent', color: 'var(--dsw-alias-label-tertiary)',
    })
  })

  it('highlights only a row with an action or a menu that renders something, and keeps an open menu and its row shown', () => {
    const menu = "> [data-row-part='menu']"
    const emptyFactory = '> [data-slot-factory]:only-child:empty'
    const interactive = "[data-session-panel-row]:hover:is(:has(> button[data-row-part='body']), "
      + `:has(${menu}:not(:empty)):not(:has(${menu} ${emptyFactory})))`
    expect(row(`[data-session-panel-row] ${menu}:is(:empty, :has(${emptyFactory}))`)).toEqual({ display: 'none' })
    // Only an open control in the menu part keeps the row highlighted; an expanded body button does not.
    expect(row("[data-session-panel-row]:has(> [data-row-part='menu'] [aria-expanded='true'])"))
      .toEqual({ background: 'var(--dsw-alias-interactive-bg-hover)' })
    expect(css).not.toMatch(/:has\(\[aria-expanded='true'\]\)\)\s*\{\s*background/)
    expect(row("[data-session-panel-row] > [data-row-part='menu']:has([aria-expanded='true'])")['opacity']).toBe('1')
    // Hover rules stay inside the hover media query, where the menu hides until the row is hovered or focused.
    const hover = [...css.matchAll(/@media \(hover: hover\) \{([\s\S]*?)\n\}/g)].map(block => block[1]).join('\n')
    const flatHover = hover.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')')
    expect(flatHover).toContain(`.panel :where(${interactive}), .fold:where(:hover) { background: var(--dsw-alias-interactive-bg-hover); }`)
    expect(hover).toMatch(/\[data-row-part='menu'\]\) \{\s*opacity: 0;/)
    expect(css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '')).not.toContain(':hover')
  })

  it('sets a fold control in the quiet type of the section counts with a 14px chevron, darker on hover and keyboard focus', () => {
    const fold = rulesWith('.fold').at(-1)!
    expect(fold.declarations).toEqual({
      'color': 'var(--dsw-alias-label-tertiary)', 'font': 'var(--dsw-font-xxs-12)', 'font-variant-numeric': 'tabular-nums',
    })
    const chevron = rulesWith(".fold :where([data-row-part='icon']) svg")[0]!
    expect(chevron.declarations).toEqual({ width: '14px', height: '14px' })
    expect(rulesWith('.fold:where(:has(> button:focus-visible))')[0]!.declarations).toEqual({ color: 'var(--dsw-alias-label-secondary)' })
    expect(rulesWith('.fold:where(:hover)').at(-1)!.declarations).toEqual({ color: 'var(--dsw-alias-label-secondary)' })
    // The fold rules follow the row rules they adjust, since every rule for a part has the same specificity.
    expect(fold.at).toBeGreaterThan(rowAt('[data-session-panel-row]'))
    expect(chevron.at).toBeGreaterThan(rowAt("[data-session-panel-row] [data-row-part='icon']", ' svg'))
  })

  it('lists the fold control by its own class in each row rule it needs, since a section of another package renders it', () => {
    // One rule per pair: the control gets the same declarations at the same specificity and order as a marked row,
    // without depending on the `.panel` ancestor.
    const pairs: [inner: string, tail: string, own: string][] = [
      ['[data-session-panel-row]', '', '.fold'],
      ["[data-session-panel-row] > [data-row-part='body']", '', ".fold > :where([data-row-part='body'])"],
      ["[data-session-panel-row] > button[data-row-part='body']", '', ".fold > :where(button[data-row-part='body'])"],
      ["[data-session-panel-row] > button[data-row-part='body']", '::after', ".fold > :where(button[data-row-part='body'])::after"],
      ["[data-session-panel-row] > button[data-row-part='body']:focus-visible", '', ".fold > :where(button[data-row-part='body']:focus-visible)"],
      ["[data-session-panel-row]:has(> button[data-row-part='body']:focus-visible)", '', ".fold:where(:has(> button[data-row-part='body']:focus-visible))"],
      ["[data-session-panel-row] [data-row-part='icon']", '', ".fold :where([data-row-part='icon'])"],
      ["[data-session-panel-row] [data-row-part='content']", '', ".fold :where([data-row-part='content'])"],
      ["[data-session-panel-row]:has(> button[data-row-part='body']:active)", '', ".fold:where(:has(> button[data-row-part='body']:active))"],
    ]
    for (const [inner, tail, own] of pairs) expect(rulesWith(own)[0]!.at).toBe(rowAt(inner, tail))
  })
})

describe('SessionPanel.module.css surfaces', () => {
  it('houses populated bands inside one unified card separated by hairlines', () => {
    expect(declarationsOf('.content')).toMatchObject({
      'border-radius': 'var(--dsw-radius-lg)', background: 'var(--dsw-alias-bg-layer-1)',
    })
    expect(declarationsOf('.surface')).toMatchObject({ display: 'flex', gap: '6px' })
    expect(declarationsOf('.surface')['padding']).toBeUndefined()
    expect(rulesWith('.surface[data-panel-surface]')[0]!.declarations).toMatchObject({ padding: '8px' })
    expect(declarationsOf('.surface[data-panel-surface] ~ .surface[data-panel-surface]')).toEqual({
      'border-top': '0.5px solid var(--dsw-alias-border-l1)',
    })
    expect(declarationsOf('.section[data-section-continued]')['border-top']).toContain('0.5px solid')
    expect(Object.keys(declarationsOf('.section')).filter(name => name.startsWith('border'))).toEqual([])
  })
})

describe('SessionPanel.module.css corners', () => {
  const menu = ".panel :where([data-session-panel-row] > [data-row-part='menu']) button"

  it('rounds every surface inside the overview with one corner', () => {
    expect(declarationsOf('.panel')['--panel-corner']).toBe('var(--dsw-radius-sm)')
    expect(declarationsOf('.panelTitle, .sectionToggle')['border-radius']).toBe('var(--panel-corner)')
    expect(declarationsOf('.dragPreview')['border-radius']).toBe('var(--panel-corner, var(--dsw-radius-sm))')
    expect(rulesWith(menu)[0]!.declarations['border-radius']).toBe('var(--panel-corner)')
    // No inner control keeps a corner of its own any more.
    expect(css).not.toContain('--dsw-radius-xs')
  })

  it('keeps the capsule full-round, which is a deliberate pill rather than a surface corner', () => {
    expect(declarationsOf('.capsule')).toMatchObject({ 'border-radius': 'var(--dsw-radius-xl)', 'corner-shape': 'round' })
  })
})

describe('SessionPanel.module.css identity header', () => {
  it('keeps the Session name and collapse action on a single line', () => {
    expect(declarationsOf('.headingTitle')).toMatchObject({ 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
    expect(declarationsOf('.panelTitle, .sectionToggle')).toMatchObject({ 'align-items': 'center', height: '28px' })
    expect(declarationsOf('.panelTitle > svg:last-child')).toMatchObject({ 'margin-inline-start': 'auto' })
  })
})

describe('ActivitySection.module.css row geometry', () => {
  const activityCss = readFileSync(fileURLToPath(new URL('../src/client/ActivitySection.module.css', import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')

  function activityRule(selector: string): string {
    const match = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(activityCss)
    if (match === null) throw new Error(`ActivitySection.module.css has no ${selector} rule`)
    return match[1] ?? ''
  }

  it('lets presses on the decorative chevron and goto arrow reach the row button beneath them', () => {
    expect(activityRule('.chevron,\n.gotoIcon')).toMatch(/pointer-events:\s*none/)
    expect(activityRule('.chevronOpen')).toMatch(/transform:\s*rotate\(180deg\)/)
  })

  it('lifts row-end controls above the row body, drops an empty column, and passes presses through the fallback arrow', () => {
    expect(activityRule('.actions')).toMatch(/position:\s*relative;[\s\S]*z-index:\s*1;/)
    expect(activityRule('.actions:has(> [data-slot]:empty)')).toMatch(/display:\s*none/)
    expect(activityRule(".actions:has(> [data-slot] > [data-activity-action='goto'])")).toMatch(/pointer-events:\s*none/)
    const button = activityRule('.actions :where(button)')
    expect(button).toMatch(/width:\s*24px;[\s\S]*height:\s*24px;[\s\S]*margin:\s*-4px;/)
    expect(button).toMatch(/color:\s*var\(--dsw-alias-label-tertiary\)/)
  })

  it('keeps an activity row on one 28px line, with the stop target overhanging it', () => {
    expect(activityRule('.rowLine')).toMatch(/min-height:\s*28px/)
    expect(activityRule('.rowLine')).toMatch(/padding:\s*4px 6px/)
    expect(activityRule('.text')).toMatch(/line-height:\s*20px/)
    expect(activityRule('.stop')).toMatch(/height:\s*24px/)
    expect(activityRule('.stop')).toMatch(/margin:\s*-2px -4px/)
  })

  it('keeps the 28px line while the stop control is armed or failed, its pill filling the row padding', () => {
    const pill = activityRule('.stopArmed,\n.stopFailed')
    expect(pill).toMatch(/height:\s*20px/)
    expect(pill).toMatch(/margin:\s*0;/)
    expect(pill).toMatch(/padding:\s*0 6px/)
    expect(activityRule('.stopLabel')).toMatch(/line-height:\s*18px/)
  })

  it('ellipsizes long item names, aligns the fold toggle icon and label with rows above, and separates expanded content', () => {
    const text = activityRule('.text')
    expect(text).toMatch(/overflow:\s*hidden/)
    expect(text).toMatch(/text-overflow:\s*ellipsis/)
    expect(text).toMatch(/white-space:\s*nowrap/)
    expect(activityRule('.foldRow')).toMatch(/padding:\s*2px 6px 0/)
    expect(activityRule('.foldButton')).toMatch(/gap:\s*8px/)
    expect(activityRule('.foldButton')).toMatch(/background:\s*transparent/)
    expect(activityRule('.foldIcon')).toMatch(/width:\s*16px/)
    expect(activityRule('.foldIcon')).toMatch(/height:\s*16px/)
    expect(activityRule('.content')).toMatch(/margin-top:\s*2px/)
  })
})

describe('ProjectEnvironmentRow.module.css edit button', () => {
  it('keeps the row\'s menu part shown with a rule above the panel rule that hides a row menu until hover or focus', () => {
    const action = /(?:^|\*\/)\s*\[data-session-panel-environment\] > \.action\s*\{([^{}]*)\}/.exec(environmentRowCss)
    if (action === null) throw new Error('ProjectEnvironmentRow.module.css has no rule for the environment row\'s `.action`')
    expect(parseBlock(action[1] ?? '')).toEqual({ opacity: '1' })
    // The panel hides a row's menu part on a hovering device. `:where` adds nothing to `.panel`, so that rule has
    // the specificity of one class; the row attribute and the class outrank it whatever the stylesheet order.
    const hover = [...css.matchAll(/@media \(hover: hover\) \{([\s\S]*?)\n\}/g)].map(block => block[1]).join('\n')
    expect(hover).toMatch(/\n\s*\.panel :where\(\[data-session-panel-row\] > \[data-row-part='menu'\]\) \{\s*opacity: 0;\s*\}/)
  })
})

describe('ProjectRow.module.css tree line', () => {
  const projectRule = (selector: string): Record<string, string> => {
    const match = new RegExp(`(?:^|[{}])\\s*${selectorPattern(selector)}\\s*\\{([^{}]*)\\}`).exec(projectRowCss)
    if (match === null) throw new Error(`ProjectRow.module.css has no \`${selector}\` rule`)
    return parseBlock(match[1] ?? '')
  }

  it('indents child rows beside a single ::before trunk that turns across only on the last folder', () => {
    expect(projectRule('.child[data-session-panel-row]')).toEqual({
      'margin-inline-start': '20px',
      'padding-inline-start': '6px',
    })
    expect(projectRule('.child::before')).toMatchObject({
      'position': 'absolute',
      'inset-inline-start': '-7px',
      'top': '0',
      'bottom': '0',
      'border-inline-start': '1px solid var(--dsw-alias-border-l3)',
      'pointer-events': 'none',
    })
    expect(projectRule('.child.last::before')).toEqual({
      'bottom': 'auto',
      'box-sizing': 'border-box',
      'width': '7px',
      'height': '14.5px',
      'border-block-end': '1px solid var(--dsw-alias-border-l3)',
      'border-end-start-radius': 'var(--dsw-radius-xs)',
    })
    expect(projectRowCss).not.toContain('::after')
  })
})
