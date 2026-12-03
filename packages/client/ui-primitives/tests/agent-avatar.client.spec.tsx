// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentAvatar } from '../src/client/AgentAvatar.tsx'

afterEach(cleanup)

describe('AgentAvatar', () => {
  it('changes only activity decoration while keeping the same face and clip identity', () => {
    const { container, rerender } = render(<AgentAvatar seed="same-agent" size={30} />)
    const avatar = container.querySelector('[data-agent-avatar]')
    const parts = avatar?.getAttribute('data-avatar-parts')
    const clip = container.querySelector('clipPath')?.id
    expect(avatar?.getAttribute('aria-hidden')).toBe('true')
    expect(avatar?.getAttribute('data-busy')).toBeNull()
    rerender(<AgentAvatar seed="same-agent" size={30} busy />)
    expect(avatar?.getAttribute('data-avatar-parts')).toBe(parts)
    expect(container.querySelector('clipPath')?.id).toBe(clip)
    expect(avatar?.getAttribute('data-busy')).toBe('true')
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('30')
    rerender(<AgentAvatar seed="same-agent" />)
    expect(avatar?.getAttribute('data-busy')).toBeNull()
  })

  it('isolates all SVG references when the same agent appears twice', () => {
    const { container } = render(<><AgentAvatar seed="worker-2" /><AgentAvatar seed="worker-2" busy /></>)
    const portraits = container.querySelectorAll('[data-agent-avatar]')
    expect(portraits[0]?.getAttribute('data-avatar-parts')).toBe(portraits[1]?.getAttribute('data-avatar-parts'))
    const ids = [...container.querySelectorAll('[id]')].map(element => element.id)
    expect(ids.length).toBeGreaterThan(4)
    expect(new Set(ids).size).toBe(ids.length)
    for (const element of container.querySelectorAll('svg *')) {
      for (const attribute of element.attributes) {
        const reference = attribute.value.match(/^url\(#(.+)\)$/u)
        if (reference !== null) expect(ids).toContain(reference[1])
      }
    }
  })

  it('supports fixed rounded-square recipes with custom palette variables', () => {
    const { container } = render(
      <AgentAvatar
        seed="standard"
        size={48}
        recipe={{
          selections: {
            head: 'side-swept-lob',
            body: 'shirt',
            bottom: 'wide-pants',
            glasses: 'round',
            item: 'halo',
          },
          colors: { hair: '2E344E', skin: 'F8E6D0', clothes: '6B74B8', bottom: '3A4166', stroke: '1E1E1C' },
          background: 'DFE5F5',
          plate: 'rounded-square',
        }}
      />,
    )
    const avatar = container.querySelector<HTMLElement>('[data-agent-avatar="standard"]')
    expect(avatar?.style.getPropertyValue('--hm-bottom')).toBe('#3A4166')
    expect(avatar?.style.getPropertyValue('--hm-stroke')).toBe('#1E1E1C')
    expect(container.querySelectorAll('clipPath rect')).toHaveLength(0)
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('48')
    expect(() => render(
      <AgentAvatar
        seed="bad"
        recipe={{
          selections: { head: 'missing-head', body: 'shirt', bottom: 'wide-pants', glasses: 'round', item: 'halo' },
          colors: { hair: '2E344E', skin: 'F8E6D0', clothes: '6B74B8', bottom: '3A4166', stroke: '1E1E1C' },
          background: 'DFE5F5',
          plate: 'rounded-square',
        }}
      />,
    )).toThrow('Unknown Humation part')
  })
})
