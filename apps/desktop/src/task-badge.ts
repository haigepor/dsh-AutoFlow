/**
 * Multi-DPI Windows taskbar overlay badge renderer (PNG + BGRA tray dot).
 * Renders a crisp macOS/Windows-style red disc (#FF3B30) with pure white
 * anti-aliased SDF centerline numerals, matching Kettu's badge-image approach.
 */
import { deflateSync } from 'node:zlib'

type Point = readonly [number, number]
type Stroke = readonly Point[]

/** Standard notification red matching macOS Dock & Kettu's Windows badge. */
const DISC_RGB = [0xff, 0x3b, 0x30] as const
const INK_RGB = [0xff, 0xff, 0xff] as const
const GLYPH_WIDTH = 0.6

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Point[] {
  const steps = Math.max(4, Math.ceil(Math.abs(to - from) / 15))
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180
    return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)] as const
  })
}

const GLYPHS: Readonly<Record<string, readonly Stroke[]>> = {
  '0': [arc(0.3, 0.5, 0.22, 0.4, 0, 360)],
  '1': [[[0.14, 0.22], [0.34, 0.1], [0.34, 0.9]]],
  '2': [[...arc(0.3, 0.32, 0.22, 0.22, 200, 400), [0.08, 0.9], [0.52, 0.9]]],
  '3': [arc(0.28, 0.29, 0.2, 0.19, 210, 450), arc(0.28, 0.69, 0.23, 0.21, 270, 510)],
  '4': [[[0.42, 0.9], [0.42, 0.1], [0.06, 0.66], [0.56, 0.66]]],
  '5': [[[0.5, 0.1], [0.14, 0.1], [0.12, 0.46], ...arc(0.3, 0.64, 0.22, 0.26, 235, 515)]],
  '6': [arc(0.3, 0.66, 0.22, 0.24, 0, 360), arc(0.5, 0.62, 0.42, 0.52, 180, 260)],
  '7': [[[0.06, 0.1], [0.54, 0.1], [0.22, 0.9]]],
  '8': [arc(0.3, 0.29, 0.19, 0.19, 0, 360), arc(0.3, 0.69, 0.23, 0.21, 0, 360)],
  '9': [arc(0.3, 0.34, 0.22, 0.24, 0, 360), arc(0.1, 0.38, 0.42, 0.52, 0, 80)],
  '+': [
    [[0.3, 0.27], [0.3, 0.73]],
    [[0.07, 0.5], [0.53, 0.5]],
  ],
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function distanceToSegment(px: number, py: number, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared === 0
    ? 0
    : clamp01(((px - a[0]) * dx + (py - a[1]) * dy) / lengthSquared)
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy))
}

/**
 * Render straight (non-premultiplied) RGBA pixels of a `size` × `size` badge.
 * Empty `label` renders a compact red dot; numeric labels render a red disc with crisp white digits.
 * @param label - `""` for dot mode, `"1"`..`"99"`, or `"99+"`.
 * @param size - square bitmap dimension in pixels.
 * @returns straight RGBA pixel buffer (`size * size * 4` bytes).
 */
