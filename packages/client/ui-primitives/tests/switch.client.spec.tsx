// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'

afterEach(cleanup)

describe('Switch', () => {
  it('exposes its state and its caller-owned name to assistive technology', () => {
    render(<Switch checked label="Subagent model selection" onChange={() => {}} />)
    const control = screen.getByRole('switch', { name: 'Subagent model selection' })
    expect(control.getAttribute('aria-checked')).toBe('true')
  })

  it('reports the state the click asks for, not the state it has', () => {
    const onChange = vi.fn()
    const { rerender } = render(<Switch checked={false} label="Toggle" onChange={onChange} />)
    fireEvent.click(screen.getByRole('switch'))
    expect(onChange).toHaveBeenCalledWith(true)

    onChange.mockClear()
    rerender(<Switch checked label="Toggle" onChange={onChange} />)
    fireEvent.click(screen.getByRole('switch'))
    expect(onChange).toHaveBeenCalledWith(false)
  })

  it('keeps progress on the activated switch while its group saves', () => {
    vi.useFakeTimers()
    try {
      const group = (busy: boolean) => <>
        <Switch checked={false} saving={busy} label="First" onChange={() => {}} />
        <Switch checked saving={busy} label="Second" onChange={() => {}} />
      </>
      const view = render(group(false))
      const first = screen.getByRole('switch', { name: 'First' })
      fireEvent.click(first)
      expect(first.dataset.loading).toBe('true')
      view.rerender(group(true))
      act(() => { vi.advanceTimersByTime(1000) })
      expect(first.dataset.loading).toBe('true')
      expect(screen.getByRole('switch', { name: 'Second' }).dataset.loading).toBe('false')
      view.rerender(group(false))
      act(() => { vi.advanceTimersByTime(1000) })
      expect(first.dataset.loading).toBe('false')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stays silent while disabled', () => {
    const onChange = vi.fn()
    render(<Switch checked={false} disabled label="Toggle" onChange={onChange} />)
    const control = screen.getByRole('switch')
    expect((control as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(control)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows the shared progress indicator and refuses another click while saving', () => {
    const onChange = vi.fn()
    render(<Switch checked={false} loading label="Toggle" onChange={onChange} />)
    const control = screen.getByRole('switch')
    expect(control.getAttribute('aria-busy')).toBe('true')
    expect(control.querySelector('svg[data-state="ongoing"]')).not.toBeNull()
    expect((control as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(control)
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([true, false])('returns from progress to the owner-confirmed %s state', (checked) => {
    const onChange = vi.fn()
    const { rerender } = render(<Switch checked={checked} loading label="Toggle" onChange={onChange} />)
    const control = screen.getByRole('switch', { name: 'Toggle' })
    expect(control.getAttribute('aria-checked')).toBe(String(checked))
    expect(control.querySelector('[data-state="ongoing"]')).not.toBeNull()
    rerender(<Switch checked={checked} label="Toggle" onChange={onChange} />)
    expect(control.getAttribute('aria-busy')).toBe('false')
    expect(control.querySelector('[data-state="ongoing"]')).toBeNull()
    expect(control).toHaveProperty('disabled', false)
    fireEvent.click(control)
    expect(onChange).toHaveBeenCalledExactlyOnceWith(!checked)
  })

  it('carries a lock reason as the hover title when the owner names one', () => {
    render(<Switch checked={false} disabled label="Toggle" title="Managed by policy" onChange={() => {}} />)
    expect(screen.getByRole('switch').getAttribute('title')).toBe('Managed by policy')
  })

  it('never submits a surrounding form', () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => { event.preventDefault() })
    render(<form onSubmit={onSubmit}><Switch checked={false} label="Toggle" onChange={() => {}} /></form>)
    fireEvent.click(screen.getByRole('switch'))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('takes focus on mount and names its description when the caller asks', () => {
    render(<><Switch checked={false} autoFocus describedBy="why" label="Toggle" onChange={() => {}} /><p id="why">Reason</p></>)
    const control = screen.getByRole('switch', { description: 'Reason' })
    expect(document.activeElement).toBe(control)
  })

  it('keeps a caller class alongside its own so a render site can place it', () => {
    render(<Switch checked={false} className="placed" label="Toggle" onChange={() => {}} />)
    const control = screen.getByRole('switch')
    expect(control.classList.contains('placed')).toBe(true)
    expect(control.classList.length).toBeGreaterThan(1)
  })
})
