// @vitest-environment jsdom
/** The catalog names verified adapter/profile protocols without guessing from model identifiers. */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import { ModelsDirectory } from '../src/client/ModelsDirectory.tsx'
import { ModelsSkeleton } from '../src/client/ModelsSkeleton.tsx'
import type { ModelsSettingsState } from '../src/client/store.ts'
import { en, zh } from '../src/client/locales.ts'
import { settingsSchema } from './settings-schema.client.ts'

afterEach(cleanup)

function mount(settingsNs: string, api?: string, chinese = false) {
  const namespace: SettingsNamespaceView = { ns: settingsNs, schema: {}, value: {
    ...(api === undefined ? {} : { api }), models: [{ id: 'gpt-fixture', name: 'Fixture', api: 'ignored-model-protocol' }],
  }, applies: 'live', autoGenerate: false, secrets: [], revision: 0 }
  const state: ModelsSettingsState = { status: 'ready', error: null, credentialError: null, writable: true,
    namespaces: new Map([[settingsNs, namespace]]), rows: [{ entry: { provider: 'custom-route', displayName: 'GPT gateway',
      settingsNs, settingsPath: [], active: true }, adapterNs: settingsNs, configured: true, removable: false,
    apiKeyEnv: undefined, credential: undefined }] }
  const copy = chinese ? zh : en
  return { ...render(<ModelsDirectory state={state} schema={settingsSchema} t={key => copy[key]}
    onEdit={() => {}} onRemove={() => {}} onRetry={() => {}} removable={() => false} />), state }
}

it.each([
  ['llm-deepseek', 'openai-responses', en.protocolDeepSeekMessages],
  ['llm-deepseek-account', undefined, en.protocolDeepSeekMessages],
  ['llm-deepseek-api-key', undefined, en.protocolDeepSeekMessages],
  ['codex-subscription', 'openai-completions', en.protocolOpenAiResponses],
  ['llm-pi-ai', 'openai-responses', en.protocolOpenAiResponses],
  ['llm-pi-ai', 'openai-completions', en.protocolOpenAiCompletions],
  ['llm-pi-ai', 'anthropic-messages', en.protocolAnthropicMessages],
  ['llm-pi-ai', 'future-api', 'future-api'],
  ['llm-pi-ai', undefined, en.directoryProtocolUnknown],
  ['llm-pi-ai', '', en.directoryProtocolUnknown],
  ['third-party', 'openai-responses', en.directoryProtocolUnknown],
] as const)('shows the actual protocol for %s / %s', (namespace, api, expected) => {
  mount(namespace, api)
  const table = screen.getByRole('table', { name: en.modelDirectory })
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual([
    en.directoryModel, en.provider, en.directoryProtocol, en.directoryCapabilities, en.contextWindow, en.modelActions,
  ])
  const row = within(table).getByRole('row', { name: /Fixture\s*gpt-fixture/ })
  expect(within(row).getAllByRole('cell')[2]?.textContent).toBe(expected)
})

it('prevents deleting the last pi-ai model, which would invalidate a route or restore its installed catalog', () => {
  mount('llm-pi-ai')
  expect(screen.getByRole('button', { name: 'Delete model gpt-fixture' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: 'Edit gpt-fixture' }).hasAttribute('disabled')).toBe(false)
})

it('localizes the new header and unknown protocol without exposing an internal fallback', () => {
  mount('llm-pi-ai', undefined, true)
  const table = screen.getByRole('table', { name: zh.modelDirectory })
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toMatchInlineSnapshot(`
    [
      "模型 / ID",
      "提供商",
      "模型协议",
      "输入与推理",
      "上下文窗口",
      "操作",
    ]
  `)
  expect(within(table).getByText(zh.directoryProtocolUnknown)).toBeTruthy()
})

it('refreshes models, provider metadata and localized copy when the settings snapshot changes', () => {
  const { rerender, state } = mount('llm-pi-ai', 'openai-completions')
  const namespace = state.namespaces.get('llm-pi-ai')!
  const refreshed: ModelsSettingsState = {
    ...state,
    namespaces: new Map([['llm-pi-ai', { ...namespace, value: {
      api: 'openai-responses', models: [{ id: 'replacement-model', name: 'Replacement' }],
    }, revision: 1 }]]),
    rows: state.rows.map(row => ({ ...row, entry: { ...row.entry, displayName: 'Renamed gateway' } })),
  }
  rerender(<ModelsDirectory state={refreshed} schema={settingsSchema} t={key => zh[key]}
    onEdit={() => {}} onRemove={() => {}} onRetry={() => {}} removable={() => false} />)
  const catalog = screen.getByRole('table', { name: zh.modelDirectory })
  expect(within(catalog).queryByText('Fixture')).toBeNull()
  const row = within(catalog).getByRole('row', { name: /Replacement\s*replacement-model/ })
  expect(within(row).getByText('Renamed gateway')).toBeTruthy()
  expect(within(row).getByText(zh.protocolOpenAiResponses)).toBeTruthy()
})

it('reserves the current catalog columns without decorative content during loading', () => {
  const { container } = render(<ModelsSkeleton />)
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('h2')).toBeNull()
  expect(container.querySelectorAll('thead th')).toHaveLength(6)
  expect([...container.querySelectorAll('tbody tr')].map(row => row.querySelectorAll('td').length)).toEqual([6, 6, 6, 6])
})
