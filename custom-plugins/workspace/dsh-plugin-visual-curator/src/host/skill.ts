/** Compatibility entry for installed profiles with retired Visual Curator skill rows. */
import * as z from 'zod'

export const name = 'visual-curator-skill'
export const Config = z.object({ skill: z.string().optional() })

/** Accept the saved row without registering skills. */
export function apply(): void {}
