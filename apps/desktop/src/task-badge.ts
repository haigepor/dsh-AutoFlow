/** Windows overlay bitmaps use the isolated preload's system fonts, independent of page zoom. */
import type { TaskAttention } from '@deepseek-ai/dsh-client-ui-settings-general/types'

export const badgeScales = [1, 1.5, 2, 3] as const
const charcoal = '#1f2229'

/** @param state - unread total and display preference. @returns a bounded label, empty for a dot, absent to clear. */
export function badgeLabel(state: Pick<TaskAttention, 'count' | 'badge'>): string | undefined {
  if (!state.count || state.badge === 'off') return undefined
  if (state.badge === 'dot') return ''
  return state.count > 99 ? '99+' : String(state.count)
}

/** @param label - bounded badge text. @returns PNG data URLs in ascending scale order. */
export function drawBadge(label: string): string[] {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Task badge canvas unavailable')
  return badgeScales.map((scale) => {
    const size = 16 * scale
    canvas.width = canvas.height = size
    const center = size / 2
    ctx.fillStyle = charcoal
    ctx.beginPath()
    ctx.arc(center, center, label ? center : 5 * scale, 0, 2 * Math.PI)
    ctx.fill()
    if (label) {
      let em = 13
      if (label.length === 2) em = 11
      if (label.length === 3) em = 8
      ctx.font = `400 ${em * scale}px "Segoe UI", sans-serif`
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      const metrics = ctx.measureText(label)
      const baseline = center + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2
      ctx.fillText(label, center, Math.round(baseline), 13.5 * scale)
    }
    return canvas.toDataURL()
  })
}

/** @param tray - premultiplied 16px BGRA icon. @returns a copy with a charcoal corner dot. */
export function trayBadge(tray: Buffer): Buffer {
  const out = Buffer.from(tray)
  const bgra = [0x29, 0x22, 0x1f, 0xff]
  for (let y = 8; y < 16; y++) {
    for (let x = 8; x < 16; x++) {
      const coverage = Math.max(0, Math.min(1, 3.7 - Math.hypot(x - 11.7, y - 11.7)))
      const offset = (y * 16 + x) * 4
      for (const [channel, value] of bgra.entries()) {
        out[offset + channel] = Math.round(value * coverage + tray.readUInt8(offset + channel) * (1 - coverage))
      }
    }
  }
  return out
}
