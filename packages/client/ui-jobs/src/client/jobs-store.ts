/**
 * Whether the background-jobs section shows every row instead of holding back
 * rows past its five-row limit. The registration declares it as an exclusive
 * store, so each Session keeps its own while its scope is retained, across
 * hiding and showing the panel.
 */

import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

/** Fold state of one Session's background-jobs section. */
export interface JobsSectionState {
  /** Whether the section shows every row instead of holding back rows past its five-row limit. */
  unfolded: boolean
}

/** The jobs section store's write set. */
type JobsSectionActions = {
  unfoldedSet: (draft: JobsSectionState, unfolded: boolean) => void
}

/**
 * Declare the jobs section's store.
 * @returns the store handle to declare on the registration.
 */
export function createJobsSectionStore(): EngineStoreHandle<JobsSectionState, JobsSectionActions> {
  return defineStore({
    init: (): JobsSectionState => ({ unfolded: false }),
    actions: {
      /**
       * Record the user's choice to show every row or fold past the five-row limit again.
       * @param d - draft state.
       * @param unfolded - whether the section now shows every row.
       */
      unfoldedSet: (d, unfolded: boolean) => {
        d.unfolded = unfolded
      },
    },
  })
}
