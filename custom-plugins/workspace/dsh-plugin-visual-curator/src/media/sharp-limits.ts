/** Shared libvips memory/thread bounds and heavy-render concurrency gate for Desktop Host stability. */
import sharp from 'sharp'

const DEFAULT_CACHE_MEMORY_MB = 32
const DEFAULT_CACHE_ITEMS = 16
const DEFAULT_SHARP_CONCURRENCY = 2
const DEFAULT_RENDER_SLOTS = 2

let configured = false

/** Apply bounded libvips cache and thread concurrency once per Host process to prevent Windows Electron native OOM/crashes. */
export function configureSharpLimits(): void {
  if (configured) return
  configured = true
  sharp.cache({ memory: DEFAULT_CACHE_MEMORY_MB, files: 0, items: DEFAULT_CACHE_ITEMS })
  sharp.concurrency(DEFAULT_SHARP_CONCURRENCY)
}

let activeRenders = 0
const renderWaiters: Array<() => void> = []

/** Run one heavy high-resolution sharp pipeline inside a bounded concurrency slot so simultaneous 1845x3280 RGBA buffers stay capped.
 * @param task Asynchronous sharp rendering operation.
 * @returns The operation's resolved value.
 */
export async function withSharpRenderSlot<T>(task: () => Promise<T>): Promise<T> {
  configureSharpLimits()
  if (activeRenders >= DEFAULT_RENDER_SLOTS) {
    await new Promise<void>(resolve => { renderWaiters.push(resolve) })
  }
  activeRenders++
  try {
    return await task()
  } finally {
    activeRenders--
    renderWaiters.shift()?.()
  }
}
