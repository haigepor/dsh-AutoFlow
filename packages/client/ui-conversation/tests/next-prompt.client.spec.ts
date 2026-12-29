// @vitest-environment jsdom
// The next-message guess: the registry that publishes it, its consumption on
// Tab, and the keyboard arbitration that leaves every other Tab alone.

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { NextPromptRegistry } from '../src/client/input/next-prompt.ts'
import { SessionInputShell } from '../src/client/input/facade.ts'

const SESSION = 'guessing-session' as SessionId

describe('NextPromptRegistry', () => {
  it('republishes only when the guess changes', () => {
    const registry = new NextPromptRegistry()
    const listener = vi.fn()
    const store = registry.storeFor(SESSION)
    store.subscribe(listener)

    registry.set(SESSION, { message: 'run the suite', turn: 3 })
    expect(store.getSnapshot()).toEqual({ message: 'run the suite', turn: 3 })
    expect(listener).toHaveBeenCalledTimes(1)

    // The same guess for the same turn publishes nothing.
    registry.set(SESSION, { message: 'run the suite', turn: 3 })
    expect(listener).toHaveBeenCalledTimes(1)

    // A later turn replaces it, even with identical wording.
    registry.set(SESSION, { message: 'run the suite', turn: 4 })
    expect(store.getSnapshot()).toEqual({ message: 'run the suite', turn: 4 })
    expect(listener).toHaveBeenCalledTimes(2)

    registry.set(SESSION, undefined)
    expect(store.getSnapshot()).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(3)

    // Clearing an absent guess publishes nothing.
    registry.set(SESSION, undefined)
    expect(listener).toHaveBeenCalledTimes(3)

    registry.forget(SESSION)
    expect(registry.storeFor(SESSION).getSnapshot()).toBeUndefined()
  })

  it('reads the guess without expiring it before the turn clears', () => {
    const registry = new NextPromptRegistry()
    expect(registry.take(SESSION)).toBeNull()
    registry.set(SESSION, { message: 'continue with the migration', turn: 7 })
    expect(registry.take(SESSION)).toBe('continue with the migration')
    expect(registry.storeFor(SESSION).getSnapshot()).toEqual({ message: 'continue with the migration', turn: 7 })
    expect(registry.take(SESSION)).toBe('continue with the migration')
    registry.set(SESSION, undefined)
    expect(registry.take(SESSION)).toBeNull()
  })
})

describe('the empty-box Tab gesture', () => {
  function shell(takeNextPrompt: () => string | null): SessionInputShell {
    const created = new SessionInputShell({
      actx: new Context(),
      defaultSink: vi.fn(),
      takeNextPrompt,
      commandAttachments: {
        serialize: () => Promise.resolve([]), release: () => {}, unsupportedNotice: token => token,
      },
    })
    onTestFinished(() => { created.dispose() })
    return created
  }

  it('types the guess as draft text, passes Tab while non-empty, and restores the guess if the draft is cleared', () => {
    const registry = new NextPromptRegistry()
    const composer = shell(() => registry.take(SESSION))
    registry.set(SESSION, { message: 'run the suite', turn: 2 })

    expect(composer.arbitrate('tab', false)).toBe('consumed')
    expect(composer.snapshot.draft).toBe('run the suite')
    // While the draft is non-empty, Tab passes through.
    expect(composer.arbitrate('tab', false)).toBe('pass')

    // Clearing the draft (e.g. Ctrl+A -> Delete) keeps the current turn's guess available for Tab again.
    composer.setDraft('')
    expect(composer.snapshot.draft).toBe('')
    expect(registry.storeFor(SESSION).getSnapshot()).toEqual({ message: 'run the suite', turn: 2 })
    expect(composer.arbitrate('tab', false)).toBe('consumed')
    expect(composer.snapshot.draft).toBe('run the suite')
  })

  it('passes Tab while composing and while no guess exists', () => {
    const composer = shell(() => null)
    expect(composer.arbitrate('tab', false)).toBe('pass')
    // A Shift+Tab (menu exit) is never the take gesture.
    expect(composer.arbitrate('tabBack', false)).toBe('pass')
  })

  it('ignores IME composition so the input method keeps its key', () => {
    const registry = new NextPromptRegistry()
    const composer = shell(() => registry.take(SESSION))
    registry.set(SESSION, { message: 'run the suite', turn: 2 })
    expect(composer.arbitrate('tab', true)).toBe('pass')
    expect(composer.snapshot.draft).toBe('')
  })
})
