// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { GlideHighlight } from '../src/client/GlideHighlight.tsx'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(bridgeGaps = false) {
  const view = render(<nav>
    <GlideHighlight className="highlight" rowSelector="button" bridgeGaps={bridgeGaps} />
    <button>Appearance</button><h2>Models and agents</h2><button>Models</button>
  </nav>)
  const nav = screen.getByRole('navigation')
  const rows = [screen.getByRole('button', { name: 'Appearance' }), screen.getByRole('button', { name: 'Models' })] as const
  for (const [element, top, height] of [[nav, 0, 240], [rows[0], 100, 32], [rows[1], 200, 32]] as const) {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 240, height))
  }
  const layer = view.container.querySelector<HTMLElement>('.highlight')!
  const move = (element: HTMLElement, y: number) => {
    fireEvent(element, new MouseEvent('pointermove', { bubbles: true, clientY: y }))
  }
  return { nav, rows, layer, move, heading: screen.getByRole('heading') }
}

it('bridges a category gap in both directions without hiding or selecting a row', () => {
  const { nav, rows, layer, heading, move } = mount(true)
  fireEvent.pointerOver(rows[0])
  move(heading, 180)
  expect(layer.style.top).toBe('200px')
  expect(layer.style.opacity).toBe('1')
  expect(nav.dataset.glideActive).toBe('true')
  expect(document.activeElement).not.toBe(rows[1])
  move(heading, 145)
  expect(layer.style.top).toBe('100px')
})

it('keeps gap bridging opt-in and starts only after entering a row', () => {
  const { rows, layer, heading, move } = mount()
  move(heading, 180)
  expect(layer.style.opacity).not.toBe('1')
  fireEvent.pointerOver(rows[0])
  move(heading, 180)
  expect(layer.style.top).toBe('100px')
})

it('restores keyboard focus on pointer leave and resets pointer tracking on scroll', () => {
  const { nav, rows, layer, heading, move } = mount(true)
  rows[0].focus()
  fireEvent.pointerOver(rows[1])
  fireEvent.pointerLeave(nav)
  expect(layer.style.top).toBe('100px')
  fireEvent.pointerOver(rows[1])
  fireEvent.scroll(nav)
  move(heading, 180)
  expect(layer.style.top).toBe('100px')
})

it('clears pointer highlight when entering clearOnSelector without dropping keyboard focus', () => {
  const view = render(<div>
    <GlideHighlight className="highlight" rowSelector="[data-nav-row]" clearOnSelector="[data-other-region]" />
    <button data-nav-row>New</button>
    <span data-neutral>Gap</span>
    <div data-other-region><span>Workspace</span></div>
  </div>)
  const container = view.container.firstElementChild as HTMLElement
  const navBtn = screen.getByRole('button', { name: 'New' })
  const neutral = view.container.querySelector('[data-neutral]')!
  const workspace = view.container.querySelector('[data-other-region] span')!
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 240))
  vi.spyOn(navBtn, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 10, 240, 32))
  const layer = view.container.querySelector<HTMLElement>('.highlight')!
  fireEvent.pointerOver(navBtn)
  expect(layer.style.opacity).toBe('1')
  fireEvent.pointerOver(neutral)
  expect(layer.style.opacity).toBe('1')
  fireEvent.pointerOver(workspace)
  expect(layer.style.opacity).toBe('0')
  expect(container.dataset.glideActive).toBeUndefined()

  navBtn.focus()
  fireEvent.focusIn(navBtn)
  fireEvent.pointerOver(navBtn)
  fireEvent.pointerOver(workspace)
  expect(layer.style.opacity).toBe('1')
  expect(container.dataset.glideActive).toBe('true')
})

it('insets border widths when row background-clip is padding-box and clears only related scrolls', () => {
  const view = render(<div>
    <div data-scroller>
      <div data-list>
        <GlideHighlight className="highlight" rowSelector="button" />
        <button style={{ backgroundClip: 'padding-box', borderLeft: '3px solid transparent', borderRight: '3px solid transparent' }}>Row</button>
      </div>
    </div>
    <div data-sibling>Other</div>
  </div>)
  const scroller = view.container.querySelector<HTMLElement>('[data-scroller]')!
  const sibling = view.container.querySelector<HTMLElement>('[data-sibling]')!
  const list = view.container.querySelector<HTMLElement>('[data-list]')!
  const row = screen.getByRole('button', { name: 'Row' })
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 120))
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 8, 240, 32))
  const layer = view.container.querySelector<HTMLElement>('.highlight')!

  fireEvent.pointerOver(row)
  expect(layer.style.left).toBe('3px')
  expect(layer.style.width).toBe('234px')
  expect(layer.style.opacity).toBe('1')

  fireEvent.scroll(sibling)
  expect(layer.style.opacity).toBe('1')

  fireEvent.scroll(scroller)
  expect(layer.style.opacity).toBe('0')
})

it('ignores inner-row scrolling such as title marquees while still clearing on descendant row-list scrolls', () => {
  const view = render(
    <div data-container>
      <GlideHighlight className="highlight" rowSelector="[data-row]" />
      <div data-inner-scroller>
        <div data-row>
          <span data-marquee-title>Very long session title</span>
        </div>
      </div>
    </div>,
  )
  const container = view.container.querySelector<HTMLElement>('[data-container]')!
  const innerScroller = view.container.querySelector<HTMLElement>('[data-inner-scroller]')!
  const row = view.container.querySelector<HTMLElement>('[data-row]')!
  const title = view.container.querySelector<HTMLElement>('[data-marquee-title]')!
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 120))
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 12, 240, 32))
  const layer = view.container.querySelector<HTMLElement>('.highlight')!

  fireEvent.pointerOver(row)
  expect(layer.style.opacity).toBe('1')
  expect(container.dataset.glideActive).toBe('true')

  // Horizontal marquee scroll inside a row must not hide or break the active glide highlight.
  fireEvent.scroll(title)
  expect(layer.style.opacity).toBe('1')
  expect(container.dataset.glideActive).toBe('true')

  // Scrolling an inner scrollport that wraps rows still clears pointer tracking.
  fireEvent.scroll(innerScroller)
  expect(layer.style.opacity).toBe('0')
  expect(container.dataset.glideActive).toBeUndefined()
})

it('does not pin focusRow on pointer clicks and resets placement after hiding', () => {
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0)
    return 1
  })
  const { nav, rows, layer } = mount()
  try {
    fireEvent.pointerOver(rows[0])
    expect(layer.dataset.glidePlaced).toBe('true')

    fireEvent.pointerDown(rows[0])
    rows[0].focus()
    fireEvent.focusIn(rows[0])
    fireEvent.pointerLeave(nav)
    expect(layer.style.opacity).toBe('0')
    expect(nav.dataset.glideActive).toBeUndefined()
    expect(layer.dataset.glidePlaced).toBeUndefined()

    // Re-entering on another row places it cleanly and resumes gliding.
    fireEvent.pointerMove(rows[1])
    expect(layer.style.top).toBe('200px')
    expect(layer.style.opacity).toBe('1')
    expect(layer.dataset.glidePlaced).toBe('true')
  } finally {
    // Restore keyboard modality for any subsequent test in the same worker.
    fireEvent.keyDown(window, { key: 'Tab' })
    raf.mockRestore()
  }
})
