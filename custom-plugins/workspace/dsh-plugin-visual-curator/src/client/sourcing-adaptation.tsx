/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Adaptation ratings shared by sourcing results and crop batches. */
import type { SourcingPotential } from '../shared/sourcing.ts'
import type { WorkbenchText } from './workbench-locale.ts'

/** Labels for the three ratings returned by image review. */
export const sourcingPotentialLabels = {
  ready: 'sourcingReady', 'crop-outpaint': 'sourcingCropOutpaint', unsuitable: 'sourcingUnsuitable',
} as const satisfies Record<SourcingPotential, Parameters<WorkbenchText>[0]>

const tones = { ready: 'success', 'crop-outpaint': 'info', unsuitable: 'neutral' } as const

/** @param React Shared React runtime. @param ui Shared controls. @returns The optional image rating badge. */
export function createSourcingPotentialTag(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  return function PotentialTag({ potential, t }: { potential: SourcingPotential | undefined; t: WorkbenchText }) {
    return potential ? <ui.Tag tone={tones[potential]}>{t(sourcingPotentialLabels[potential])}</ui.Tag> : null
  }
}
