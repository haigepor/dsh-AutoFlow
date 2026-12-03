/** Stable Humation artwork selection and plate geometry for the shared agent avatar. */
import { manifest } from '@humation/assets-humation-1/embedded'

const hair = ['25212D', '48372F', '76533D', 'A66035', 'D6B26D', '716785']
const skin = ['F8E6D0', 'E9BB97', 'C99069', 'A96F50', '754A37']
const clothes = ['92B8BD', 'DFAE9F', 'B6AED5', 'DCC57E', '8BA998', 'E3DAD0']
const backgrounds = ['C8DBD7', 'E6D5C6', 'D8D2E7', 'E7DDBD', 'D1DCE9', 'E2CCD5']

/** Render-ready artwork; busy state never participates in identity selection. */
export interface AgentAvatarArtwork {
  selections: readonly string[]
  body: string
  head: string
  colors: { hair: string; skin: string; clothes: string; bottom?: string; stroke?: string }
  background: string
  plate: string
  burst: string
  plateKind: 'seed' | 'rounded-square'
}

/** Fixed Humation part selection and palette for non-random character badges such as Agent presets. */
export interface AgentAvatarRecipe {
  readonly selections: {
    readonly head: string
    readonly body: string
    readonly bottom: string
    readonly glasses: string
    readonly item: string
  }
  readonly colors: {
    readonly hair: string
    readonly skin: string
    readonly clothes: string
    readonly bottom: string
    readonly stroke: string
  }
  readonly background: string
  readonly plate?: 'seed' | 'rounded-square'
}

const ROUNDED_SQUARE_PLATE = 'M24 0H76A24 24 0 0 1 100 24V76A24 24 0 0 1 76 100H24A24 24 0 0 1 0 76V24A24 24 0 0 1 24 0Z'

function hash(value: string): number {
  let result = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    result = Math.imul(result ^ value.charCodeAt(index), 0x01000193)
  }
  return result >>> 0
}

function choose<T>(values: readonly T[], seed: string): T {
  const value = values[hash(seed) % values.length]
  /* v8 ignore next -- @humation/assets-humation-1 and palette arrays are non-empty. */
  if (value === undefined) throw new Error('Humation avatar selection has no available artwork')
  return value
}

function radialPath(radius: (angle: number) => number): string {
  return Array.from({ length: 120 }, (_, index) => {
    const angle = index / 120 * Math.PI * 2
    const r = radius(angle)
    const x = Math.round((50 + r * Math.sin(angle)) * 100) / 100
    const y = Math.round((50 - r * Math.cos(angle)) * 100) / 100
    return `${index === 0 ? 'M' : 'L'}${x} ${y}`
  }).join('') + 'Z'
}

function selectSlotPart(slotId: string, seed: string, recipe?: AgentAvatarRecipe) {
  if (recipe !== undefined) {
    const name = recipe.selections[slotId as keyof AgentAvatarRecipe['selections']]
    const fixed = manifest.parts.find(part => part.selectionSlot === slotId && part.name === name)
    if (fixed === undefined) throw new Error(`Unknown Humation part "${name}" for slot "${slotId}"`)
    return fixed
  }
  return choose(manifest.parts.filter(part => part.selectionSlot === slotId), `${seed}:${slotId}`)
}

/**
 * Select version-pinned official parts, palettes and equal-point morph paths from an agent identity or fixed recipe.
 * @param seed - stable Session or agent identity, independent of its display title and current task.
 * @param recipe - optional fixed part selections, palette, and plate geometry for curated characters.
 * @returns trusted embedded SVG fragments and deterministic appearance.
 */
export function agentAvatarArtwork(seed: string, recipe?: AgentAvatarRecipe): AgentAvatarArtwork {
  const selected = manifest.selectionSlots.map(slot => selectSlotPart(slot.id, seed, recipe))
  const layers = selected.flatMap(part => part.layers.map((fragment) => {
    const layer = manifest.layerSlots.find(candidate => candidate.id === fragment.layerSlot)
    /* v8 ignore next 3 -- @humation/assets-humation-1 supplies every layer slot and embedded SVG. */
    if (layer === undefined || fragment.svg === undefined) {
      throw new Error('The installed Humation embedded asset is missing a required SVG layer')
    }
    const svg = scopedAvatarSvg(
      fragment.svg.trim().replace(/^<svg\b[^>]*>/u, '').replace(/<\/svg>$/u, ''), `part-${part.id}`,
    )
    /* v8 ignore next -- installed Humation fragments omit per-layer transforms. */
    const fragmentTransform = fragment.transform === undefined ? '' : ` ${fragment.transform}`
    return {
      order: layer.order,
      body: layer.id === 'body' || layer.id === 'bottom',
      svg: `<g transform="translate(${layer.offset.x} ${layer.offset.y})${fragmentTransform}">${svg}</g>`,
    }
  })).sort((left, right) => left.order - right.order)
  const plateKind = recipe?.plate ?? 'seed'
  const shape = hash(`${seed}#shape`) % 4
  const plate = plateKind === 'rounded-square'
    ? ROUNDED_SQUARE_PLATE
    : radialPath(angle => shape === 0 ? 49
      : shape === 1 ? 45 / (Math.abs(Math.sin(angle)) ** 4 + Math.abs(Math.cos(angle)) ** 4) ** 0.25
        : shape === 2 ? 46 + 4 * Math.cos(10 * angle) : 45 + 5 * Math.cos(6 * angle))
  return {
    selections: selected.map(part => part.id),
    body: layers.filter(layer => layer.body).map(layer => layer.svg).join(''),
    head: layers.filter(layer => !layer.body).map(layer => layer.svg).join(''),
    colors: recipe === undefined
      ? {
        hair: choose(hair, `${seed}:hair`),
        skin: choose(skin, `${seed}:skin`),
        clothes: choose(clothes, `${seed}:clothes`),
      }
      : recipe.colors,
    background: recipe?.background ?? choose(backgrounds, `${seed}:background`),
    plate,
    burst: radialPath(angle => 41.5 + 8.5 * ((1 + Math.cos(8 * angle)) / 2) ** 1.4),
    plateKind,
  }
}

/**
 * Scope official fragment-local references to one mounted avatar, including duplicate agent portraits.
 * @param svg - trusted markup from the pinned embedded asset package.
 * @param prefix - unique mounted-avatar namespace.
 * @returns markup with matching local id and reference prefixes.
 */
export function scopedAvatarSvg(svg: string, prefix: string): string {
  let scoped = svg
  for (const match of svg.matchAll(/\bid="([^"]+)"/gu)) {
    const id = match[1]
    scoped = scoped.replaceAll(`id="${id}"`, `id="${prefix}-${id}"`)
      .replaceAll(`url(#${id})`, `url(#${prefix}-${id})`)
      .replaceAll(`href="#${id}"`, `href="#${prefix}-${id}"`)
  }
  return scoped
}
