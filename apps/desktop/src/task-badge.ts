/** Anti-aliased Windows taskbar overlay and tray badge renderer using 4x4 supersampled vector primitives. */

type SegmentPrimitive = readonly ['seg', number, number, number, number]
type ArcPrimitive = readonly ['arc', number, number, number, number, number, number]
type GlyphPrimitive = SegmentPrimitive | ArcPrimitive

const PI = Math.PI
const TAU = PI * 2

/** Normalized [0..1] x [0..1] geometric vector strokes for crisp anti-aliased numerals at any scale. */
const VECTOR_GLYPHS: Record<string, readonly GlyphPrimitive[]> = {
  '0': [
    ['arc', 0.5, 0.32, 0.3, 0.24, PI, TAU],
    ['arc', 0.5, 0.68, 0.3, 0.24, 0, PI],
    ['seg', 0.2, 0.32, 0.2, 0.68],
    ['seg', 0.8, 0.32, 0.8, 0.68],
  ],
  '1': [
    ['seg', 0.52, 0.14, 0.52, 0.86],
    ['seg', 0.27, 0.3, 0.52, 0.14],
    ['seg', 0.27, 0.86, 0.77, 0.86],
  ],
  '2': [
    ['arc', 0.5, 0.34, 0.29, 0.22, -PI * 0.92, PI * 0.18],
    ['seg', 0.76, 0.44, 0.21, 0.86],
    ['seg', 0.21, 0.86, 0.8, 0.86],
  ],
  '3': [
    ['arc', 0.48, 0.31, 0.29, 0.19, -PI * 0.88, PI * 0.48],
    ['arc', 0.48, 0.68, 0.31, 0.21, -PI * 0.48, PI * 0.88],
  ],
  '4': [
    ['seg', 0.65, 0.14, 0.18, 0.64],
    ['seg', 0.18, 0.64, 0.83, 0.64],
    ['seg', 0.65, 0.14, 0.65, 0.86],
  ],
  '5': [
    ['seg', 0.76, 0.15, 0.26, 0.15],
    ['seg', 0.26, 0.15, 0.23, 0.48],
    ['arc', 0.49, 0.66, 0.3, 0.22, -PI * 0.68, PI * 0.86],
  ],
  '6': [
    ['arc', 0.54, 0.36, 0.3, 0.24, PI * 0.96, PI * 1.78],
    ['seg', 0.24, 0.36, 0.24, 0.65],
    ['arc', 0.51, 0.65, 0.27, 0.22, 0, TAU],
  ],
  '7': [
    ['seg', 0.2, 0.15, 0.8, 0.15],
    ['seg', 0.8, 0.15, 0.4, 0.86],
  ],
  '8': [
    ['arc', 0.5, 0.31, 0.26, 0.19, 0, TAU],
    ['arc', 0.5, 0.67, 0.29, 0.21, 0, TAU],
  ],
  '9': [
    ['arc', 0.49, 0.35, 0.27, 0.22, 0, TAU],
    ['seg', 0.76, 0.35, 0.76, 0.64],
    ['arc', 0.46, 0.64, 0.3, 0.24, -PI * 0.04, PI * 0.78],
  ],
  '+': [
    ['seg', 0.5, 0.26, 0.5, 0.74],
    ['seg', 0.22, 0.5, 0.78, 0.5],
  ],
}

const SUPERSAMPLE = 4
const SUBPIXEL_SAMPLES = SUPERSAMPLE * SUPERSAMPLE

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

function segmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-8) return Math.hypot(px - x1, py - y1)
  const t = clamp01(((px - x1) * dx + (py - y1) * dy) / lenSq)
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

function normalizeAngleDelta(angle: number, start: number): number {
  let delta = (angle - start) % TAU
  if (delta < 0) delta += TAU
  return delta
}

function arcDistance(
  px: number,
  py: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  start: number,
  end: number,
): number {
  const span = end - start
  const nx = (px - cx) / rx
  const ny = (py - cy) / ry
  const theta = Math.atan2(ny, nx)
  const delta = span >= TAU - 1e-4 ? 0 : normalizeAngleDelta(theta, start)
  let closestAngle = theta
  if (span < TAU - 1e-4 && delta > span) {
    const distToEnd = delta - span
    const distToStart = TAU - delta
    closestAngle = distToEnd < distToStart ? end : start
  }
  const qx = cx + Math.cos(closestAngle) * rx
  const qy = cy + Math.sin(closestAngle) * ry
  return Math.hypot(px - qx, py - qy)
}

interface PlacedGlyph {
  readonly primitives: readonly GlyphPrimitive[]
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly halfStroke: number
}

