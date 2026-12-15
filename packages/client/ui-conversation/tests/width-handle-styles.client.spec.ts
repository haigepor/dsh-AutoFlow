import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const conversationCss = readFileSync(fileURLToPath(new URL(
  '../src/client/skeleton/ConversationRoot.module.css',
  import.meta.url,
)), 'utf8')

/** Return one stylesheet rule body for an exact class selector. */
function rule(css: string, selector: string): string {
  const match = new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `missing ${selector} rule`).not.toBeNull()
  return match?.[1] ?? ''
}

describe('conversation width handle styles', () => {
  it('keeps the gutter hit target narrow', () => {
    for (const side of ['left', 'right']) {
      expect(conversationCss).toMatch(new RegExp(`\\.widthHandle\\[data-side='${side}'\\]\\s*\\{[^}]*width:\\s*min\\(\\s*10px`, 's'))
    }
  })

  it('keeps the hover indicator compact', () => {
    const indicator = rule(conversationCss, '.widthHandle::after')
    expect(indicator).toMatch(/width:\s*2px/)
    expect(indicator).toContain('var(--dsw-alias-scrollbar-bg-l1)')
    expect(indicator).not.toContain('var(--dsw-alias-scrollbar-hover-l1)')
    expect(indicator).toContain('var(--dsh-width-handle-pointer-y, 50%) - 36px')
  })

  it('draws the indicator as a rounded capsule inside the strip', () => {
    const indicator = rule(conversationCss, '.widthHandle::after')
    expect(indicator).toMatch(/height:\s*72px/)
    expect(indicator).toMatch(/border-radius:\s*999px/)
    expect(indicator).toMatch(/top:\s*clamp\(\s*0px,/)
    expect(indicator).not.toContain('linear-gradient')
  })

  it('keeps one stacking rank below the composer in every drag state', () => {
    expect(rule(conversationCss, '.widthHandle')).toMatch(/z-index:\s*0;/)
    expect(conversationCss).not.toMatch(/\.widthHandle\[[^\]]*\][^{]*\{[^}]*z-index/s)
  })

  it('does not subtract right-rail clearance twice from the measured scrollport width', () => {
    const bodyMatch = /\.body\s*\{([^}]*)\}/.exec(conversationCss)
    expect(bodyMatch, 'missing .body rule').not.toBeNull()
    const bodyRule = bodyMatch?.[1] ?? ''
    expect(bodyRule).toMatch(new RegExp(
      String.raw`--dsh-chat-available-width:\s*var\(\s*--dsh-conversation-column-width,\s*`
      + String.raw`calc\(100cqi - var\(--dsh-conversation-rail-clearance, 0px\)\)\s*\);`,
    ))
    expect(bodyRule).toMatch(new RegExp(
      String.raw`--dsh-chat-content-width-resolved:\s*var\(--dsh-chat-user-width,\s*clamp\(\s*0px,\s*calc\(var\(--dsh-chat-available-width\) - `
      + String.raw`var\(--dsh-chat-column-gutter\)\),\s*920px\s*\)\s*\);`,
    ))
    expect(bodyRule).not.toMatch(/--dsh-chat-content-width:[^;]*--dsh-conversation-rail-clearance/)

    const dockedMatch = /\.body\[data-rail-docked\]\s*\{([^}]*)\}/.exec(conversationCss)
    expect(dockedMatch, 'missing .body[data-rail-docked] rule').not.toBeNull()
    const dockedRule = dockedMatch?.[1] ?? ''
    expect(dockedRule).toMatch(/--dsh-chat-column-gutter:\s*clamp\(32px,\s*calc\(var\(--dsh-chat-available-width\) \* 0\.06\),\s*64px\);/)
    expect(dockedRule).not.toContain('--dsh-conversation-rail-clearance')
  })
})
