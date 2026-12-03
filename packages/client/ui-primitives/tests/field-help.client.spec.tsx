// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { FieldHelp } from '../src/client/FieldHelp.tsx'

afterEach(cleanup)

it('defines linear anchor insets and wide vertical placements before the window fallback', () => {
  const css = readFileSync(resolve(import.meta.dirname, '../src/client/FieldHelp.module.css'), 'utf8')
  const panel = /\.helpPanel\s*\{([^}]*)\}/.exec(css)?.[1]
  expect(panel).toContain('top: calc(anchor(bottom) + 6px)')
  expect(panel).toContain('left: anchor(left)')
  expect(panel).toContain(
    'position-try-fallbacks: --dsh-field-help-above, --dsh-field-help-wide-below, --dsh-field-help-wide-above, --dsh-field-help-window',
  )
  expect(css).not.toMatch(/\b(?:min|max|clamp)\([^;]*anchor\(/)
  const below = /@position-try --dsh-field-help-wide-below\s*\{([^}]*)\}/.exec(css)?.[1]
  const above = /@position-try --dsh-field-help-wide-above\s*\{([^}]*)\}/.exec(css)?.[1]
  expect(below).toContain('top: calc(anchor(bottom) + 6px)')
  expect(above).toContain('bottom: calc(anchor(top) + 6px)')
  for (const placement of [below, above]) {
    expect(placement).toContain('left: 12px')
    expect(placement).toContain('right: 12px')
    expect(placement).toContain('justify-self: safe end')
  }
})

it('opens a named menu-material dialog on click and returns focus after close or Escape', () => {
  render(<FieldHelp title="Configuration" text="Changes apply on the next step." label="Help" closeLabel="Close" />)
  const trigger = screen.getByRole('button', { name: 'Help' })
  fireEvent.mouseEnter(trigger)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Configuration' })
  expect(document.activeElement).toBe(dialog)
  expect(within(dialog).getByText('Changes apply on the next step.')).toBeTruthy()
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  fireEvent.click(trigger)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('closes on outside pointer or Tab and toggles from the same trigger', () => {
  render(<><FieldHelp title="Configuration" text="Details" label="Help" closeLabel="Close" /><button>Outside</button></>)
  const trigger = screen.getByRole('button', { name: 'Help' })
  fireEvent.click(trigger)
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(trigger)
  fireEvent.keyDown(document, { key: 'Tab' })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(trigger)
  fireEvent.click(trigger)
  expect(screen.queryByRole('dialog')).toBeNull()
})
