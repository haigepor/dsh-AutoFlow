// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { bindSnapshotSelector, RemoteError, responsiveHooks, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { TeamProjection } from '@deepseek-ai/dsh-agent-team/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComponentProps } from 'react'
import type { OwnerOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelDirectoryState } from '../src/client/directory.ts'
import { ModelSelect as ModelSelectSlot } from '../src/client/ModelSelect.tsx'
import { en, zh } from '../src/client/locales.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'

/** The renderer's portal into this test document, as a mounted Slot receives it. */
const Portal = createDocumentPortal(document)

function ModelSelect({ team, ...props }: Omit<ComponentProps<typeof ModelSelectSlot>, 'useProjection' | keyof ReturnType<typeof favoriteProps>>
  & Partial<ReturnType<typeof favoriteProps>> & { team?: boolean }) {
  const projection: TeamProjection | undefined = team === undefined ? undefined : { enabled: team, tasks: [] }
  const useProjection = (_key: 'agentTeam', select?: (value: TeamProjection | undefined) => unknown) =>
    select === undefined ? projection : select(projection)
  return <ModelSelectSlot {...favoriteProps()} {...props} useProjection={useProjection} />
}

// The seat's key domain is model ∪ common; the stub mirrors the real lookup
// chain: package dictionary, then common vocabulary, then the key.
const t: ComponentProps<typeof ModelSelect>['t'] = (key, params) => {
  const template = (zh as Record<string, string>)[key]
    ?? (commonZh as Record<string, string>)[key]
    ?? key
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}

const renderLabel: ComponentProps<typeof ModelSelect>['renderSlot'] = (name, owner, options) => {
  if (name === 'conversation.input.model.teamIcon' && 'size' in owner && typeof owner.size === 'number') {
    return <svg data-icon="dsw-icon-agents-outline-regular" width={owner.size} height={owner.size} />
  }
  return options?.fallback ?? null
}

const resolveText: ComponentProps<typeof ModelSelect>['resolveText'] = text => typeof text === 'string' ? text : text.en

const reasoning = {
  efforts: [
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High' },
    { id: 'max', name: 'Max', description: 'Largest budget' },
  ],
  defaultEffort: 'high',
}

function state(overrides: Partial<ModelDirectoryState> = {}): ModelDirectoryState {
  return {
    current: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
    routable: true,
    groups: [{
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [{
        id: 'deepseek-v4-flash',
        name: 'DeepSeek-V4-Flash',
        description: 'Fast catalog description',
        reasoning,
      }],
    }],
    failures: [],
    status: 'ready',
    pending: null,
    error: null,
    ...overrides,
  }
}

function modelGroups(count: number): ModelDirectoryState['groups'] {
  const group = state().groups[0]!
  return [{ ...group, models: [
    ...group.models,
    ...Array.from({ length: Math.max(0, count - 1) }, (_, index) => ({
      id: `model-${index + 2}`, name: `Model ${index + 2}`,
    })),
  ].slice(0, count) }]
}

const scrollIntoView = vi.fn()
beforeEach(() => {
  scrollIntoView.mockClear()
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView })
  onTestFinished(() => {
    if (descriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    else Object.defineProperty(Element.prototype, 'scrollIntoView', descriptor)
  })
})

afterEach(cleanup)

function favoriteProps() {
  const favorites = createSnapshotStore<unknown>([])
  return { useModelFavorites: bindSnapshotSelector(favorites), saveFavorites: (ids: string[]) => { favorites.set(ids) } }
}

function models() {
  return within(screen.getByRole('radiogroup', { name: zh['menu.model'] }))
}

