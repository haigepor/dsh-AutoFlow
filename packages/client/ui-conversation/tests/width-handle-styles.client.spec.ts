import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const conversationCss = readFileSync(fileURLToPath(new URL(
  '../src/client/skeleton/ConversationRoot.module.css',
  import.meta.url,
)), 'utf8')

describe('conversation width styles', () => {
  it('leaves the reserved scrollbar gutter free of width handles', () => {
    expect(conversationCss).toMatch(/\.scrollBody\s*\{[^}]*scrollbar-gutter:\s*stable;/s)
    expect(conversationCss).not.toContain('.widthHandle')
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
      String.raw`--dsh-chat-content-width:\s*clamp\(\s*0px,\s*calc\(var\(--dsh-chat-available-width\) - `
      + String.raw`var\(--dsh-chat-column-gutter\)\),\s*920px\s*\);`,
    ))
    expect(bodyRule).not.toMatch(/--dsh-chat-content-width:[^;]*--dsh-conversation-rail-clearance/)

    const dockedMatch = /\.body\[data-rail-docked\]\s*\{([^}]*)\}/.exec(conversationCss)
    expect(dockedMatch, 'missing .body[data-rail-docked] rule').not.toBeNull()
    const dockedRule = dockedMatch?.[1] ?? ''
    expect(dockedRule).toMatch(/--dsh-chat-column-gutter:\s*clamp\(32px,\s*calc\(var\(--dsh-chat-available-width\) \* 0\.06\),\s*64px\);/)
    expect(dockedRule).not.toContain('--dsh-conversation-rail-clearance')
  })
})
