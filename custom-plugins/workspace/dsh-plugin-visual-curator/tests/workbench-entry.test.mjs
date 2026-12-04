/** Chunk transport failures leave the lightweight entry available for retry. */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')

test('the unopened entry shares one lazy page, retries failed loading, and retains its injected actions', async () => {
  const compiled = await build({
    stdin: { contents: "export {WorkbenchEntry} from './src/client/workbench-entry.tsx'; export {sharedPreviewLoader} from './src/client/preview-loader.ts'; export {createReferencePreview} from './src/client/reference-preview.tsx'; export * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'", resolveDir: root, loader: 'ts' },
    outfile: resolve(root, 'tests/workbench-entry-memory.cjs'), bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty', '.webp': 'empty' },
    plugins: [{ name: 'lazy-page-transport', setup(api) {
      api.onLoad({ filter: /src[\\/]client[\\/]lazy-workbench\.tsx$/ }, () => ({ contents: 'export function createWorkbenchPage(loadPreview){return globalThis.__visualCuratorChunkFactory(loadPreview)}', loader: 'js' }))
      api.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives\/client$/ }, () => ({ path: 'entry-controls', namespace: 'entry-controls' }))
      api.onLoad({ filter: /.*/, namespace: 'entry-controls' }, () => ({ contents: "export {Button} from '@deepseek-ai/dsh-client-ui-primitives/src/client/Button.tsx'; export {StateDot} from '@deepseek-ai/dsh-client-ui-primitives/src/client/StateDot.tsx'", loader: 'js', resolveDir: root }))
    } }],
  })
  const filename = resolve(root, 'tests/workbench-entry-memory.cjs'), capsule = new Module(filename)
  capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles[0].text, filename)
  const { WorkbenchEntry, sharedPreviewLoader, createReferencePreview, ui } = capsule.exports
  const keys = ['window', 'document', 'HTMLElement', 'Element', 'getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT', '__visualCuratorChunkFactory']
  const before = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  let attempts = 0
  const seen = []
  const actions = { retained: true }
  const props = { actions, t: key => key }
  const Page = value => { seen.push(value); return React.createElement('p', { 'data-workbench-ready': '' }, 'Workbench ready') }
  globalThis.__visualCuratorChunkFactory = loadPreview => {
    attempts++
    assert.equal(loadPreview, sharedPreviewLoader.load, 'the chunk receives the entry-owned loader rather than another singleton')
    if (attempts === 1) throw new Error('Isolated first chunk failure')
    return Page
  }
  assert.equal(attempts, 0, 'importing and registering an entry does not initialize its page')
  const rendered = createRoot(document.getElementById('root'))
  try {
    act(() => rendered.render(React.createElement(React.Fragment, null, React.createElement(WorkbenchEntry, { ...props, key: 'one' }), React.createElement(WorkbenchEntry, { ...props, key: 'two' }))))
    assert.equal(document.querySelectorAll('.vc-entry-loading').length, 2)
    await act(async () => { await Promise.resolve() })
    assert.equal(attempts, 1, 'concurrent entries share page initialization')
    assert.equal(document.querySelectorAll('[role=alert]').length, 2)
    assert.match(document.body.textContent, /workbenchLoadError/)
    await act(async () => { for (const button of document.querySelectorAll('button')) button.click() })
    assert.equal(attempts, 2)
    assert.equal(document.querySelectorAll('[data-workbench-ready]').length, 2)
    assert.ok(seen.every(value => value.actions === actions && value.t === props.t))

    globalThis.IntersectionObserver = class {
      constructor(receive) { this.receive = receive }
      observe(target) { this.receive([{ target, isIntersecting: true, time: performance.now() }]) }
      unobserve() {}
      disconnect() {}
    }
    const reads = []
    let released = 0
    const Preview = createReferencePreview(React, ui, async (src, signal) => {
      reads.push({ src, signal })
      return { url: 'blob:entry-owned-preview', release() { released++ } }
    })
    await act(async () => rendered.render(React.createElement(Preview, { src: 'https://isolated.example/thumbnail', href: 'https://isolated.example/full', alt: 'Saved reference', width: 40, height: 20, refreshKey: 0, t: props.t })))
    assert.equal(reads.length, 1)
    assert.equal(reads[0].src, 'https://isolated.example/thumbnail')
    assert.ok(document.querySelector('img[src="blob:entry-owned-preview"]'))
    act(() => rendered.render(null))
    assert.equal(reads[0].signal.aborted, true)
    assert.equal(released, 1, 'the deferred view releases the shared preview lease on unmount')
  } finally {
    act(() => rendered.unmount())
    await sharedPreviewLoader.dispose()
    dom.window.close()
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      if (!descriptor) delete globalThis[key]
    }
  }
})