describe('ModelSelect label slot', () => {
  it('distinguishes identical model names and ids by provider across all placements and restores labels on unload', async () => {
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const sessionId = brandString<SessionId>('model-label')
    await runtime.sessions.add({ id: sessionId })
    const session = runtime.sessions.retainFor(runtime.ctx, sessionId)
    const groups = ['trusted', 'external'].map(id => ({
      id, name: `${id} gateway`, models: [{ id: 'same-model', name: 'Same model' }],
    }))
    const directory = createSnapshotStore(state({ groups, current: { provider: 'trusted', model: 'same-model' } }))
    const select = vi.fn(async (selection: ModelSelection) => {
      directory.update((snapshot) => { snapshot.current = selection })
      return { ok: true as const, value: undefined }
    })
    await runtime.root.declare({
      'conversation.input.model.label': { kind: 'single', scope: 'session', inline: true },
      'conversation.input.model.icon': { kind: 'single', scope: 'session', inline: true },
      'conversation.input.model.manage': { kind: 'single', scope: 'session' },
      'conversation.input.model.permission': { kind: 'single', scope: 'session' },
      'conversation.input.model.options': { kind: 'list', scope: 'session' },
    }, ({ renderSlot, SessionProvider }) => <SessionProvider session={session}>
      <ModelSelect {...favoriteProps()} {...responsiveHooks()} locked={false} available directory={directory} load={vi.fn()}
        resolveText={resolveText} select={select} t={t} renderSlot={renderSlot} />
    </SessionProvider>)
    runtime.renderRoot()
    const trigger = screen.getByRole('button', { name: '选择模型，当前 Same model' })
    expect(trigger.textContent).toBe('Same model')
    const plugin = await runtime.mount({ inject: ['slots'], apply(ctx) {
      ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
        name: 'conversation.input.model.label',
      }, ({ provider, model, placement, selected }) => <span
        data-testid={`${placement}-${provider.id}`}
        data-selected={selected}
        title={provider.name}
      >{provider.id}: {model.name}</span>))
    } })
    expect(screen.getByTestId('trigger-trusted').textContent).toBe('trusted: Same model')
    expect(screen.getByTestId('trigger-trusted').title).toBe('trusted gateway')
    expect(trigger.querySelector('div')).toBeNull()
    fireEvent.click(trigger)
    expect(screen.getByTestId('menu-trusted').textContent).toBe('trusted: Same model')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'same' } })
    expect(screen.getByTestId('option-trusted').getAttribute('data-selected')).toBe('true')
    expect(screen.getByTestId('option-external').getAttribute('data-selected')).toBe('false')
    const external = screen.getByRole('radio', { name: /external: Same model/ })
    expect(external.querySelector('[data-provider-id="external"][data-model-id="same-model"]')).toBeTruthy()
    expect(external.querySelector('div')).toBeNull()
    fireEvent.click(external)
    await waitFor(() => { expect(screen.getByTestId('trigger-external')).toBeTruthy() })
    expect(select).toHaveBeenCalledWith({ provider: 'external', model: 'same-model' })
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    expect(document.activeElement).toBe(trigger)
    await act(async () => { await plugin.dispose() })
    expect(runtime.slots.entries('conversation.input.model.label')).toHaveLength(0)
    expect(trigger.textContent).toBe('Same model')
    expect(trigger.querySelector('[data-provider-id="external"][data-model-id="same-model"]')).toBeTruthy()
    fireEvent.click(trigger)
    expect(models().getByRole('radio').textContent).toBe('Same model')
  })

  it('keeps cached choices in place without a refresh notice while loading', () => {
    const directory = createSnapshotStore(state({ status: 'loading' }))
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} locked={false} available directory={directory} load={vi.fn()}
      resolveText={resolveText} select={vi.fn()} t={t} renderSlot={renderLabel} />)
    fireEvent.click(screen.getByRole('button', { name: /选择模型，当前/ }))
    expect(screen.queryByText('正在刷新模型列表…')).toBeNull()
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true')
  })

  it('does not decorate loading or missing selections with a stale provider', () => {
    const directory = createSnapshotStore(state({ groups: [], status: 'loading' }))
    const renderSlot = vi.fn(() => null)
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} locked={false} available directory={directory} load={vi.fn()}
      resolveText={resolveText} select={vi.fn()} t={t} renderSlot={renderSlot} />)
    expect(renderSlot).not.toHaveBeenCalled()
    expect(document.querySelector('[data-provider-id]')).toBeNull()
    act(() => { directory.set(state({ groups: [] })) })
    expect(screen.getByRole('button', { name: '请选择模型' })).toBeTruthy()
    expect(renderSlot).not.toHaveBeenCalled()
  })
})

describe('ModelSelect catalog badges', () => {
  const BADGE = { text: { en: 'New', zh: '新' }, tone: 'info' } as const
  const badged = () => state({
    current: { provider: 'deepseek-official', model: 'deepseek-flash' },
    groups: [{
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', badge: BADGE },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' },
      ],
    }],
  })
  const chinese: ComponentProps<typeof ModelSelect>['resolveText'] = text => typeof text === 'string' ? text : text.zh ?? text.en

  it('places the badge before the trigger name and after names in the menus', () => {
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
      renderSlot={renderLabel} locked={false} available directory={createSnapshotStore(badged())}
      load={vi.fn()} resolveText={chinese} select={vi.fn()} t={t} />)
    const trigger = screen.getByRole('button', { name: '选择模型，当前 DeepSeek-V4.1-Flash' })
    expect(trigger.textContent).toBe('新 DeepSeek-V4.1-Flash')
    expect(screen.getByText('新').getAttribute('data-tone')).toBe('info')
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog').textContent).toContain('DeepSeek-V4.1-Flash 新')
    expect(models().getAllByRole('radio').map(row => row.textContent)).toEqual(['DeepSeek-V4.1-Flash 新', 'DeepSeek-V4-Pro'])
  })

  it('hands the badge to a label contribution, which replaces the default rendering', async () => {
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const sessionId = brandString<SessionId>('model-badge')
    await runtime.sessions.add({ id: sessionId })
    const session = runtime.sessions.retainFor(runtime.ctx, sessionId)
    await runtime.root.declare({
      'conversation.input.model.label': { kind: 'single', scope: 'session', inline: true },
      'conversation.input.model.icon': { kind: 'single', scope: 'session', inline: true },
      'conversation.input.model.manage': { kind: 'single', scope: 'session' },
      'conversation.input.model.permission': { kind: 'single', scope: 'session' },
    }, ({ renderSlot, SessionProvider }) => <SessionProvider session={session}>
      <ModelSelect {...favoriteProps()} locked={false}
        available directory={createSnapshotStore(badged())} load={vi.fn()} resolveText={chinese}
        select={vi.fn()} t={t} renderSlot={renderSlot} {...responsiveHooks()} />
    </SessionProvider>)
    runtime.renderRoot()
    await runtime.mount({ inject: ['slots'], apply(ctx) {
      ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
        name: 'conversation.input.model.label',
      }, ({ model }) => <span>{model.name} [{model.badge?.tone ?? 'none'}]</span>))
    } })
    expect(screen.getByRole('button', { name: '选择模型，当前 DeepSeek-V4.1-Flash' }).textContent).toBe('DeepSeek-V4.1-Flash [info]')
    expect(screen.queryByText('新')).toBeNull()
  })
})

