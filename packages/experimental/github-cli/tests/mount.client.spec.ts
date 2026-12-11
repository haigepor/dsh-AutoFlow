// @vitest-environment jsdom
/** The plugin's bundle details section loads status and exposes the three route actions. */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { afterEach, expect, it, vi } from 'vitest'
import { inject, mountGitHubCli } from '../src/client/mount.ts'

const roots: Context[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => root.fiber.dispose()))
  vi.unstubAllGlobals()
})

const STATUS = {
  platform: 'win32', installed: false, version: null, path: null, authenticated: false, account: null,
  message: null, installable: true, loginCommand: '"gh" auth login --hostname github.com --git-protocol https --web',
  docsUrl: 'https://github.com/cli/cli#installation',
}

async function bench(body: unknown = STATUS, ok = true) {
  const ctx = new Context()
  roots.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.slots.register({ name: 'root', children: { 'plugins.bundle.config': { kind: 'keyed', scope: 'root' } } } as never, () => null)
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status: ok ? 200 : 500 }))
  vi.stubGlobal('fetch', fetch)
  mountGitHubCli(ctx)
  return { ctx, fetch }
}

function faceOf(ctx: Context) {
  const entry = ctx.slots.entries('plugins.bundle.config')[0]
  if (entry === undefined || typeof entry.inject !== 'function') throw new Error('section did not register')
  return entry.inject() as {
    hooks: { status: { getSnapshot(): unknown }; error: { getSnapshot(): unknown } }
    refresh: () => Promise<void>
    install: () => Promise<unknown>
    login: () => Promise<unknown>
  }
}

it('registers the section, reads status, and forwards the install and login actions', async () => {
  const b = await bench()
  expect(inject).toEqual(['slots', 'locale'])
  const face = faceOf(b.ctx)
  await face.refresh()
  expect(face.hooks.status.getSnapshot()).toMatchObject({ installed: false })
  await face.install()
  await face.login()
  expect(b.fetch.mock.calls.map(call => call[0])).toEqual([
    '/github-cli/status', '/github-cli/status', '/github-cli/install', '/github-cli/login',
  ])
})

it('shows a route failure as the error store value', async () => {
  const b = await bench({ message: 'network down' }, false)
  const face = faceOf(b.ctx)
  await face.refresh()
  expect(face.hooks.error.getSnapshot()).toBe('network down')
})
