// @vitest-environment jsdom
// The guess takes the placeholder's place in the empty composer and names the
// key that types it; the history hint yields the row to it.

import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { createRef } from 'react'
import { DraftEditor } from '../src/client/input/editor/DraftEditor.tsx'

/** Class-name faces the bar injects; the assertions read structure, not styling. */
const CLASS_NAMES: Readonly<Record<string, string>> = {
  scroll: 'scroll',
  grow: 'grow',
  input: 'input',
  inputDisabled: 'inputDisabled',
  placeholder: 'placeholder',
  placeholderWithHint: 'placeholderWithHint',
  historyHint: 'historyHint',
  suggestionText: 'suggestionText',
  suggestionKey: 'suggestionKey',
}

function editor(over: { suggestion?: string; historyHint?: string } = {}) {
  return render(
    <DraftEditor
      classNames={CLASS_NAMES}
      editor={null}
      scrollRef={createRef<HTMLDivElement>()}
      editable
      editorDisabled={false}
      phase='plain'
      placeholderText='发消息或创建任务'
      placeholderSessionId={undefined}
      renderSlot={(_name, _owner, options) => options?.fallback}
      renderSlotChain={(_name, _owner, options) => options?.fallback ?? null}
      ariaLabel='发消息或创建任务'
      workspaceTrigger={false}
      workspacePickerOpen={false}
      onWorkspaceKeyDown={() => {}}
      hint={null}
      historyHint={over.historyHint ?? null}
      suggestion={over.suggestion ?? null}
      suggestionKey='Tab'
      showPlaceholder
    />,
  )
}

describe('the composer placeholder row', () => {
  it('shows the placeholder copy while no guess exists', () => {
    const view = editor()
    const row = view.container.querySelector('[data-composer-placeholder]')
    expect(row?.textContent).toBe('发消息或创建任务')
    expect(row?.querySelector('kbd')).toBeNull()
  })

  it('shows the guess with the key that takes it', () => {
    const view = editor({ suggestion: 'run the suite' })
    const row = view.container.querySelector('[data-composer-placeholder]')
    expect(row?.textContent).toBe('run the suiteTab')
    expect(row?.querySelector('kbd')?.textContent).toBe('Tab')
    // The placeholder copy steps aside for the guess.
    expect(row?.textContent).not.toContain('发消息或创建任务')
  })

  it('gives the row to the guess instead of the history hint', () => {
    const view = editor({ suggestion: 'run the suite', historyHint: '↑↓ 翻历史' })
    const row = view.container.querySelector('[data-composer-placeholder]')
    expect(row?.textContent).toBe('run the suiteTab')
    expect(row?.textContent).not.toContain('翻历史')
  })

  it('keeps the history hint beside the placeholder when nothing is guessed', () => {
    const view = editor({ historyHint: '↑↓ 翻历史' })
    const row = view.container.querySelector('[data-composer-placeholder]')
    expect(row?.textContent).toBe('发消息或创建任务↑↓ 翻历史')
    expect(row?.className).toContain('placeholderWithHint')
  })
})
