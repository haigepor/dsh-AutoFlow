// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { applyIndexInjections } from '../src/apply-injections.ts'

afterEach(() => { document.head.replaceChildren(); document.body.replaceChildren() })

it('offers preload hints before awaiting the bootstrap script without executing them', async () => {
  const calls: string[] = []
  const preload = vi.fn((src: string) => { calls.push(`preload:${src}`) })
  const loadScript = vi.fn(async (src: string) => { calls.push(`load:${src}`) })
  await applyIndexInjections([
    { kind: 'script-preload', src: '/application.js' },
    { kind: 'script-src', placement: 'head', src: '/bootstrap.js' },
  ], loadScript, preload)
  expect(calls).toEqual(['preload:/application.js', 'load:/bootstrap.js'])
  expect(loadScript).toHaveBeenCalledOnce()
})

it('leaves preload transport to the carrier when no hint callback is supplied', async () => {
  const loadScript = vi.fn(async () => {})
  await applyIndexInjections([{ kind: 'script-preload', src: '/application.js' }], loadScript)
  expect(loadScript).not.toHaveBeenCalled()
  expect(document.querySelector('link[rel="preload"]')).toBeNull()
})