export function renderBadgeRgba(label: string, size: number): Buffer {
  const chars = Array.from(label)
  const glyphHeightRatio = chars.length <= 1 ? 0.58 : chars.length === 2 ? 0.46 : 0.36
  const glyphHeight = size * glyphHeightRatio
  const glyphWidth = glyphHeight * GLYPH_WIDTH
  const gap = glyphHeight * (chars.length >= 3 ? 0.02 : 0.04)
  const textWidth = chars.length * glyphWidth + Math.max(0, chars.length - 1) * gap
  const left = (size - textWidth) / 2
  const top = (size - glyphHeight) / 2
  const halfStroke = (glyphHeight * (chars.length >= 3 ? 0.16 : 0.18)) / 2
  const segments: [Point, Point][] = []
  chars.forEach((char, index) => {
    const x0 = left + index * (glyphWidth + gap)
    for (const stroke of GLYPHS[char] ?? []) {
      const points = stroke.map(([x, y]) => [x0 + x * glyphHeight, top + y * glyphHeight] as const)
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]
        const b = points[i]
        if (a && b) segments.push([a, b])
      }
    }
  })

  const pixels = Buffer.alloc(size * size * 4)
  const center = size / 2
  const radius = chars.length === 0 ? size * 0.36 : size / 2 - 0.25
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const disc = clamp01(radius - Math.hypot(px - center, py - center) + 0.5)
      if (disc === 0) continue
      let ink = 0
      if (segments.length > 0) {
        let nearest = Infinity
        for (const [a, b] of segments) {
          const d = distanceToSegment(px, py, a, b)
          if (d < nearest) nearest = d
        }
        ink = clamp01(halfStroke - nearest + 0.5)
      }
      const offset = (y * size + x) * 4
      pixels[offset] = Math.round(DISC_RGB[0] + (INK_RGB[0] - DISC_RGB[0]) * ink)
      pixels[offset + 1] = Math.round(DISC_RGB[1] + (INK_RGB[1] - DISC_RGB[1]) * ink)
      pixels[offset + 2] = Math.round(DISC_RGB[2] + (INK_RGB[2] - DISC_RGB[2]) * ink)
      pixels[offset + 3] = Math.round(disc * 255)
    }
  }
  return pixels
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

/**
 * Encode a `size` × `size` badge as an 8-bit RGBA PNG buffer for `nativeImage.createFromBuffer`.
 * @param label - `""` for dot mode, `"1"`..`"99"`, or `"99+"`.
 * @param size - square icon dimension in pixels (e.g. 16, 24, 32, 48).
 * @returns PNG bytes ready for Electron `nativeImage`.
 */
export function encodeBadgePng(label: string, size: number): Buffer {
  const rgba = renderBadgeRgba(label, size)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  const stride = size * 4 + 1
  const rows = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    rgba.copy(rows, y * stride + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * Render a premultiplied BGRA bitmap for a standalone overlay or composite a crisp red
 * attention dot onto an existing 16×16 BGRA tray icon buffer.
 * @param label - `""` for dot mode, `"1"`..`"99"`, or `"99+"`.
 * @param tray - optional 16×16 BGRA tray bitmap to decorate with a corner red dot.
 * @param size - square pixel dimension for standalone rendering (defaults to 16).
 * @returns premultiplied BGRA buffer suitable for `nativeImage.createFromBitmap`.
 */
export function taskBadge(label: string, tray?: Buffer, size = 16): Buffer {
  if (tray) {
    const out = Buffer.from(tray)
    const cx = 12.2
    const cy = 12.2
    const r = 3.2
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const cov = clamp01(r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5)
        if (cov === 0) continue
        const i = (y * 16 + x) * 4
        const dstB = out[i] ?? 0
        const dstG = out[i + 1] ?? 0
        const dstR = out[i + 2] ?? 0
        const dstA = (out[i + 3] ?? 0) / 255
        const outA = cov + dstA * (1 - cov)
        out[i] = Math.round(DISC_RGB[2] * cov + dstB * (1 - cov))
        out[i + 1] = Math.round(DISC_RGB[1] * cov + dstG * (1 - cov))
        out[i + 2] = Math.round(DISC_RGB[0] * cov + dstR * (1 - cov))
        out[i + 3] = Math.round(outA * 255)
      }
    }
    return out
  }
  const rgba = renderBadgeRgba(label, size)
  const out = Buffer.alloc(size * size * 4)
  for (let i = 0; i < rgba.length; i += 4) {
    const a = (rgba[i + 3] ?? 0) / 255
    out[i] = Math.round((rgba[i + 2] ?? 0) * a)
    out[i + 1] = Math.round((rgba[i + 1] ?? 0) * a)
    out[i + 2] = Math.round((rgba[i] ?? 0) * a)
    out[i + 3] = rgba[i + 3] ?? 0
  }
  return out
}
