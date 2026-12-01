/** Detached application launch environment and settlement. */
import { ChildProcess, spawn } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { launchDetachedApp } from '../src/resolver.ts'

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  spawn: vi.fn(),
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(spawn).mockReset()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it.each([
  { name: 'drops inherited Electron Node mode for a GUI launch', inherited: 'ELECTRON_RUN_AS_NODE', env: undefined },
  { name: 'allows explicit Electron Node mode', inherited: 'electron_run_as_node', env: { ELECTRON_RUN_AS_NODE: '1' } },
])('$name', async ({ inherited, env }) => {
  vi.stubEnv(inherited, '1')
  const child = new ChildProcess()
  vi.mocked(spawn).mockReturnValueOnce(child)

  const launched = launchDetachedApp('fixture-app', [], { watchMs: 100, env })
  child.emit('exit', 0, null)
  await launched

  const childEnvironment = vi.mocked(spawn).mock.lastCall?.[2]?.env
  expect(childEnvironment).toBeDefined()
  expect(childEnvironment).not.toHaveProperty('electron_run_as_node')
  expect(childEnvironment?.ELECTRON_RUN_AS_NODE).toBe(env?.ELECTRON_RUN_AS_NODE)
})

describe('launchDetachedApp watch window', () => {
  it.each(['exit 0', 'exit 3', 'error'] as const)('ignores late %s after unref without killing the child', async (event) => {
    vi.useFakeTimers()
    const child = new ChildProcess()
    const unref = vi.spyOn(child, 'unref')
    const kill = vi.spyOn(child, 'kill')
    vi.mocked(spawn).mockReturnValueOnce(child)
    try {
      const launched = launchDetachedApp('fixture-app', [], { watchMs: 100 })
      const fulfilled = vi.fn()
      const rejected = vi.fn()
      const observed = launched.then(fulfilled, rejected)

      await vi.advanceTimersByTimeAsync(99)
      expect(fulfilled).not.toHaveBeenCalled()
      expect(unref).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await expect(launched).resolves.toBeUndefined()
      await observed
      expect(fulfilled).toHaveBeenCalledExactlyOnceWith(undefined)
      expect(unref).toHaveBeenCalledTimes(1)
      expect(kill).not.toHaveBeenCalled()

      // emit() invokes the resolver's registered callback before returning.
      const handled = event === 'error'
        ? child.emit('error', new Error('late launcher error'))
        : child.emit('exit', event === 'exit 0' ? 0 : 3, null)
      expect(handled).toBe(true)
      expect(unref).toHaveBeenCalledTimes(1)
      expect(kill).not.toHaveBeenCalled()
      expect(rejected).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      child.removeAllListeners()
      vi.restoreAllMocks()
      vi.mocked(spawn).mockReset()
      vi.useRealTimers()
    }
  })
})
