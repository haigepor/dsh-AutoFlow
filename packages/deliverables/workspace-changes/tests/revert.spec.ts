import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
/** A rewind restores the target Turn's starting worktree without touching earlier turns. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { SessionId } from '@deepseek-ai/dsh-session'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as WorkspaceChanges from '../src/index.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import { endTurn, git, mutate, scratchDir, settle, startTurn } from './support.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

async function boot() {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalFileSystem)
  await ctx.plugin(WorkspaceChanges, {} as WorkspaceChanges.Config)
  return ctx
}

describe('workspace revert', () => {
  it('restores from the target turn start and preserves earlier changes', async () => {
    const cwd = await scratchDir('dsh-workspace-revert-', cleanups)
    git(cwd, 'init', '-q', '-b', 'main')
    await writeFile(join(cwd, 'a.txt'), 'base\n')
    await writeFile(join(cwd, 'b.txt'), 'base-b\n')
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-q', '-m', 'init')
    const ctx = await boot()
    const signal = new AbortController().signal
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('revert'), meta: { cwd } })

    startTurn(session, 1)
    await settle(ctx, session)
    await mutate(ctx, session, 1, 'write', { file_path: 'a.txt', content: 'turn-1\n' }, 'a.txt',
      () => writeFile(join(cwd, 'a.txt'), 'turn-1\n'))
    endTurn(session, 1)
    await settle(ctx, session)

    startTurn(session, 2)
    await settle(ctx, session)
    await mutate(ctx, session, 2, 'write', { file_path: 'a.txt', content: 'turn-2\n' }, 'a.txt',
      () => writeFile(join(cwd, 'a.txt'), 'turn-2\n'))
    await mutate(ctx, session, 2, 'write', { file_path: 'b.txt', content: 'turn-2-b\n' }, 'b.txt',
      () => writeFile(join(cwd, 'b.txt'), 'turn-2-b\n'))
    endTurn(session, 2)
    await settle(ctx, session)

    const plan = await ctx.workspaceChanges.prepareRevert(session.id, 2, signal)
    expect(plan?.files.map(file => file.display)).toEqual(['a.txt', 'b.txt'])
    await ctx.workspaceChanges.applyRevert(plan!, signal)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('turn-1\n')
    expect(await readFile(join(cwd, 'b.txt'), 'utf8')).toBe('base-b\n')
  }, 20_000)
})
