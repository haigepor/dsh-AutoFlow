/**
 * Node-half of the composer's next-prompt reader: this package ships browser
 * code only. The guesses it publishes come from `dsh-plugin-next-prompt`, which
 * owns the tool and the idle completion and writes them into the session log.
 */

import type { Context } from '@deepseek-ai/cordis'

export const name = 'ui-next-prompt'

/**
 * Register nothing on the Host; the Client entry carries this package's work.
 * @param _ctx - plugin context, unused by the browser-only half.
 */
export function apply(_ctx: Context): void {}
