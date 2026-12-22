/** Identify progress requests in the recorded context without parsing the localized prompt. */

/**
 * Recognize a checkpoint or its single retry by the recorded section name.
 * @param source - context message producer data from a live or resumed session.
 * @returns the checkpoint or follow-up section, if present.
 */
export function progressRequest(source: unknown): 'progress-checkpoint' | 'progress-retry' | 'progress-soft-check' | 'progress-resume' | undefined {
  if (typeof source !== 'object' || source === null || !('kind' in source) || source.kind !== 'commentary-guidance'
    || !('sections' in source) || !Array.isArray(source.sections)) return undefined
  for (const section of source.sections as readonly unknown[]) {
    if (typeof section !== 'object' || section === null || !('name' in section)) continue
    if (section.name === 'progress-retry' || section.name === 'progress-checkpoint'
      || section.name === 'progress-soft-check' || section.name === 'progress-resume') return section.name
  }
  return undefined
}
