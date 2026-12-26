// @vitest-environment jsdom
/** User control of generated commit drafts, selected-file commits, file filtering, and write restrictions. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { GitBranch, type GitBranchProps } from '../src/client/GitBranch.tsx'
import { en } from '../src/client/locales.ts'
import type { PanelSnapshot } from '../src/client/source.ts'
import type { ForgeGitStatus } from '../src/types.ts'
import { ready } from './client-fixtures.client.ts'
import { ready as worktreeReady, worktree } from '../../client-ui-worktree/tests/fixtures.client.ts'
import { en as worktreeEn } from '../../client-ui-worktree/src/client/locales.ts'
import { WorktreeToggle } from '../../client-ui-worktree/src/client/WorktreeToggle.tsx'

afterEach(cleanup)
const STATUS: ForgeGitStatus = {
  root: '/work/repo', branch: 'main', head: 'a'.repeat(40), upstream: null, ahead: null, behind: null,
  remotes: ['origin'], blocker: null,
  files: [{ path: 'tracked.txt', originalPath: null, index: ' ', worktree: 'M', conflicted: false }],
}
const OK: RemoteResult<void> = { ok: true, value: undefined }

async function fixture(status = STATUS, running = false) {
  const panel = createSnapshotStore<PanelSnapshot>({ state: ready(), disconnected: false })
  const worktreeState = createSnapshotStore({ state: worktreeReady({ worktree: worktree({ editable: true }) }) })
  const toggle = {
    t: makeTranslate(worktreeEn),
    useWorktree: bindSnapshotSelector(worktreeState),
    refresh: vi.fn(),
    prefixChoice: { get: () => false, set: vi.fn() },
    request: vi.fn(async (): Promise<'accepted'> => 'accepted'), cancel: vi.fn(async () => true),
    bases: vi.fn(async () => ({ ok: true as const, value: { current: { ref: 'refs/heads/main', name: 'main' }, defaults: [], local: [{ ref: 'refs/heads/release', name: 'release' }], remotes: [] } })),
  }
  const props = {
    usePanel: bindSnapshotSelector(panel),
    useSession: bindSnapshotSelector(createSnapshotStore({ ...sessionSnapshot(SessionId('git-ui')), running })),
    useAccess: () => true,
    read: vi.fn(async (): Promise<RemoteResult<ForgeGitStatus>> => ({ ok: true, value: status })),
    branches: vi.fn(async () => ({ ok: true as const, value: { current: 'main', branches: ['main', 'release'] } })),
    commit: vi.fn(async () => OK), push: vi.fn(async () => OK), switchBranch: vi.fn(async () => OK),
    generate: vi.fn(async (): Promise<RemoteResult<string>> => ({ ok: true, value: 'Update tracked content' })),
    viewChanges: vi.fn(), viewCheckout: vi.fn(), report: vi.fn(), t: makeTranslate(en),
    renderFactorySlot: (key, input) => key === 'worktree.toggle' && 'showCurrentBranch' in input
      ? <WorktreeToggle {...toggle} showCurrentBranch={input.showCurrentBranch === true} />
      : null,
  } satisfies GitBranchProps
  render(<GitBranch {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Git branch: main' }))
  if (status.files.length > 0) {
    const first = status.files[0]!
    const label = first.originalPath === null ? first.path : `${first.originalPath} → ${first.path}`
    await screen.findByRole('checkbox', { name: label })
  } else await screen.findByText(en['git.clean'])
  await waitFor(() => { expect(screen.getByRole('button', { name: en['diff.refresh'] }).hasAttribute('disabled')).toBe(false) })
  return { ...props, panel, worktree: toggle, worktreeState }
}

it('keeps inspection failures reachable and hides confirmed non-Git directories', async () => {
  const f = await fixture()
  act(() => { f.panel.set({ state: ready({ checkout: { state: 'failed', message: 'Git inspection was denied' } }), disconnected: false }) })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['checkout.failed'] }))
  expect(f.viewCheckout).toHaveBeenCalledOnce()
  expect(f.commit).not.toHaveBeenCalled()
  act(() => { f.panel.set({ state: ready({ checkout: { state: 'none' } }), disconnected: false }) })
  expect(screen.queryByRole('button')).toBeNull()
})

it('offers worktree creation inside the Git dialog without repeating the current branch', async () => {
  const f = await fixture()
  expect(screen.queryByRole('button', { name: 'Current branch: main' })).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: worktreeEn['worktree.label'] }))
  await waitFor(() => { expect(f.worktree.request).toHaveBeenCalledWith('refs/heads/main', null) })
  act(() => { f.worktreeState.set({ state: worktreeReady({ worktree: worktree({ editable: true, request: { from: 'refs/heads/release', name: null } }) }) }) })
  fireEvent.click(screen.getByRole('button', { name: 'From release' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'mainCurrent' }))
  await waitFor(() => { expect(f.worktree.request).toHaveBeenLastCalledWith('refs/heads/main', null) })
  fireEvent.click(screen.getByRole('checkbox', { name: worktreeEn['worktree.label'] }))
  await waitFor(() => { expect(f.worktree.cancel).toHaveBeenCalledOnce() })
})

it('keeps a clean checkout compact while leaving push and branch switching available', async () => {
  await fixture({ ...STATUS, files: [] })
  expect(screen.getByText(en['git.clean'])).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: en['git.message'] })).toBeNull()
  expect(screen.queryByRole('button', { name: en['git.commit'] })).toBeNull()
  expect(screen.getByRole('button', { name: en['git.push'] })).toHaveProperty('disabled', false)
  expect(screen.getByRole('button', { name: en['git.switch'] })).toHaveProperty('disabled', false)
})

it('shows the complete branch name and explains when a search has no matches', async () => {
  const status = { ...STATUS, files: [] }
  const f = await fixture(status)
  const branch = 'feature/a-long-current-branch-name-for-mobile-review'
  f.branches.mockResolvedValue({ ok: true, value: { current: 'main', branches: ['main', branch] } })
  fireEvent.click(screen.getByRole('button', { name: en['git.switch'] }))
  expect(await screen.findByRole('menuitem', { name: branch })).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox', { name: en['git.search'] }), { target: { value: 'no-such-branch' } })
  expect(screen.getByText(en['git.noBranches'])).toBeTruthy()
  expect(screen.queryByRole('menuitem')).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: en['git.search'] }), { target: { value: 'mobile-review' } })
  fireEvent.click(screen.getByRole('menuitem', { name: branch }))
  await waitFor(() => { expect(f.switchBranch).toHaveBeenCalledWith(status, branch) })
})

it('generates an editable draft for selected files and waits for the user to commit', async () => {
  const f = await fixture()
  fireEvent.click(screen.getByRole('checkbox', { name: 'tracked.txt' }))
  fireEvent.click(screen.getByRole('button', { name: en['git.generate'] }))
  const message = screen.getByRole('textbox', { name: en['git.message'] })
  await waitFor(() => { expect(message).toHaveProperty('value', 'Update tracked content') })
  expect(f.generate).toHaveBeenCalledWith(STATUS, ['tracked.txt'])
  expect(f.commit).not.toHaveBeenCalled()
  expect(f.push).not.toHaveBeenCalled()
  fireEvent.change(message, { target: { value: 'My edited message' } })
  expect(screen.getByText('17 chars')).toBeTruthy()
  await waitFor(() => { expect(screen.getByRole('button', { name: en['git.commit'] }).hasAttribute('disabled')).toBe(false) })
  fireEvent.click(screen.getByRole('button', { name: en['git.commit'] }))
  await waitFor(() => { expect(f.commit).toHaveBeenCalledWith(STATUS, ['tracked.txt'], 'My edited message') })
})

it('preserves the user draft and selection when generation fails', async () => {
  const f = await fixture()
  f.generate.mockResolvedValue({ ok: false, error: new RemoteError('forgePanel/git-message-failed', 'model unavailable', {}) })
  const message = screen.getByRole('textbox', { name: en['git.message'] })
  fireEvent.change(message, { target: { value: 'Keep this draft' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'tracked.txt' }))
  fireEvent.click(screen.getByRole('button', { name: en['git.generate'] }))
  await screen.findByRole('alert')
  expect(message).toHaveProperty('value', 'Keep this draft')
  expect(screen.getByRole('checkbox', { name: 'tracked.txt' })).toHaveProperty('checked', true)
  expect(f.commit).not.toHaveBeenCalled()
})

it.each([['read-only', false], [null, true]] as const)('blocks Git writes with blocker %s while running=%s', async (blocker, running) => {
  const f = await fixture({ ...STATUS, blocker }, running)
  fireEvent.click(screen.getByRole('checkbox', { name: 'tracked.txt' }))
  fireEvent.change(screen.getByRole('textbox', { name: en['git.message'] }), { target: { value: 'Cannot commit' } })
  expect(screen.getByRole('button', { name: en['git.commit'] })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: en['git.push'] })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: en['git.switch'] })).toHaveProperty('disabled', true)
  expect(f.commit).not.toHaveBeenCalled()
})

it('filters files independently of selection, updates indeterminate select-all, and commits hidden selections', async () => {
  const status: ForgeGitStatus = {
    ...STATUS,
    files: [
      { path: 'packages/a/index.ts', originalPath: null, index: 'M', worktree: 'M', conflicted: false },
      { path: 'packages/b/index.ts', originalPath: null, index: 'A', worktree: ' ', conflicted: false },
      { path: 'src/ui/ChangesTab.tsx', originalPath: 'src/ui/LocalChanges.tsx', index: 'R', worktree: ' ', conflicted: false },
      { path: 'README.md', originalPath: null, index: '?', worktree: '?', conflicted: false },
    ],
  }
  const f = await fixture(status)
  const selectAll = screen.getByRole('checkbox', { name: en['git.selectAll'] }) as HTMLInputElement
  expect(selectAll.checked).toBe(false)
  expect(selectAll.indeterminate).toBe(false)

  // Select a file that will be hidden once filtered.
  fireEvent.click(screen.getByRole('checkbox', { name: 'README.md' }))
  expect(selectAll.checked).toBe(false)
  expect(selectAll.indeterminate).toBe(true)
  expect(screen.getByText('1 selected')).toBeTruthy()

  // Filter matches renamed file by its previous path.
  const filter = screen.getByRole('searchbox', { name: en['git.filterFiles'] })
  fireEvent.change(filter, { target: { value: 'LocalChanges' } })
  expect(screen.getByText('1 / 4 items')).toBeTruthy()
  expect(screen.getByRole('checkbox', { name: 'src/ui/LocalChanges.tsx → src/ui/ChangesTab.tsx' })).toBeTruthy()
  expect(screen.queryByRole('checkbox', { name: 'README.md' })).toBeNull()

  // Filtered select-all only toggles visible rows and preserves hidden selections.
  const selectAllVisible = screen.getByRole('checkbox', { name: en['git.selectAllVisible'] }) as HTMLInputElement
  expect(selectAllVisible.checked).toBe(false)
  expect(selectAllVisible.indeterminate).toBe(false)
  fireEvent.click(selectAllVisible)
  expect(selectAllVisible.checked).toBe(true)
  expect(screen.getByText('2 selected')).toBeTruthy()

  // Committing includes both the hidden and visible selected files in status order.
  fireEvent.change(screen.getByRole('textbox', { name: en['git.message'] }), { target: { value: 'Commit filtered + hidden' } })
  fireEvent.click(screen.getByRole('button', { name: en['git.commit'] }))
  await waitFor(() => {
    expect(f.commit).toHaveBeenCalledWith(status, ['src/ui/ChangesTab.tsx', 'README.md'], 'Commit filtered + hidden')
  })
})

it('disables select-all when filter has no matches and clears filter on Escape before closing', async () => {
  await fixture({
    ...STATUS,
    files: [
      { path: 'src/a.ts', originalPath: null, index: ' ', worktree: 'M', conflicted: false },
      { path: 'src/b.ts', originalPath: null, index: 'D', worktree: ' ', conflicted: false },
    ],
  })
  const filter = screen.getByRole('searchbox', { name: en['git.filterFiles'] })
  fireEvent.change(filter, { target: { value: 'nonexistent-xyz' } })
  expect(screen.getByText(en['git.noMatchingFiles'])).toBeTruthy()
  expect(screen.getByRole('checkbox', { name: en['git.selectAllVisible'] })).toHaveProperty('disabled', true)

  // First Escape clears filter without closing the dialog.
  fireEvent.keyDown(filter, { key: 'Escape' })
  expect(filter).toHaveProperty('value', '')
  expect(screen.getByRole('dialog', { name: en['git.title'] })).toBeTruthy()
  expect(screen.getByRole('checkbox', { name: 'src/a.ts' })).toBeTruthy()
})

it('blocks commit when conflicts exist, hides commit-and-push without remotes, and keeps independent push working', async () => {
  const conflictedStatus: ForgeGitStatus = {
    ...STATUS,
    remotes: [],
    files: [
      { path: 'src/conflict.ts', originalPath: null, index: 'U', worktree: 'U', conflicted: true },
    ],
  }
  await fixture(conflictedStatus)
  expect(screen.getByRole('alert').textContent).toContain(en['git.conflict'])
  expect(screen.getByText(en['git.noRemote'])).toBeTruthy()
  expect(screen.queryByRole('button', { name: en['git.commitPush'] })).toBeNull()
  expect(screen.getByRole('button', { name: en['git.push'] })).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'src/conflict.ts' }))
  fireEvent.change(screen.getByRole('textbox', { name: en['git.message'] }), { target: { value: 'Blocked by conflict' } })
  expect(screen.getByRole('button', { name: en['git.commit'] })).toHaveProperty('disabled', true)
})

it('separates upstream tracking from push remote and allows independent push without selecting files', async () => {
  const status: ForgeGitStatus = {
    ...STATUS,
    upstream: 'origin/main',
    ahead: 3,
    behind: 1,
    remotes: ['origin', 'upstream'],
  }
  const f = await fixture(status)
  expect(screen.getByRole('button', { name: /origin\/main/ })).toBeTruthy()
  // Switch push remote without altering upstream tracking text.
  fireEvent.click(screen.getByRole('button', { name: 'Push to origin' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'upstream' }))
  expect(screen.getByRole('button', { name: /origin\/main/ })).toBeTruthy()
  // Push without selecting any file.
  fireEvent.click(screen.getByRole('button', { name: en['git.push'] }))
  await waitFor(() => { expect(f.push).toHaveBeenCalledWith(status, 'upstream') })
})

it('never presents a status read failure as a clean working tree', async () => {
  const f = await fixture({ ...STATUS, files: [] })
  f.read.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/bad-request', 'git died', {}) })
  fireEvent.click(screen.getByRole('button', { name: en['diff.refresh'] }))
  await screen.findByRole('alert')
  expect(screen.queryByText(en['git.clean'])).toBeNull()
})
