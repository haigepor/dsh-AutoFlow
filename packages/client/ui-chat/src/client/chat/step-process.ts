/** Step-run grouping and localized titles for projected step-process activity. */
import { semanticHeading, titleTranslator } from './step-title.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ProcessActivitySummary } from '../contract/process-groups.ts'
import type { ChatPresentationPolicy } from '../presentation-policy.ts'

/**
 * Decide whether a Turn shows its step runs behind group headers or flat.
 * Detailed keeps the open Turn, and the latest completed Turn until the next input, flat.
 * @param grouping - the work-details mode's step grouping.
 * @param turnOpen - whether the Turn is still running.
 * @param deferCollapse - whether the latest completed Turn stays flat until the next input.
 * @returns whether the step runs render as group headers.
 */
export function stepRunsGrouped(
  grouping: ChatPresentationPolicy['stepGrouping'],
  turnOpen: boolean,
  deferCollapse: boolean,
): boolean {
  return grouping === 'collapsed' || (grouping === 'history' && !turnOpen && !deferCollapse)
}

const DECISIVE_OUTCOMES = new Set<NonNullable<ProcessActivitySummary['outcome']>>([
  'passed', 'retried', 'failed', 'editedTested',
])

/**
 * Whether this settled group renders a model- or tool-authored semantic sub-heading.
 * @param summary - ranked work and phase evidence for this range.
 * @returns true when a semantic heading replaces the generic category label.
 */
export function hasSemanticProcessTitle(summary: ProcessActivitySummary): boolean {
  return summary.semanticTitle !== undefined
    && (summary.outcome === undefined || !DECISIVE_OUTCOMES.has(summary.outcome))
}

/**
 * Prefer decisive test outcomes, then a semantic sub-heading, then other concrete
 * outcomes, and finally combine up to two types of work.
 * @param summary - ranked work and phase evidence for this range.
 * @param ui - Chat namespace translator.
 * @param scope - a batch summarizes all work rather than naming the last action.
 * @returns the secondary disclosure title.
 */
export function processTitle(
  summary: ProcessActivitySummary,
  ui: ChatViewSlotProps['t'],
  scope: 'step' | 'batch' = 'step',
): string {
  const t = titleTranslator(summary.titleLanguage, ui)
  const { outcome, amount, integrations } = summary
  if (outcome && DECISIVE_OUTCOMES.has(outcome)) {
    const result = t(`message.recap.${outcome}`, { count: amount ?? 0 })
    const target = summary.settledSymbol === 'test' ? semanticHeading(summary) : undefined
    if (target && target !== result) return target + t('message.turnProcess.separator') + result
    return result
  }
  const heading = scope === 'step' ? semanticHeading(summary) : undefined
  if (heading) return heading
  if (outcome === 'integrationSearch' && integrations?.length === 1 && integrations[0]) {
    return t('message.recap.integrationSearch', { name: integrations[0] })
  }
  if (outcome && outcome !== 'integrationSearch') {
    return t(`message.recap.${outcome}`, { count: amount ?? 0 })
  }
  const ranked = [...summary.counts].sort((a, b) => {
    const priority = (kind: typeof a.kind): number => kind === 'tools' && integrations ? 3
      : kind === 'edit' || kind === 'write' ? 2 : kind === 'commands' ? 0 : 1
    return priority(b.kind) - priority(a.kind)
  })
  const labels = ranked.slice(0, 2).map(({ kind }) => {
    if (kind === 'tools' && summary.integrations) {
      return t('message.stepProcess.integration', { name: summary.integrations.join(t('message.stepProcess.comma')) })
    }
    if (kind === 'readImage' && summary.images) return t('message.stepProcess.images', { count: summary.images.length })
    return t(`message.stepProcess.done.${kind}`)
  })
  const first = labels[0]
  if (first === undefined) return t('message.stepProcess.done.thinking')
  const continuation = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1)
  const second = labels[1]
  if (second === undefined) return first
  const prefix = t('message.stepProcess.sharedPrefix')
  const shared = prefix !== '' && first.startsWith(prefix) && second.startsWith(prefix)
  return t('message.stepProcess.joinTwo', { first, second: continuation(shared ? second.slice(prefix.length) : second) })
}

/**
 * Title an open group while no tool runs: the request analysis before any non-Context work, then the completed work and the next step.
 * @param summary - ranked work and phase evidence for this range.
 * @param t - Chat namespace translator.
 * @returns the live title without its detail.
 */
export function thinkingTitle(
  summary: ProcessActivitySummary,
  t: ChatViewSlotProps['t'],
): string {
  const first = summary.counts[0]
  if (first === undefined || first.kind === 'context') return t('message.stepProcess.thinking')
  return t('message.stepProcess.thinkingNext', { title: processTitle(summary, t) })
}
