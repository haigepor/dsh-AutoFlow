/**
 * Settings section for the next-message guess: which model one auxiliary
 * completion may use, chosen once for the whole deployment.
 *
 * An empty choice means "the Session's own model", which is the default and the
 * only thing an unconfigured install ever does. A fixed choice is stored in this
 * bundle's own row config, so the Host reads it live and every Session's guess
 * follows it.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { NextPromptSection } from './section.tsx'
import { SECTION_ID, SECTION_ORDER, settingsCopy } from './copy.ts'

export const name = 'next-prompt'

/** Slots, the Host model catalog, and the config form that stores the choice. */
export const inject = ['slots', 'remote', 'configForms']

/**
 * Register this bundle's Settings section.
 * @param ctx - browser context carrying slots, remote calls, and config forms.
 */
export function apply(ctx: Context): void {
  const form = ctx.configForms.get<Choice>(SECTION_ID)
  const copy = settingsCopy()

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: SECTION_ID,
    order: SECTION_ORDER,
    label: () => copy.title,
    inject: () => ({
      readChoice: (): Choice => form.getSnapshot().value ?? EMPTY_CHOICE,
      subscribeChoice: (listener: () => void): (() => void) => form.subscribe(listener),
      listModels: async (): Promise<readonly ModelOption[]> => {
        const response = await ctx.remote.session.modelCatalog()
        if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`)
        return response.value.groups.flatMap(group => group.models.map(model => ({
          id: `${group.id}\u0000${model.id}`,
          provider: group.id,
          model: model.id,
          label: `${group.name ?? group.id} · ${model.name ?? model.id}`,
        })))
      },
      saveChoice: async (choice: Choice): Promise<void> => {
        await form.set('provider', choice.provider)
        await form.set('model', choice.model)
      },
      copy,
    }),
  }, NextPromptSection))
}

/** The bundle row id the Settings section edits; also the config namespace. */
export const CHOICE_NAMESPACE = SECTION_ID

/** What this section may store: a route, or two empty strings for "follow the Session". */
export interface Choice {
  readonly provider: string
  readonly model: string
}

/** The unset choice: the Session's own model. */
export const EMPTY_CHOICE: Choice = { provider: '', model: '' }

/** One selectable route from the Host catalog. */
export interface ModelOption extends Choice {
  /** Identifier stable inside one menu, `provider\u0000model`. */
  readonly id: string
  /** Readable `provider · model` label. */
  readonly label: string
}
