/** Windows taskbar overlay bitmap. Pixel-aligned strokes keep two digits readable at 100% scale. */
const glyphs: Record<string, readonly number[]> = {
  '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7], '4': [5, 5, 7, 1, 1], '5': [7, 4, 7, 1, 7],
  '6': [7, 4, 7, 5, 7], '7': [7, 1, 2, 2, 2], '8': [7, 5, 7, 5, 7],
  '9': [7, 5, 7, 1, 7], '+': [0, 2, 7, 2, 0],
}

const BADGE_BG = 0xff111111
const BADGE_FG = 0xffffffff

/**
 * @param label - empty for a dot, or the capped decimal count.
 * @param tray - optional 16px BGRA copy of the existing Windows tray icon.
 * @returns a 16px premultiplied BGRA bitmap.
 */
export function taskBadge(label: string, tray?: Buffer): Buffer {
  const pixels = tray ?? Buffer.alloc(16 * 16 * 4)
  const center = tray ? 12 : 8
  const radius = label ? 8 : 4
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center)
      if (distance > radius) continue
      const color = distance > radius - 0.75 ? BADGE_FG : BADGE_BG
      pixels.writeUInt32LE(color, 4 * (y * 16 + x))
    }
  }
  const scale = label.length === 1 ? 2 : 1
  const start = Math.floor((16 - (label.length * 4 - 1) * scale) / 2)
  for (let i = 0; i < label.length; i++) {
    const ch = label[i]
    const glyph = ch === undefined ? undefined : glyphs[ch]
    if (!glyph) continue
    for (let y = 0; y < 10; y++) {
      const row = glyph[Math.floor(y / 2)] ?? 0
      for (let x = 0; x < 3 * scale; x++) {
        if (!(row & (4 >> Math.floor(x / scale)))) continue
        pixels.writeUInt32LE(BADGE_FG, ((y + 3) * 16 + start + i * 4 * scale + x) * 4)
      }
    }
  }
  return pixels
}
