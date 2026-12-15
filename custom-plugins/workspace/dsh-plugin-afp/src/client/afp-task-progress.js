/** Render only known task stages and nonnegative counters; never echo raw job output.
 * @param {string | undefined} raw Job progress event.
 * @param {Function} t Workbench translator.
 * @returns {string} Localized status or an empty string for an unavailable event.
 */
export function formatTaskProgress(raw, t) {
  if (!raw) return ''
  let event
  try { event = JSON.parse(raw) }
  catch (error) { return '' }
  const count = value => Number.isSafeInteger(value) && value >= 0
  const progress = (label, done, total) => count(done) && count(total) ? t(label) + ' ' + done + '/' + total : t(label)
  if (event?.phase === 'download') return progress('liveDownload', event.completed, event.total)
  switch (event?.stage) {
    case 'connection': return t('agentStageConnection')
    case 'collections': return progress('liveCollections', event.collectionCompleted, event.collectionTotal)
    case 'search': return count(event.pagesFetched)
      ? t('liveSearchPages').replace('{count}', String(event.pagesFetched)) : t('diagnosticsStage_search')
    case 'preview':
    case 'vision':
    case 'confirmation':
    case 'visual': {
      const stage = event.stage === 'visual' ? t('feedbackVisualStage') : t('diagnosticsStage_' + event.stage)
      if (!count(event.reviewed)) return stage
      return t('reviewedCount') + ' ' + event.reviewed + ' · ' + progress('filter_kept', event.kept, event.target)
    }
    default: return ''
  }
}
