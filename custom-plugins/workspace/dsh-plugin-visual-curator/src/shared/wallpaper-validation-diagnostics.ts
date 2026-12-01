/** Actionable validation diagnostics for structured planning and evidence submissions. */
import type { z } from 'zod'

/** Normalized rectangle on the EXIF-oriented source image. */
export interface NormalizedRect {
  x: number
  y: number
  width: number
  height: number
}

/** Source image pixel dimensions used to report geometric overflow in source pixels. */
export interface SourceDimensions {
  width: number
  height: number
}

/** One side where a layout focus extends past its owning entity rectangle. */
export interface LayoutFocusOverflow {
  edge: 'left' | 'top' | 'right' | 'bottom'
  normalized: number
  pixels?: number
}

function roundDecimal(value: number, places = 6): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

function formatRect(rect: NormalizedRect): string {
  const right = roundDecimal(rect.x + rect.width)
  const bottom = roundDecimal(rect.y + rect.height)
  return `{x:${roundDecimal(rect.x)}, y:${roundDecimal(rect.y)}, width:${roundDecimal(rect.width)}, height:${roundDecimal(rect.height)}, right:${right}, bottom:${bottom}}`
}

/** Measure exact overflow distances when a layout focus extends outside its entity rectangle.
 * @param rect Complete visible source entity rectangle.
 * @param focus Proposed visual layout focus rectangle.
 * @param sourceGeometry Optional original image pixel dimensions for pixel-scale overflow reporting.
 * @returns Non-empty list of overflowing edges in left/top/right/bottom order, or empty when strictly contained.
 */
export function layoutFocusOverflows(
  rect: NormalizedRect,
  focus: NormalizedRect,
  sourceGeometry?: SourceDimensions,
): LayoutFocusOverflow[] {
  const deltas: readonly { edge: LayoutFocusOverflow['edge']; amount: number; axis: number | undefined }[] = [
    { edge: 'left', amount: rect.x - focus.x, axis: sourceGeometry?.width },
    { edge: 'top', amount: rect.y - focus.y, axis: sourceGeometry?.height },
    { edge: 'right', amount: (focus.x + focus.width) - (rect.x + rect.width), axis: sourceGeometry?.width },
    { edge: 'bottom', amount: (focus.y + focus.height) - (rect.y + rect.height), axis: sourceGeometry?.height },
  ]
  const overflows: LayoutFocusOverflow[] = []
  for (const item of deltas) {
    if (item.amount > 0) {
      overflows.push({
        edge: item.edge,
        normalized: roundDecimal(item.amount),
        ...(item.axis === undefined ? {} : { pixels: roundDecimal(item.amount * item.axis, 1) }),
      })
    }
  }
  return overflows
}

/** Format an actionable containment violation naming the entity, both rectangles and each overflowing edge.
 * @param entityId Owning source entity identifier.
 * @param rect Complete visible source entity rectangle.
 * @param focus Proposed visual layout focus rectangle.
 * @param sourceGeometry Optional original image pixel dimensions for pixel-scale overflow reporting.
 * @returns Concrete validation diagnostic without modifying or clamping either rectangle.
 */
export function formatLayoutFocusContainmentError(
  entityId: string,
  rect: NormalizedRect,
  focus: NormalizedRect,
  sourceGeometry?: SourceDimensions,
): string {
  const overflows = layoutFocusOverflows(rect, focus, sourceGeometry)
  const edges = overflows.map(item => {
    if (item.pixels === undefined) return `${item.edge} by ${item.normalized}`
    const dimensionLabel = item.edge === 'left' || item.edge === 'right'
      ? `source width ${sourceGeometry?.width}`
      : `source height ${sourceGeometry?.height}`
    return `${item.edge} by ${item.normalized} (~${item.pixels}px at ${dimensionLabel})`
  }).join(', ')
  return `The layout focus must remain inside the full visible source entity. entityId="${entityId}"; entity rect=${formatRect(rect)}; layoutFocus=${formatRect(focus)}; overflow=[${edges}]. Re-inspect the original image pixels to determine whether the entity rect omitted visible pixels or layoutFocus extended outside the entity; do not arbitrarily clip layoutFocus.`
}

function formatPath(path: readonly PropertyKey[]): string {
  let out = ''
  for (const segment of path) {
    if (typeof segment === 'number') out += `[${segment}]`
    else if (typeof segment === 'string') out += out ? `.${segment}` : segment
    else out += out ? `.${String(segment)}` : String(segment)
  }
  return out || 'value'
}

