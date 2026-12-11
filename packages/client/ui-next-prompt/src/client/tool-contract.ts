/**
 * The wire contract this reader shares with `dsh-plugin-next-prompt`: the tool
 * name whose calls carry a guess, the record type its idle completion appends,
 * and the row's character limit. Values, not types — the bundle cannot import
 * them, so the two sides agree on literals.
 */

/** Model-facing tool that states one turn's guess. */
export const SUGGEST_TOOL_NAME = 'suggest_next_prompt'

/** Ignorable record type the idle completion appends. */
export const GUESS_RECORD_NAME = 'plugin:next-prompt/guess'

/** Longest guess the composer's single row shows. */
export const SUGGESTION_CHARS = 300
