// @vitest-environment jsdom
/** Model-logo inference and the automatic-capability fallback used by the model editors. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { applyModelInference, inferModelIcon, inferModelInputModalities } from '../src/client/model-icons.ts'
import { ModelBrandIcon } from '../src/client/ModelBrandIcon.tsx'
import { ModelIconPicker } from '../src/client/ModelIconPicker.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

describe('model icon inference', () => {
  it('maps vendor families and keeps unknown models neutral', () => {
    expect(inferModelIcon('claude-sonnet-5-5')).toBe('anthropic')
    expect(inferModelIcon('openai/gpt-6.2-sol')).toBe('openai')
    expect(inferModelIcon('deepseek-v4.1-flash')).toBe('deepseek')
    expect(inferModelIcon('gemini-3-pro')).toBe('google')
    expect(inferModelIcon('kimi-k2')).toBe('kimi-coding')
    expect(inferModelIcon('vendor/qwen3-max')).toBe('qwen-token-plan')
    expect(inferModelIcon('some-private-model')).toBeUndefined()
  })

  it('falls back to the display name only when the id has no family', () => {
    expect(inferModelIcon('', 'Claude Opus 5.5')).toBe('anthropic')
    expect(inferModelIcon('private', 'GLM-5')).toBe('zhipu')
  })

  it('infers image input for vision families and leaves other models alone', () => {
    expect(inferModelInputModalities('claude-opus-5-5')).toEqual(['text', 'image'])
    expect(inferModelInputModalities('deepseek-v4.1-flash')).toEqual(['text', 'image'])
    expect(inferModelInputModalities('my-vl-model')).toEqual(['text', 'image'])
    expect(inferModelInputModalities('deepseek-reasoner')).toBeUndefined()
    expect(inferModelInputModalities('', '')).toBeUndefined()
  })

  it('patches only missing values and preserves explicit choices', () => {
    const inferred = applyModelInference({ id: 'claude-sonnet-5-5' }, 'input', 'claude-sonnet-5-5')
    expect(inferred).toMatchObject({ icon: 'anthropic', input: ['text', 'image'] })

    const explicit = applyModelInference({ icon: 'magpie', input: ['text'] }, 'input', 'claude-sonnet-5-5')
    expect(explicit).toEqual({ icon: 'magpie', input: ['text'] })

    expect(applyModelInference({ id: 'private' }, 'input', 'private')).toEqual({ id: 'private' })
  })
})

describe('ModelBrandIcon', () => {
  it('prefers an explicit icon over the id family', () => {
    const view = render(<ModelBrandIcon model={{ id: 'claude-sonnet-5-5', icon: 'deepseek' }} size={16} />)
    expect(view.container.querySelector('img, span')).toBeTruthy()
    expect(view.container.querySelector('[data-icon]')).toBeNull()
  })

  it('renders the neutral glyph for an unknown family', () => {
    const view = render(<ModelBrandIcon model={{ id: 'private-model' }} size={16} />)
    const glyph = view.container.querySelector('[data-icon]')
    expect(glyph?.getAttribute('data-icon')).toContain('data-outline')
  })
})

describe('ModelIconPicker', () => {
  it('shows the automatic match and writes a manual provider icon', async () => {
    const changes: Array<Record<string, unknown>> = []
    render(<ModelIconPicker model={{ id: 'claude-sonnet-5-5' }} disabled={false} t={key => en[key]}
      onChange={(model) => { changes.push(model) }} />)
    expect(screen.getAllByText(en.modelIconAuto).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.modelIconAuto) }))
    const option = await screen.findByRole('menuitem', { name: 'DeepSeek' })
    fireEvent.click(option)
    await waitFor(() => { expect(changes).toHaveLength(1) })
    expect(changes[0]).toMatchObject({ id: 'claude-sonnet-5-5', icon: 'deepseek' })
  })

  it('clears a manual icon back to automatic', async () => {
    const changes: Array<Record<string, unknown>> = []
    render(<ModelIconPicker model={{ id: 'claude-sonnet-5-5', icon: 'deepseek' }} disabled={false}
      t={key => en[key]} onChange={(model) => { changes.push(model) }} />)
    expect(screen.getAllByText('DeepSeek').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }))
    const automatic = await screen.findByRole('menuitem', { name: en.modelIconAuto })
    fireEvent.click(automatic)
    await waitFor(() => { expect(changes).toHaveLength(1) })
    expect(changes[0]).not.toHaveProperty('icon')
  })
})
