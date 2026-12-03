/** Compatibility entry for installed profiles with retired Visual Curator tool rows. */
import { z } from 'zod'

export const name = 'visual-curator-tools'
export const Config = z.object({ group: z.enum(['all', 'read', 'curate', 'export']).optional() })

/** Accept the saved row without registering tools. */
export function apply(): void {}
