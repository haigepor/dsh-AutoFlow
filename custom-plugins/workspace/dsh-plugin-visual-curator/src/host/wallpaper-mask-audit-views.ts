/** Source-aligned mask context and point patches remove unrelated image area from semantic auditing. */
import sharp from 'sharp'
import { wallpaperMaskPointId, type WallpaperMaskAuditPoint, type WallpaperMaskFrameGap } from './wallpaper-mask-repair.ts'

/** @param source Immutable original pixels. @param geometry Original dimensions. @param entities Current masks, their diagnostic pixels, protected extent and proposed positives. @param policy Frozen diagnostic dimensions. @param expectedExtents Visible entity extents declared before local segmentation, so missing parts stay in view. @param frameGaps Declared source-frame contacts missing from the masks. @returns Bounded context and pixel sheets, including four mask-extrema probes that do not establish source ownership, with original coordinate mappings. */
export async function wallpaperMaskAuditViews(source: Uint8Array, geometry: { width: number; height: number }, entities: readonly { entityId: string; overlay: Uint8Array; mask: Uint8Array; rect: { x: number; y: number; width: number; height: number }; positive: readonly { x: number; y: number }[] }[], policy: { maxDimension: number; pointRadiusPixels: number }, expectedExtents: readonly { x: number; y: number; width: number; height: number }[], frameGaps: readonly WallpaperMaskFrameGap[] = []) {
  const width = geometry.width, height = geometry.height, pad = policy.pointRadiusPixels
  const sourcePixels = await sharp(source).removeAlpha().toColourspace('srgb').raw().toBuffer()
  const maskEntities = await Promise.all(entities.map(async entity => ({ ...entity, pixels: await sharp(entity.mask).removeAlpha().greyscale().raw().toBuffer() })))
  const extents = [...expectedExtents, ...entities.map(entity => entity.rect)]
  const left = Math.max(0, Math.floor(Math.min(...extents.map(rect => rect.x)) * width) - pad), top = Math.max(0, Math.floor(Math.min(...extents.map(rect => rect.y)) * height) - pad)
  const right = Math.min(width, Math.ceil(Math.max(...extents.map(rect => rect.x + rect.width)) * width) + pad), bottom = Math.min(height, Math.ceil(Math.max(...extents.map(rect => rect.y + rect.height)) * height) + pad)
  const crop = { left, top, width: right - left, height: bottom - top }, labelHeight = 26
  const points: WallpaperMaskAuditPoint[] = entities.flatMap(entity => entity.positive.map(point => ({ pointId: wallpaperMaskPointId(entity.entityId, point), entityId: entity.entityId, point })))
  const samples = [...points.map(point => ({ ...point, purpose: 'positive' as const })), ...maskEntities.flatMap(entity => {
    let left = width, right = -1, top = height, bottom = -1
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (entity.pixels[y * width + x] === 255) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y) }
    if (right < 0) return []
    const middleX = (left + right) / 2, middleY = (top + bottom) / 2
    let leftY = top, rightY = top, topX = left, bottomX = left
    for (let y = top; y <= bottom; y++) {
      if (entity.pixels[y * width + left] === 255 && (entity.pixels[leftY * width + left] !== 255 || Math.abs(y - middleY) < Math.abs(leftY - middleY))) leftY = y
      if (entity.pixels[y * width + right] === 255 && (entity.pixels[rightY * width + right] !== 255 || Math.abs(y - middleY) < Math.abs(rightY - middleY))) rightY = y
    }
    for (let x = left; x <= right; x++) {
      if (entity.pixels[top * width + x] === 255 && (entity.pixels[top * width + topX] !== 255 || Math.abs(x - middleX) < Math.abs(topX - middleX))) topX = x
      if (entity.pixels[bottom * width + x] === 255 && (entity.pixels[bottom * width + bottomX] !== 255 || Math.abs(x - middleX) < Math.abs(bottomX - middleX))) bottomX = x
    }
    return [{ edge: 'left', x: Math.max(0, left - 1), y: leftY }, { edge: 'right', x: Math.min(width - 1, right + 1), y: rightY }, { edge: 'top', x: topX, y: Math.max(0, top - 1) }, { edge: 'bottom', x: bottomX, y: Math.min(height - 1, bottom + 1) }].map(sample => ({ pointId: `${entity.entityId}:edge:${sample.edge}:${sample.x}:${sample.y}`, entityId: entity.entityId, point: { x: (sample.x + 0.5) / width, y: (sample.y + 0.5) / height }, purpose: 'boundary' as const }))
  })]
  const tile = Math.min(Math.floor(policy.maxDimension / 3), Math.floor(policy.maxDimension / entities.length) - labelHeight)
  const sourceRect = { x: left / width, y: top / height, width: crop.width / width, height: crop.height / height }
  const contextParts = [], contextPanels = []
  for (const [row, entity] of entities.entries()) for (const [column, panel] of [{ role: 'original-color', bytes: source }, { role: 'overlay', bytes: entity.overlay }, { role: 'binary-mask', bytes: entity.mask }].entries()) {
    const image = await sharp(panel.bytes).extract(crop).resize({ width: tile, height: tile, fit: 'inside', kernel: panel.role === 'binary-mask' ? 'nearest' : 'lanczos3' }).png().toBuffer({ resolveWithObject: true })
    const px = column * tile, py = row * (tile + labelHeight)
    contextParts.push({ input: image.data, left: px, top: py + labelHeight })
    const pointMarkers = samples.flatMap((point, index) => {
      if (panel.role !== 'original-color' || point.entityId !== entity.entityId) return []
      const x = Math.min(width - 1, Math.floor(point.point.x * width)), y = Math.min(height - 1, Math.floor(point.point.y * height))
      if (x < left || x >= right || y < top || y >= bottom) return []
      return [{ pointId: point.pointId, patch: index + 1, x: (x - left + 0.5) * image.info.width / crop.width - 0.5, y: (y - top + 0.5) * image.info.height / crop.height - 0.5 }]
    })
    if (pointMarkers.length) contextParts.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${image.info.width}" height="${image.info.height}">${pointMarkers.map(point => `<circle cx="${point.x}" cy="${point.y}" r="3" fill="none" stroke="cyan"/><text x="${point.x + 4}" y="${point.y - 4}" fill="white" stroke="black" stroke-width="2" paint-order="stroke" font-size="11">${point.patch}</text>`).join('')}</svg>`), left: px, top: py + labelHeight })
    contextParts.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${labelHeight}"><text x="2" y="18" fill="white" font-size="12">${entity.entityId.replace(/[&<>"']/g, '')} ${panel.role}</text></svg>`), left: px, top: py })
    contextPanels.push({ entityId: entity.entityId, role: panel.role, sourceRect, sheetRect: { x: px, y: py + labelHeight, width: image.info.width, height: image.info.height }, pointMarkers })
  }
  const context = await sharp({ create: { width: policy.maxDimension, height: entities.length * (tile + labelHeight), channels: 3, background: '#222222' } }).composite(contextParts).png().toBuffer()
  const contactCrops = []
  for (const entity of entities) for (const gap of frameGaps.filter(gap => gap.entityId === entity.entityId)) {
    const vertical = gap.edge === 'left' || gap.edge === 'right'
    const start = vertical ? top : left, end = vertical ? bottom : right
    const acrossStart = gap.edge === 'right' ? Math.max(0, Math.floor((entity.rect.x + entity.rect.width) * width) - pad) : gap.edge === 'bottom' ? Math.max(0, Math.floor((entity.rect.y + entity.rect.height) * height) - pad) : 0
    const acrossEnd = gap.edge === 'left' ? Math.min(width, Math.ceil(entity.rect.x * width) + pad) : gap.edge === 'top' ? Math.min(height, Math.ceil(entity.rect.y * height) + pad) : vertical ? width : height
    const count = Math.min(Math.max(1, Math.floor(9 / frameGaps.length)), Math.ceil((end - start) / Math.max(acrossEnd - acrossStart, Math.floor(policy.maxDimension / 3))))
    for (let index = 0; index < count; index++) {
      const a = start + Math.floor((end - start) * index / count), z = start + Math.floor((end - start) * (index + 1) / count)
      contactCrops.push({ entityId: gap.entityId, edge: gap.edge, crop: vertical ? { left: acrossStart, top: a, width: acrossEnd - acrossStart, height: z - a } : { left: a, top: acrossStart, width: z - a, height: acrossEnd - acrossStart } })
    }
  }
  const contactMappings = [], contactParts = []
  const contactColumns = Math.max(1, Math.ceil(Math.sqrt(contactCrops.length))), contactRows = Math.max(1, Math.ceil(contactCrops.length / contactColumns)), contactCell = Math.floor(policy.maxDimension / Math.max(contactColumns, contactRows)) - labelHeight
  for (const [index, detail] of contactCrops.entries()) {
    const column = index % contactColumns, row = Math.floor(index / contactColumns)
    const panel = await sharp(source).extract(detail.crop).resize({ width: contactCell, height: contactCell, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
    contactParts.push({ input: panel, left: column * contactCell, top: row * (contactCell + labelHeight) + labelHeight })
    contactParts.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${contactCell}" height="${labelHeight}"><text x="2" y="17" fill="white" font-size="12">${index + 1} ${detail.edge}</text></svg>`), left: column * contactCell, top: row * (contactCell + labelHeight) })
    contactMappings.push({ entityId: detail.entityId, edge: detail.edge, patch: index + 1, column, row, sourceRect: { x: detail.crop.left / width, y: detail.crop.top / height, width: detail.crop.width / width, height: detail.crop.height / height } })
  }
  const contacts = contactParts.length ? await sharp({ create: { width: contactColumns * contactCell, height: contactRows * (contactCell + labelHeight), channels: 3, background: '#222222' } }).composite(contactParts).png().toBuffer() : undefined
  if (!samples.length) return { context, contextPanels, contacts, contactMappings, patches: undefined, points, mappings: [], sourceRect }
  const columns = Math.min(3, samples.length), rows = Math.ceil(samples.length / columns), cell = Math.min(pad * 2 + 1, Math.floor(policy.maxDimension / (columns * 2)), Math.floor(policy.maxDimension / rows) - labelHeight), parts = [], mappings = []
  for (const [index, point] of samples.entries()) {
    const x = Math.min(width - 1, Math.floor(point.point.x * width)), y = Math.min(height - 1, Math.floor(point.point.y * height))
    const x0 = Math.max(0, x - pad), y0 = Math.max(0, y - pad), x1 = Math.min(width, x + pad + 1), y1 = Math.min(height, y + pad + 1)
    const entity = maskEntities.find(entity => entity.entityId === point.entityId)!
    const sourcePixel = [...sourcePixels.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)]
    const maskPixel = entity.pixels[y * width + x]
    const px = index % columns * cell * 2, py = Math.floor(index / columns) * (cell + labelHeight)
    const cx = (x - x0 + 0.5) * cell / (x1 - x0) - 0.5, cy = (y - y0 + 0.5) * cell / (y1 - y0) - 0.5
    for (const [column, input] of [{ bytes: sourcePixels, channels: 3 as const }, { bytes: entity.pixels, channels: 1 as const }].entries()) {
      const panel = await sharp(input.bytes, { raw: { width, height, channels: input.channels } }).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).resize(cell, cell, { kernel: column ? 'nearest' : 'lanczos3' }).png().toBuffer()
      const marked = await sharp(panel).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cell}" height="${cell}"><path d="M${cx - 7} ${cy}h4M${cx + 3} ${cy}h4M${cx} ${cy - 7}v4M${cx} ${cy + 3}v4" stroke="cyan" stroke-width="1"/></svg>`) }]).png().toBuffer()
      parts.push({ input: marked, left: px + column * cell, top: py + labelHeight })
      parts.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cell}" height="${labelHeight}"><text x="2" y="17" fill="white" font-size="12">${index + 1} ${column ? 'mask' : 'source'}</text></svg>`), left: px + column * cell, top: py })
    }
    mappings.push({ ...point, patch: index + 1, sourceRect: { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height }, sourcePixel: { x, y, rgb: sourcePixel, maskSelected: maskPixel === 255 }, column: index % columns, row: Math.floor(index / columns) })
  }
  const patches = await sharp({ create: { width: columns * cell * 2, height: rows * (cell + labelHeight), channels: 3, background: '#222222' } }).composite(parts).png().toBuffer()
  return { context, contextPanels, contacts, contactMappings, patches, points, mappings, sourceRect }
}
