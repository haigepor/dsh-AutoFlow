/** Display text preparation for model reasoning. */

/**
 * Omit a leading signature block from complete or streaming reasoning for display.
 * @param text - original complete or streaming reasoning.
 * @returns display text, or empty text when no displayable content is available.
 */
export function reasoningText(text: string): string {
  if (text[0] !== '<') return text
  const opening = '<signature>'
  if (opening.startsWith(text)) return ''
  if (!text.startsWith(opening)) return text
  const closing = '</signature>'
  const end = text.indexOf(closing, opening.length)
  if (end === -1) return ''
  let start = end + closing.length
  while (start < text.length) {
    if (text[start] === '\n') start++
    else if (text[start] === '\r' && text[start + 1] === '\n') start += 2
    else break
  }
  return text.slice(start)
}

const previewSegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * Flatten the latest reasoning paragraph and keep its trailing graphemes.
 * @param text - display text after signature removal.
 * @returns the latest visible paragraph, keeping its growing end on one line.
 */
export function liveReasoningPreview(text: string): string {
  const paragraph = text.trimEnd().slice(-1024).split(/\r?\n[\t ]*\r?\n/u).at(-1) ?? ''
  const line = paragraph.replaceAll('**', '').trim().replace(/^#{1,6}\s+/u, '').replace(/\s+/gu, ' ')
  if (line.length <= 160) return line
  const chars = Array.from(previewSegments.segment(line), part => part.segment)
  return chars.length <= 160 ? line : '…' + chars.slice(-159).join('')
}
