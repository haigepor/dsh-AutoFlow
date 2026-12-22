/* Load the worker bundle only on first use by a visible fence. */
import source from './highlight-worker.ts?raw'

/** @returns An independent tokenizer owned by the requesting viewport. */
export function createHighlightWorker(): Worker {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  try {
    return new Worker(url, { name: 'dsh-markdown-highlight' })
  } finally { URL.revokeObjectURL(url) }
}