describe('ModelSelect reasoning effort', () => {
  it.each([
    { source: 'max', expected: '最高', saved: { reasoningEffort: 'max' } },
    { source: 'xhigh', expected: '高', saved: {} },
  ])('switches from $source to $expected across providers in search results', async ({ source, expected, saved }) => {
    const directory = createSnapshotStore(state({
      current: { provider: 'workbuddy', model: 'flash', reasoningEffort: source },
      groups: [
        { id: 'workbuddy', name: 'WorkBuddy', models: [{
          id: 'flash', name: 'Flash', reasoning: { efforts: [...reasoning.efforts, { id: 'xhigh', name: 'Xhigh' }] },
        }] },
        { id: 'command', name: 'Command', models: [{ id: 'deepseek/flash', name: 'Flash (command)', reasoning }] },
      ],
    }))
    const select = vi.fn(async (selection: ModelSelection) => {
      directory.update((snapshot) => { snapshot.current = selection })
      return { ok: true as const, value: undefined }
    })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false} available directory={directory} load={vi.fn()} resolveText={resolveText} select={select} t={t} />)
    const trigger = screen.getByRole('button', { name: /Flash，思考强度/ })
    fireEvent.click(trigger)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'flash' } })
    fireEvent.click(models().getByRole('radio', { name: /Flash \(command\)/ }))
    expect(select).toHaveBeenCalledWith({ provider: 'command', model: 'deepseek/flash', ...saved })
    await waitFor(() => {
      expect(trigger.getAttribute('aria-label')).toContain(`Flash (command)，思考强度 ${expected}`)
    })
    expect(screen.getByRole('radio', { name: expected, checked: true })).toBeTruthy()
  })

  it('keeps the compact Models icon when teamwork is enabled without an icon contribution', () => {
    render(<ModelSelect {...responsiveHooks()} renderSlot={(_name, _owner, options) => options?.fallback ?? null}
      locked={false} available directory={createSnapshotStore(state())} load={vi.fn()} resolveText={resolveText}
      select={vi.fn()} t={t} team />)
    const trigger = screen.getByRole('button', { name: '选择模型，当前 DeepSeek-V4-Flash · 高 · Team' })
    expect(trigger.querySelector('[data-icon="dsw-icon-data-outline-regular"]')?.getAttribute('width')).toBe('16')
    expect(trigger.textContent).toBe('DeepSeek-V4-Flash高')
  })

  it('shows the Team icon beside the effort while keeping the effort editable in the menu', async () => {
    const directory = createSnapshotStore(state())
    const select = vi.fn(async (selection: ModelSelection) => {
      directory.update((snapshot) => { snapshot.current = selection })
      return { ok: true as const, value: undefined }
    })
    const props = { ...responsiveHooks(), renderSlot: renderLabel, locked: false, available: true, directory,
      load: vi.fn(), resolveText, select, t }
    const view = render(<ModelSelect {...props} team />)
    const trigger = screen.getByRole('button', { name: '选择模型，当前 DeepSeek-V4-Flash · 高 · Team' })
    expect(trigger.title).toBe('DeepSeek-V4-Flash · 高 · Team')
    expect(trigger.textContent).toBe('DeepSeek-V4-Flash高')
    expect(trigger.querySelectorAll('[data-icon="dsw-icon-agents-outline-regular"]')).toHaveLength(2)
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('radio', { name: '最高' }))
    await waitFor(() => { expect(trigger.textContent).toBe('DeepSeek-V4-Flash最高') })
    expect(trigger.textContent).toBe('DeepSeek-V4-Flash最高')
    expect(trigger.title).toBe('DeepSeek-V4-Flash · 最高 · Team')
    view.rerender(<ModelSelect {...props} team={false} />)
    expect(trigger.textContent).toBe('DeepSeek-V4-Flash最高')
    expect(trigger.title).toBe('DeepSeek-V4-Flash · 最高')
    expect(select).toHaveBeenCalledExactlyOnceWith({
      provider: 'deepseek-official', model: 'deepseek-v4-flash', reasoningEffort: 'max',
    })
  })

  it.each(['model', 'provider'])('keeps Team beside the fallback while the selected %s is absent and restores it when the catalog returns', (removed) => {
    const directory = createSnapshotStore(state())
    const props = { ...responsiveHooks(), renderSlot: renderLabel, locked: false, available: true, directory,
      load: vi.fn(), resolveText, select: vi.fn(), t }
    render(<ModelSelect {...props} team />)
    expect(screen.getByRole('button', { name: '选择模型，当前 DeepSeek-V4-Flash · 高 · Team' })).toBeTruthy()
    act(() => {
      directory.update((snapshot) => {
        snapshot.groups = removed === 'provider' ? [] : snapshot.groups.map(group => ({ ...group, models: [] }))
        snapshot.routable = false
      })
    })
    const fallback = screen.getByRole('button', { name: '请选择模型 · Team' })
    expect(fallback.textContent).toBe('请选择模型')
    expect(fallback.title).toBe('请选择模型 · Team')
    expect(fallback.querySelector('[data-icon="dsw-icon-agents-outline-regular"]')).not.toBeNull()
    act(() => { directory.set(state()) })
    expect(screen.getByRole('button', { name: '选择模型，当前 DeepSeek-V4-Flash · 高 · Team' })).toBeTruthy()
  })

  it('shows Team beside the fallback only after the model directory finishes loading', () => {
    const directory = createSnapshotStore<ModelDirectoryState>(state({ current: null, groups: [], status: 'loading' }))
    render(<ModelSelect {...responsiveHooks()} renderSlot={renderLabel} locked={false} available directory={directory}
      load={vi.fn()} resolveText={resolveText} select={vi.fn()} t={t} team />)
    const loading = screen.getByRole('button', { name: '正在加载模型…' })
    expect(loading.textContent).toBe('正在加载模型…')
    act(() => { directory.set(state({ current: null, groups: [], routable: false })) })
    const fallback = screen.getByRole('button', { name: '请选择模型 · Team' })
    expect(fallback.textContent).toBe('请选择模型')
  })

  it('renders effort names without descriptions and submits the effort as part of the session selection', async () => {
    const directory = createSnapshotStore<ModelDirectoryState>(state())
    const select = vi.fn(async (selection: ModelSelection) => {
      directory.set(state({ current: selection }))
      return { ok: true as const, value: undefined }
    })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={select}
      t={t}
    />)

    const trigger = screen.getByRole('button', {
      name: '选择模型，当前 DeepSeek-V4-Flash，思考强度 高',
    })
    fireEvent.click(trigger)
    expect(within(screen.getByRole('radiogroup', { name: zh['menu.effort'] })).getAllByRole('radio').map(item => item.textContent))
      .toEqual(['低', '高', '最高'])
    expect(screen.queryByText('Largest budget')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: /最高/ }))
    await waitFor(() => {
      expect(select).toHaveBeenCalledWith({
        provider: 'deepseek-official',
        model: 'deepseek-v4-flash',
        reasoningEffort: 'max',
      })
      expect(trigger.getAttribute('aria-label')).toBe('选择模型，当前 DeepSeek-V4-Flash，思考强度 最高')
      expect(document.activeElement).toBe(screen.getByRole('radio', { name: '最高' }))
    })
  })

  it('hides provider-follow when no default is declared and lists only concrete effort choices', () => {
    const directory = createSnapshotStore(state({
      groups: [{
        id: 'provider',
        name: 'Provider',
        models: [{
          id: 'model',
          name: 'Model',
          reasoning: { efforts: [{ id: 'standard', name: 'Standard' }] },
        }],
      }],
      current: { provider: 'provider', model: 'model' },
    }))
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={vi.fn().mockResolvedValue({ ok: true, value: undefined })}
      t={t}
    />)

    const trigger = screen.getByRole('button', { name: '选择模型，当前 Model' })
    fireEvent.click(trigger)
    expect(screen.queryByText('跟随供应商')).toBeNull()
    expect(within(screen.getByRole('radiogroup', { name: zh['menu.effort'] })).getAllByRole('radio').map(item => item.textContent))
      .toEqual(['Standard'])
    expect(screen.getByRole('radio', { name: 'Standard' }).getAttribute('aria-checked')).toBe('false')
  })

  const withOff = (provider: string, defaultEffort: string): ModelDirectoryState['groups'] => [{
    id: provider,
    name: 'Provider',
    models: [{
      id: 'model',
      name: 'Model',
      reasoning: {
        efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'high', name: 'High' }],
        defaultEffort,
      },
    }],
  }]

  it.each([
    { provider: 'deepseek-official', defaultEffort: 'high', rows: ['低', '高'] },
    { provider: 'deepseek-account', defaultEffort: 'high', rows: ['低', '高'] },
    { provider: 'deepseek-official', defaultEffort: 'off', rows: ['关闭', '低', '高'] },
    { provider: 'gateway', defaultEffort: 'high', rows: ['关闭', '低', '高'] },
  ])('lists $rows for $provider with the model default $defaultEffort', ({ provider, defaultEffort, rows }) => {
    const directory = createSnapshotStore(state({
      groups: withOff(provider, defaultEffort),
      current: { provider, model: 'model' },
    }))
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={vi.fn().mockResolvedValue({ ok: true, value: undefined })}
      t={t}
    />)

    fireEvent.click(screen.getByRole('button', { name: /^选择模型/ }))
    expect(within(screen.getByRole('radiogroup', { name: zh['menu.effort'] })).getAllByRole('radio').map(item => item.querySelector('span')?.textContent)).toEqual(rows)
  })

  it('names a saved off selection on a DeepSeek route without listing it', () => {
    const directory = createSnapshotStore(state({
      groups: withOff('deepseek-official', 'high'),
      current: { provider: 'deepseek-official', model: 'model', reasoningEffort: 'off' },
    }))
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={vi.fn().mockResolvedValue({ ok: true, value: undefined })}
      t={t}
    />)

    fireEvent.click(screen.getByRole('button', { name: '选择模型，当前 Model，思考强度 关闭' }))
    const rows = within(screen.getByRole('radiogroup', { name: zh['menu.effort'] })).getAllByRole('radio')
    expect(rows.map(item => item.querySelector('span')?.textContent)).toEqual(['低', '高'])
    expect(rows.map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false'])
  })

  it('opens model choices without exposing a saved route absent from the catalog', () => {
    const directory = createSnapshotStore(state({
      current: { provider: 'deepseek-official', model: 'removed-model' },
    }))
    const select = vi.fn().mockResolvedValue({ ok: true, value: undefined })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={select}
      t={t}
    />)

    const trigger = screen.getByRole('button', { name: '请选择模型' })
    expect(trigger.textContent).toBe('请选择模型')
    fireEvent.click(trigger)
    expect(within(screen.getByRole('radiogroup', { name: zh['menu.effort'] })).queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('radio', { name: 'removed-model' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'DeepSeek-V4-Flash' })).toBeTruthy()
    expect(screen.queryByText('Fast catalog description')).toBeNull()
    expect(select).not.toHaveBeenCalled()
    expect(directory.getSnapshot().current).toEqual({ provider: 'deepseek-official', model: 'removed-model' })
    fireEvent.keyDown(screen.getByRole('radio', { name: 'DeepSeek-V4-Flash' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each(['model', 'provider'])('hides the saved id and effort when the selected %s disappears', (removed) => {
    const directory = createSnapshotStore(state({ retainedEffort: 'High' }))
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
      renderSlot={renderLabel} locked={false} available directory={directory} load={vi.fn()}
      resolveText={resolveText} select={vi.fn()} t={t} />)
    expect(screen.getByRole('button', { name: /选择模型，当前/ }).textContent).toContain('DeepSeek-V4-Flash')
    act(() => { directory.update((snapshot) => {
      snapshot.groups = removed === 'provider' ? [] : snapshot.groups.map(group => ({ ...group, models: [] }))
      snapshot.routable = false
    }) })
    const trigger = screen.getByRole('button', { name: '请选择模型' })
    expect(trigger.textContent).toBe('请选择模型')
    expect(directory.getSnapshot().current).toEqual(state().current)
    fireEvent.click(trigger)
    expect(screen.getByRole('status').textContent).toBe(zh['empty.models'])
    const first = screen.getByRole('button', { name: '收藏' })
    act(() => { first.focus() })
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([null, state().current])('shows loading until the catalog and Session projection are both ready (%j)', async (current) => {
    const directory = createSnapshotStore<ModelDirectoryState>(state({
      current,
      routable: null,
      groups: [],
      status: 'loading',
    }))
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={vi.fn().mockResolvedValue({ ok: true, value: undefined })}
      t={t}
    />)

    expect(screen.getByRole('button', { name: '正在加载模型…' }).textContent)
      .toContain('正在加载模型…')
    directory.set(state())
    await waitFor(() => {
      expect(screen.getByRole('button', {
        name: '选择模型，当前 DeepSeek-V4-Flash，思考强度 高',
      })).toBeTruthy()
    })
  })

  it.each([false, true])('announces rejected selections with ownership guidance only for held writers (%s)', async (sessionInUse) => {
    const groups = [{
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-v4-flash', name: 'DeepSeek-V4-Flash', reasoning },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' },
      ],
    }]
    const directory = createSnapshotStore<ModelDirectoryState>(state({ groups }))
    const select = vi.fn(async () => {
      const error = sessionInUse
        ? new RemoteError('session/writer-held', 'writer held', { sessionId: brandString<SessionId>('owned') })
        : new RemoteError('session/model-unavailable', 'session already contains images', { provider: 'deepseek-official', model: 'deepseek-v4-pro' })
      directory.set(state({ groups, status: 'error', error: 'unrelated catalog refresh' }))
      return { ok: false as const, error }
    })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available
      directory={directory}
      load={vi.fn()} resolveText={resolveText}
      select={select}
      t={t}
    />)

    const trigger = screen.getByRole('button', { name: /选择模型|当前/ })
    fireEvent.click(trigger)
    const rejected = screen.getByRole('radio', { name: /DeepSeek-V4-Pro/ })
    fireEvent.mouseMove(rejected)
    fireEvent.click(rejected)
    const toast = await screen.findByRole('alert')
    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
    expect(toast.textContent).toBe(sessionInUse
      ? zh['error.sessionInUse']
      : '模型操作失败：session/model-unavailable: session already contains images')
    // The selection failure does not render the in-menu load strip (no Retry).
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    expect(models().getByRole('radio', { checked: true }).textContent).toBe('DeepSeek-V4-Flash')
  })

  it('spins on the trigger and the chosen model row until the selection settles, across pane changes', async () => {
    const groups = [{
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-v4-flash', name: 'DeepSeek-V4-Flash', reasoning },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' },
      ],
    }]
    const directory = createSnapshotStore<ModelDirectoryState>(state({ groups }))
    let settle!: () => void
    const select = vi.fn((selection: ModelSelection) => {
      directory.set(state({ groups, status: 'selecting', pending: selection }))
      return new Promise<{ ok: true; value: undefined }>((resolve) => {
        settle = () => {
          directory.set(state({ groups, current: selection }))
          resolve({ ok: true, value: undefined })
        }
      })
    })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
      renderSlot={renderLabel} locked={false} available directory={directory} load={vi.fn()}
      resolveText={resolveText} select={select} t={t} />)
    const spinners = () => document.querySelectorAll('[data-state="ongoing"]')

    const trigger = screen.getByRole('button', { name: /选择模型|当前/ })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('radio', { name: /DeepSeek-V4-Pro/ }))
    expect(spinners()).toHaveLength(2)
    expect(screen.getByRole('radio', { name: /DeepSeek-V4-Pro/ }).querySelector('[data-state="ongoing"]')).not.toBeNull()
    expect(trigger.querySelector('[data-state="ongoing"]')).not.toBeNull()
    expect(trigger.getAttribute('aria-busy')).toBe('true')

    // Leaving the pane unmounts the row; the trigger keeps the feedback.
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('radio')).toBeNull()
    expect(spinners()).toHaveLength(1)
    expect(trigger.querySelector('[data-state="ongoing"]')).not.toBeNull()

    await act(async () => { settle() })
    expect(spinners()).toHaveLength(0)
    expect(trigger.getAttribute('aria-busy')).toBe('false')
  })

  it('spins on the chosen effort row only', () => {
    const directory = createSnapshotStore<ModelDirectoryState>(state())
    const select = vi.fn((selection: ModelSelection) => {
      directory.set(state({ status: 'selecting', pending: selection }))
      return new Promise<undefined>(() => {})
    })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
      renderSlot={renderLabel} locked={false} available directory={directory} load={vi.fn()}
      resolveText={resolveText} select={select} t={t} />)

    fireEvent.click(screen.getByRole('button', { name: /选择模型|当前/ }))
    fireEvent.click(screen.getByRole('radio', { name: /最高/ }))
    expect(screen.getAllByRole('radio')
      .filter(row => row.querySelector('[data-state="ongoing"]') !== null)
      .map(row => row.textContent)).toEqual(['最高'])
  })

  it('anchors the body portal with CSS and closes only on truly-outside mousedown', () => {
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    onTestFinished(() => { measure.mockRestore() })
    const { container } = render(<ModelSelect {...favoriteProps()} {...responsiveHooks({ portal: Portal })} renderSlot={renderLabel}
      locked={false}
      available
      directory={createSnapshotStore(state())}
      load={vi.fn()} resolveText={resolveText}
      select={vi.fn().mockResolvedValue({ ok: true, value: undefined })}
      t={t}
    />)
    const trigger = screen.getByRole('button', { name: /选择模型/ })
    expect(fireEvent.mouseDown(trigger)).toBe(true)
    fireEvent.click(trigger)
    const menu = screen.getByRole('dialog')
    // Outside the composer subtree — column overflow clips cannot crop it.
    expect(container.contains(menu)).toBe(false)
    expect(document.body.contains(menu)).toBe(true)
    const anchor = trigger.style.getPropertyValue('--dsh-model-anchor')
    expect(anchor).toMatch(/^--dsh-model-/)
    expect(menu.style.getPropertyValue('--dsh-model-anchor')).toBe(anchor)
    expect(menu.style.left).toBe('')
    expect(menu.style.top).toBe('')
    expect(measure).not.toHaveBeenCalled()
    // Keep focus inside until the primary click closes the menu and restores the trigger.
    expect(fireEvent.mouseDown(menu)).toBe(false)
    const focused = document.activeElement
    expect(menu.contains(focused)).toBe(true)
    expect(fireEvent.mouseDown(trigger)).toBe(false)
    expect(document.activeElement).toBe(focused)
    expect(fireEvent.mouseDown(trigger, { button: 2 })).toBe(true)
    fireEvent.blur(trigger, { relatedTarget: menu })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders no Agent-bound control for an addressed subagent session', () => {
    const load = vi.fn()
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel}
      locked={false}
      available={false}
      directory={createSnapshotStore(state())}
      load={load} resolveText={resolveText}
      select={vi.fn().mockResolvedValue(undefined)}
      t={t}
    />)

    expect(screen.queryByRole('button')).toBeNull()
    expect(load).not.toHaveBeenCalled()
  })
})

