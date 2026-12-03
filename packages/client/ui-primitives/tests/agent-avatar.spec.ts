import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { manifest } from '@humation/assets-humation-1/embedded'
import { agentAvatarArtwork, scopedAvatarSvg } from '../src/client/agent-avatar.ts'

describe('agent avatar artwork', () => {
  it('stops both the busy rotation and morph transition for reduced motion', () => {
    const css = readFileSync(fileURLToPath(new URL('../src/client/AgentAvatar.module.css', import.meta.url)), 'utf8')
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none;[\s\S]*transition: none;/u)
    expect(css).toContain('transition-duration: 1.4s')
  })

  it('keeps the same identity stable and selects complete official parts', () => {
    const first = agentAvatarArtwork('stable-worker-7')
    expect(agentAvatarArtwork('stable-worker-7')).toEqual(first)
    expect(first.selections).toEqual([
      'hm1-p-000033', 'hm1-p-000032', 'hm1-p-000014', 'hm1-p-000082', 'hm1-p-000056',
    ])
    expect(first.selections).toHaveLength(5)
    expect(first.selections.every(id => manifest.parts.some(part => part.id === id))).toBe(true)
    expect(first.body).toContain('translate(0 51)')
    expect(first.head).toContain('translate(0 -0.5)')
    expect(first.body + first.head).not.toContain('<svg')
    expect(first.plate.match(/[ML]/gu)).toHaveLength(120)
    expect(first.burst.match(/[ML]/gu)).toHaveLength(120)
    expect(first.plate).not.toBe(first.burst)
  })

  it('combines many heads, bodies, bottoms and accessories from the official package', () => {
    const samples = Array.from({ length: 128 }, (_, index) => agentAvatarArtwork(`worker-${index}`))
    const coverage = manifest.selectionSlots.map((slot, index) => ({
      slot: slot.id, count: new Set(samples.map(sample => sample.selections[index])).size,
    }))
    expect(coverage.find(slot => slot.slot === 'head')?.count).toBeGreaterThan(12)
    expect(coverage.find(slot => slot.slot === 'body')?.count).toBe(8)
    expect(coverage.find(slot => slot.slot === 'bottom')?.count).toBe(8)
    expect(coverage.find(slot => slot.slot === 'item')?.count).toBeGreaterThan(25)
    expect(coverage.find(slot => slot.slot === 'glasses')?.count).toBe(3)
  })

  it('varies identities without reading random or time sources', () => {
    const portraits = Array.from({ length: 20 }, (_, index) => agentAvatarArtwork(`worker-${index}`))
    expect(new Set(portraits.map(item => item.selections.join(' '))).size).toBeGreaterThan(15)
    expect(new Set(portraits.map(item => item.background)).size).toBeGreaterThan(3)
  })

  it('prefixes fragment ids and their exact references together', () => {
    expect(scopedAvatarSvg('<defs><clipPath id="clip" /></defs><g clip-path="url(#clip)"><use href="#clip" /></g>', 'worker'))
      .toBe('<defs><clipPath id="worker-clip" /></defs><g clip-path="url(#worker-clip)"><use href="#worker-clip" /></g>')
    expect(scopedAvatarSvg('<path d="M0 0Z" />', 'worker')).toBe('<path d="M0 0Z" />')
  })

  it('keeps local references scoped in every official artwork layer', () => {
    for (const part of manifest.parts) {
      for (const layer of part.layers) {
        if (layer.svg === undefined) throw new Error(`Missing embedded artwork: ${part.id}`)
        const scoped = scopedAvatarSvg(layer.svg, 'mounted')
        for (const match of layer.svg.matchAll(/\bid="([^"]+)"/gu)) {
          expect(scoped).toContain(`id="mounted-${match[1]}"`)
          expect(scoped).not.toContain(`url(#${match[1]})`)
          expect(scoped).not.toContain(`href="#${match[1]}"`)
        }
      }
    }
  })
})