function layoutGlyphs(label: string, size: number): readonly PlacedGlyph[] {
  if (!label) return []
  const chars = Array.from(label)
  const count = chars.length
  const glyphHeight = count === 1 ? size * 0.56 : count === 2 ? size * 0.46 : size * 0.36
  const glyphWidth = count === 1 ? size * 0.38 : count === 2 ? size * 0.3 : size * 0.22
  const gap = count === 1 ? 0 : count === 2 ? size * 0.04 : size * 0.025
  const strokeRatio = count === 1 ? 0.165 : count === 2 ? 0.175 : 0.185
  const totalWidth = count * glyphWidth + (count - 1) * gap
  const startX = (size - totalWidth) / 2
  const startY = (size - glyphHeight) / 2
  const placed: PlacedGlyph[] = []
  for (let i = 0; i < count; i++) {
    const ch = chars[i]
    const primitives = ch === undefined ? undefined : VECTOR_GLYPHS[ch]
    if (!primitives) continue
    placed.push({
      primitives,
      x: startX + i * (glyphWidth + gap),
      y: startY,
      width: glyphWidth,
      height: glyphHeight,
      halfStroke: (glyphHeight * strokeRatio) / 2,
    })
  }
  return placed
}

function insideGlyph(px: number, py: number, placed: readonly PlacedGlyph[]): boolean {
  for (const glyph of placed) {
    if (
      px < glyph.x - glyph.halfStroke
      || px > glyph.x + glyph.width + glyph.halfStroke
      || py < glyph.y - glyph.halfStroke
      || py > glyph.y + glyph.height + glyph.halfStroke
    ) continue
    const ux = (px - glyph.x) / glyph.width
    const uy = (py - glyph.y) / glyph.height
    const scaleX = glyph.width
    const scaleY = glyph.height
    for (const primitive of glyph.primitives) {
      let dist: number
      if (primitive[0] === 'seg') {
        dist = segmentDistance(
          ux * scaleX,
          uy * scaleY,
          primitive[1] * scaleX,
          primitive[2] * scaleY,
          primitive[3] * scaleX,
          primitive[4] * scaleY,
        )
      } else {
        dist = arcDistance(
          ux * scaleX,
          uy * scaleY,
          primitive[1] * scaleX,
          primitive[2] * scaleY,
          primitive[3] * scaleX,
          primitive[4] * scaleY,
          primitive[5],
          primitive[6],
        )
      }
      if (dist <= glyph.halfStroke) return true
    }
  }
  return false
}

/**
 * Render an anti-aliased Windows taskbar overlay or tray dot badge.
 * @param label - empty for a dot, or the capped decimal count (`1`–`99`, `99+`).
 * @param tray - optional premultiplied BGRA copy of the existing Windows tray icon (`size * size * 4` bytes).
 * @param size - square bitmap dimension in pixels (`16` default for tray compatibility, `32` recommended for HiDPI taskbar overlays).
 * @returns a premultiplied BGRA bitmap of `size × size` pixels.
 */
export function taskBadge(label: string, tray?: Buffer, size = 16): Buffer {
  const pixels = tray ?? Buffer.alloc(size * size * 4)
  const center = tray ? size * 0.75 : size * 0.5
  const outerRadius = label ? size * 0.48 : size * 0.26
  const ringThickness = Math.max(0.85, size * 0.062)
  const innerRadius = outerRadius - ringThickness
  const placed = layoutGlyphs(label, size)

  const bgChannel = 0x11
  const fgChannel = 0xff

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Fast reject pixels strictly outside the badge bounding radius.
      const coarse = Math.hypot(x + 0.5 - center, y + 0.5 - center)
      if (coarse > outerRadius + 1.2) continue

      let outerHits = 0
      let whiteHits = 0
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        const py = y + (sy + 0.5) / SUPERSAMPLE
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const px = x + (sx + 0.5) / SUPERSAMPLE
          const dist = Math.hypot(px - center, py - center)
          if (dist > outerRadius) continue
          outerHits++
          if (dist > innerRadius || insideGlyph(px, py, placed)) whiteHits++
        }
      }
      if (outerHits === 0) continue

      const srcAlpha = outerHits / SUBPIXEL_SAMPLES
      const whiteFrac = whiteHits / outerHits
      const srcLum = bgChannel + (fgChannel - bgChannel) * whiteFrac
      const offset = (y * size + x) * 4

      if (tray) {
        const dstB = pixels[offset] ?? 0
        const dstG = pixels[offset + 1] ?? 0
        const dstR = pixels[offset + 2] ?? 0
        const dstA = (pixels[offset + 3] ?? 0) / 255
        const inv = 1 - srcAlpha
        const outA = srcAlpha + dstA * inv
        pixels[offset] = Math.round(srcLum * srcAlpha + dstB * inv)
        pixels[offset + 1] = Math.round(srcLum * srcAlpha + dstG * inv)
        pixels[offset + 2] = Math.round(srcLum * srcAlpha + dstR * inv)
        pixels[offset + 3] = Math.round(outA * 255)
      } else {
        const premul = Math.round(srcLum * srcAlpha)
        pixels[offset] = premul
        pixels[offset + 1] = premul
        pixels[offset + 2] = premul
        pixels[offset + 3] = Math.round(srcAlpha * 255)
      }
    }
  }
  return pixels
}