describe('ModelSelect catalog and keyboard', () => {
  function open(data: ModelDirectoryState, mobile = false) {
    const directory = createSnapshotStore(data)
    const load = vi.fn()
    const select = vi.fn().mockResolvedValue({ ok: true, value: undefined })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks({ mobile })} renderSlot={renderLabel} locked={false} available
      directory={directory} load={load} resolveText={resolveText} select={select} t={t} />)
    const trigger = screen.getByRole('button', { name: /选择模型/ })
    fireEvent.click(trigger)
    return { directory, select, load, trigger, search: screen.getByRole('searchbox') }
  }

  it.each([0, 1, 4, 5])('offers immediate search for %i models, including an empty catalog', (count) => {
    const { search, trigger } = open(state({ current: null, groups: modelGroups(count) }))
    expect(document.activeElement).toBe(search)
    expect(models().queryAllByRole('radio')).toHaveLength(count)
    expect(!!screen.queryByRole('button', { name: 'DeepSeek' })).toBe(count > 0)
    if (!count) expect(screen.getByRole('status').textContent).toBe(zh['empty.models'])
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(document.activeElement).toBe(trigger)
    expect(fireEvent.keyDown(trigger, { key: 'Tab' })).toBe(true)
  })

  it.each([1, 5])('focuses a model without opening a mobile keyboard for %i models', (count) => {
    const { search } = open(state({ groups: modelGroups(count) }), true)
    const rows = models().getAllByRole('radio')
    expect(document.activeElement).toBe(rows[0])
    fireEvent.keyDown(rows[0]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(rows.at(-1))
    expect(fireEvent.mouseDown(search)).toBe(true)
    expect(fireEvent.mouseDown(rows[0]!)).toBe(false)
  })

  it.each(['Enter', 'ArrowRight'])('wraps across providers and selects the highlighted result with %s', (key) => {
    const groups = [...modelGroups(2), { id: 'other', name: 'Gateway', models: [{ id: 'remote', name: 'Model X' }] }]
    const { search, select, trigger } = open(state({ groups }))
    fireEvent.change(search, { target: { value: 'Model' } })
    const rows = models().getAllByRole('radio')
    expect(rows).toHaveLength(2)
    fireEvent.keyDown(search, { key: 'ArrowUp' })
    expect(search.getAttribute('aria-activedescendant')).toBe(rows[1]!.id)
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(search.getAttribute('aria-activedescendant')).toBe(rows[0]!.id)
    fireEvent.keyDown(search, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(search, { key })
    expect(select).toHaveBeenCalledWith({ provider: 'other', model: 'remote' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(search, { key: 'Escape' })
    fireEvent.click(trigger)
    expect(search.isConnected).toBe(false)
    expect(screen.getByRole('searchbox').getAttribute('value')).toBe('')
  })

  it('filters by route, description, name or id and keeps typing focus through catalog changes', () => {
    const { directory, search } = open(state({ groups: modelGroups(5) }))
    for (const value of ['Fast catalog', 'DeepSeek-V4', 'deepseek-v4-flash']) {
      fireEvent.change(search, { target: { value } })
      expect(models().getAllByRole('radio').map(row => row.textContent)).toEqual(['DeepSeek-V4-Flash'])
    }
    fireEvent.change(search, { target: { value: 'deepseek-official' } })
    expect(models().getAllByRole('radio')).toHaveLength(5)
    act(() => { directory.set(state({ groups: modelGroups(4) })) })
    expect(models().getAllByRole('radio')).toHaveLength(4)
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.getByRole('status').textContent).toBe(zh['search.empty'])
    fireEvent.click(screen.getByRole('button', { name: zh['search.clear'] }))
    expect(document.activeElement).toBe(search)
    expect(models().getAllByRole('radio')).toHaveLength(4)
  })

  it('keeps favorites distinct by provider and omits stale entries', () => {
    const groups = ['One', 'Two'].map(id => ({ id, name: id, models: [{ id: 'same', name: 'Shared' }] }))
    const { directory, trigger, select } = open(state({ groups, current: null }))
    fireEvent.click(screen.getByRole('button', { name: 'Two' }))
    fireEvent.click(screen.getByRole('button', { name: '收藏 Shared' }))
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    fireEvent.click(trigger)
    expect(screen.getByRole('button', { name: '收藏' }).getAttribute('aria-pressed')).toBe('true')
    expect(models().getByRole('radio').textContent).toContain('Two')
    act(() => { directory.set(state({ groups: groups.slice(0, 1), current: null })) })
    expect(screen.getByRole('status').textContent).toBe(zh['menu.noFavorites'])
    act(() => { directory.set(state({ groups, current: null })) })
    fireEvent.click(screen.getByRole('button', { name: '取消收藏 Shared' }))
    expect(models().queryAllByRole('radio')).toHaveLength(0)
    expect(select).not.toHaveBeenCalled()
  })

  it('moves between columns without writing and exits on the last Tab', () => {
    const { search, select, trigger } = open(state())
    fireEvent.keyDown(search, { key: 'ArrowLeft' })
    const provider = screen.getByRole('button', { name: 'DeepSeek' })
    expect(document.activeElement).toBe(provider)
    fireEvent.keyDown(provider, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(search, { key: 'Enter' })
    const high = screen.getByRole('radio', { name: '高' })
    expect(document.activeElement).toBe(high)
    fireEvent.keyDown(high, { key: 'ArrowDown' })
    const last = screen.getByRole('radio', { name: '最高' })
    expect(document.activeElement).toBe(last)
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(trigger)
    expect(select).not.toHaveBeenCalled()
  })

  it('keeps retry accessible when the directory fails', () => {
    const { load } = open(state({ groups: [], status: 'error', error: 'offline' }))
    const retry = screen.getByRole('button', { name: '重试' })
    fireEvent.click(retry)
    expect(load).toHaveBeenCalledTimes(2)
    expect(fireEvent.mouseDown(retry)).toBe(false)
  })

  it('keeps presses and search acceptance working on a page of another window', () => {
    // A script-isolated plugin runs in its own window while its menu belongs to the page.
    const frame = document.createElement('iframe')
    document.body.append(frame)
    onTestFinished(() => { frame.remove() })
    const page = frame.contentDocument!
    expect(page.defaultView!.Element).not.toBe(Element)
    // jsdom implements no scrolling; the page's elements need the same stub as this window's.
    Object.defineProperty(page.defaultView!.Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    const select = vi.fn().mockResolvedValue({ ok: true, value: undefined })
    render(<ModelSelect {...favoriteProps()} {...responsiveHooks({ portal: createDocumentPortal(page) })}
      renderSlot={renderLabel} locked={false} available
      directory={createSnapshotStore(state({ groups: modelGroups(5) }))}
      load={vi.fn()} resolveText={resolveText} select={select} t={t}
    />, { container: page.body.appendChild(page.createElement('div')) })
    const view = within(page.body)
    fireEvent.click(view.getByRole('button', { name: /选择模型/ }))
    // false = preventDefault ran, so the browser keeps focus where it was.
    expect(fireEvent.mouseDown(view.getByRole('dialog'))).toBe(false)
    const search = view.getByRole('searchbox')
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(select).toHaveBeenCalledWith({ provider: 'deepseek-official', model: 'model-2' })
  })
})

it('hides the inherited effort until a listed model is selected', async () => {
  const directory = createSnapshotStore<ModelDirectoryState>(state({ current: null, routable: false, retainedEffort: 'High' }))
  render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
    renderSlot={renderLabel} locked={false} available directory={directory} load={vi.fn()}
    resolveText={resolveText} select={vi.fn()} t={t} />)
  const trigger = screen.getByRole('button', { name: '请选择模型' })
  expect(trigger.hasAttribute('disabled')).toBe(false)
  await expect(`${trigger.textContent}\n`).toMatchFileSnapshot('./expected/unselected-model.txt')
  expect(trigger.textContent).not.toContain('High')
  fireEvent.click(trigger)
  expect(models().getByRole('radio', { name: 'DeepSeek-V4-Flash' })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('searchbox'))
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})


it('places account and official models before third-party models', async () => {
  const groups = ['custom', 'deepseek-official', 'deepseek-account', 'another'].map(id => ({
    id, name: id, models: [1, 2].map(index => ({ id: `${id}-${index}`, name: `${id}-${index}` })),
  }))
  const directory = createSnapshotStore<ModelDirectoryState>(state({ current: null, groups }))
  render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
    renderSlot={renderLabel} locked={false} available directory={directory} load={vi.fn()}
    resolveText={resolveText} select={vi.fn()} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: '请选择模型' }))
  const names = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-options="rail"] button')).slice(1).flatMap((provider) => {
    fireEvent.click(provider)
    return models().getAllByRole('radio').map(row => row.textContent)
  })
  expect(names).toEqual([
    'deepseek-account-1', 'deepseek-account-2', 'deepseek-official-1', 'deepseek-official-2',
    'custom-1', 'custom-2', 'another-1', 'another-2',
  ])
  expect(groups.map(group => group.id)).toEqual(['custom', 'deepseek-official', 'deepseek-account', 'another'])
  await expect(`${names.join('\n')}\n`).toMatchFileSnapshot('./expected/account-first.txt')
})