function readPathValue(root: unknown, path: readonly PropertyKey[]): { found: boolean; value: unknown } {
  let current: unknown = root
  for (const segment of path) {
    if (typeof current !== 'object' || current === null) return { found: false, value: undefined }
    if (Array.isArray(current)) {
      if (typeof segment !== 'number' || segment < 0 || segment >= current.length) return { found: false, value: undefined }
      current = current[segment]
    } else if (typeof segment === 'string' && Object.hasOwn(current, segment)) {
      current = Reflect.get(current, segment)
    } else {
      return { found: false, value: undefined }
    }
  }
  return { found: true, value: current }
}

function formatJsonPreview(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    const encoded = JSON.stringify(value)
    return encoded.length > 120 ? `${encoded.slice(0, 117)}...` : encoded
  } catch (_error) {
    return String(value)
  }
}

function invalidValueExpected(issue: z.core.$ZodIssue): readonly unknown[] | undefined {
  if (issue.code !== 'invalid_value') return undefined
  return issue.values
}

function formatUnionIssue(issue: z.core.$ZodIssueInvalidUnion, input: unknown): string[] {
  const basePath = issue.path
  const branches = issue.errors
  if (!branches.length) return [`${formatPath(basePath)}: ${issue.message}`]

  // Check if all branches fail on the exact same discriminator field with invalid_value.
  const firstBranch = branches[0] ?? []
  for (const candidate of firstBranch) {
    if (candidate.code !== 'invalid_value' || candidate.path.length === 0) continue
    const key = formatPath(candidate.path)
    const matching = branches.map(branch => branch.find(row => row.code === 'invalid_value' && formatPath(row.path) === key))
    if (matching.every((row): row is z.core.$ZodIssue => row !== undefined)) {
      const allowed: unknown[] = []
      for (const row of matching) {
        for (const value of invalidValueExpected(row) ?? []) {
          if (!allowed.includes(value)) allowed.push(value)
        }
      }
      const fullPath = [...basePath, ...candidate.path]
      const actual = readPathValue(input, fullPath)
      const actualText = actual.found ? `received ${formatJsonPreview(actual.value)}` : 'field is missing'
      const roleHint = candidate.path.at(-1) === 'role'
        && allowed.includes('primary') && allowed.includes('critical-part') && allowed.includes('supporting')
        && (actual.value === 'critical' || actual.value === 'subject')
        ? ' ("subject" and "critical" belong to regions[].role, not objectRoles[].role)'
        : ''
      return [`${formatPath(fullPath)}: ${actualText}; allowed values are ${JSON.stringify(allowed)}${roleHint}.`]
    }
  }

  // Otherwise surface concrete issues from the branch(es) with the fewest discriminator mismatches.
  const scored = branches.map(branch => ({
    branch,
    discriminators: branch.filter(row => row.code === 'invalid_value' && row.path.length === 1).length,
  }))
  const minDiscriminators = Math.min(...scored.map(row => row.discriminators))
  const best = scored.filter(row => row.discriminators === minDiscriminators)
  const messages: string[] = []
  const seen = new Set<string>()
  for (const { branch } of best) {
    for (const subIssue of branch) {
      const mergedPath = [...basePath, ...subIssue.path]
      const formatted = formatSingleIssue({ ...subIssue, path: mergedPath }, input)
      for (const message of formatted) {
        if (!seen.has(message)) {
          seen.add(message)
          messages.push(message)
        }
      }
    }
  }
  return messages.length ? messages : [`${formatPath(basePath)}: ${issue.message}`]
}

function formatSingleIssue(issue: z.core.$ZodIssue, input: unknown): string[] {
  if (issue.code === 'invalid_union') return formatUnionIssue(issue, input)
  if (issue.code === 'invalid_value' && issue.values.length > 1) {
    const actual = readPathValue(input, issue.path)
    const actualText = actual.found ? `received ${formatJsonPreview(actual.value)}` : 'field is missing'
    return [`${formatPath(issue.path)}: ${actualText}; allowed values are ${JSON.stringify(issue.values)}.`]
  }
  return [`${formatPath(issue.path)}: ${issue.message}`]
}

/** Convert a Zod validation failure into concrete, field-level diagnostics for tool-argument recovery.
 * @param error Thrown Zod error from the owning schema.
 * @param input Raw submitted arguments inspected for actual offending field values.
 * @returns Deduplicated diagnostic strings naming failing paths, actual values and allowed values or geometry deltas.
 */
export function formatEvidenceZodIssues(error: z.ZodError, input: unknown): string[] {
  const results: string[] = []
  const seen = new Set<string>()
  for (const issue of error.issues) {
    for (const message of formatSingleIssue(issue, input)) {
      if (!seen.has(message)) {
        seen.add(message)
        results.push(message)
      }
    }
  }
  return results
}