it.each([en, zh])('localizes the account group while preserving external names', (copy) => {
  const groups = ['deepseek-account', 'custom'].map(id => ({
    id, name: id === 'deepseek-account' ? 'DeepSeek Account' : 'My Gateway',
    models: [{ id: 'model', name: 'Model' }],
  }))
  render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel} locked={false} available
    directory={createSnapshotStore(state({ current: null, groups }))}
    load={vi.fn()} resolveText={resolveText} select={vi.fn()} t={key => key in copy ? copy[key as keyof typeof copy] : key} />)
  fireEvent.click(screen.getByRole('button', { name: copy['trigger.selectAria'] }))
  expect(screen.getByRole('button', { name: copy['provider.account'] })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'My Gateway' })).toBeTruthy()
})

it('restores the account model name after login without changing the saved route', () => {
  const groups = [{ id: 'deepseek-account', name: 'DeepSeek Account', models: [
    { id: 'deepseek-flash', name: 'DeepSeek Flash', reasoning },
  ] }]
  const selected = { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' }
  const directory = createSnapshotStore(state({ current: selected, groups, retainedEffort: 'High' }))
  render(<ModelSelect {...favoriteProps()} {...responsiveHooks()}
    renderSlot={renderLabel} locked={false} available directory={directory} load={vi.fn()}
    resolveText={resolveText} select={vi.fn()} t={t} />)
  expect(screen.getByRole('button', { name: /选择模型，当前/ }).textContent).toBe('DeepSeek Flash高')
  act(() => { directory.update((snapshot) => { snapshot.groups = []; snapshot.routable = false }) })
  expect(screen.getByRole('button', { name: '请选择模型' }).textContent).toBe('请选择模型')
  act(() => { directory.update((snapshot) => { snapshot.groups = groups; snapshot.routable = true }) })
  expect(screen.getByRole('button', { name: /选择模型，当前/ }).textContent).toBe('DeepSeek Flash高')
  expect(directory.getSnapshot().current).toEqual(selected)
})


it('dismisses contributed options with focus on the trigger before opening another overlay', () => {
  const renderSlot = vi.fn((_name: string, _owner: object) => null)
  render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} locked={false} available directory={createSnapshotStore(state())}
    load={vi.fn()} resolveText={resolveText} select={vi.fn()} t={t} renderSlot={renderSlot} />)
  const trigger = screen.getByRole('button', { name: /^选择模型/ })
  fireEvent.click(trigger)
  const options = renderSlot.mock.calls.find(call => call[0] === 'conversation.input.model.options')
  if (options?.[0] !== 'conversation.input.model.options') throw new Error('Missing model options')
  act(() => {
    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
    ;(options[1] as OwnerOf<'conversation.input.model.options'>).dismiss()
    expect(document.activeElement).toBe(trigger)
  })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('selects ultrafast while preserving reasoningEffort, and renders non-default speed on trigger', async () => {
  const select = vi.fn().mockResolvedValue({ ok: true, value: undefined })
  const serviceTiers = {
    tiers: [
      { id: 'default', name: 'Standard' },
      { id: 'priority', name: 'Fast' },
      { id: 'ultrafast', name: 'Ultrafast' },
    ],
    defaultTier: 'default',
  }
  const groups = [{
    id: 'autoflow-codex',
    name: 'ChatGPT / Codex',
    models: [{ id: 'gpt-5.4', name: 'GPT-5.4', reasoning, serviceTiers }],
  }]
  const directory = createSnapshotStore(state({
    current: { provider: 'autoflow-codex', model: 'gpt-5.4', reasoningEffort: 'high', serviceTier: 'priority' },
    groups,
    retainedEffort: 'High',
  }))
  render(<ModelSelect {...favoriteProps()} {...responsiveHooks()} renderSlot={renderLabel} locked={false} available directory={directory}
    load={vi.fn()} resolveText={resolveText} select={select} t={t} />)
  const trigger = screen.getByRole('button', { name: /选择模型，当前/ })
  expect(trigger.textContent).toContain('GPT-5.4')
  expect(trigger.textContent).toContain(zh['speed.priority'])
  fireEvent.click(trigger)
  const ultrafast = screen.getByRole('radio', { name: zh['speed.ultrafast'] })
  fireEvent.click(ultrafast)
  expect(select).toHaveBeenCalledWith({
    provider: 'autoflow-codex',
    model: 'gpt-5.4',
    reasoningEffort: 'high',
    serviceTier: 'ultrafast',
  })
})
