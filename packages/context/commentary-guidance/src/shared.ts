/** Shared timing and presentation rules for progress notes in a recorded conversation. */

/** Languages offered for newly generated step titles. */
export const TITLE_LANGUAGES = ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const
/** Language of one generated heading. */
export type TitleLanguage = typeof TITLE_LANGUAGES[number]

/** Minimum number of results in a routine batch. */
export const DEFAULT_QUIET_RESULTS = 14
/** Minimum duration of a routine batch. */
export const DEFAULT_QUIET_MS = 480_000
/** A single slow result can qualify after this interval. */
export const SOFT_WAIT_MS = 600_000

/**
 * Check the elapsed time and tool count since the last progress note.
 * @param results - tool results since the last standalone update.
 * @param elapsedMs - time since that update, in milliseconds.
 * @returns whether routine work warrants an optional progress check.
 */
export function routineProgressDue(results: number, elapsedMs: number): boolean {
  return results > 0 && (elapsedMs >= SOFT_WAIT_MS || (results >= DEFAULT_QUIET_RESULTS && elapsedMs >= DEFAULT_QUIET_MS))
}

/**
 * Format the title language for inclusion in a recorded update.
 * @param language - selected step title language.
 * @returns the stable first sentence of the recorded step title guidance.
 */
export function titleDirective(language: TitleLanguage): string {
  return 'Step title language: ' + language + '.'
}

/**
 * Read the versioned title directive, leaving old sessions untouched.
 * @param source - original message source.
 * @returns the recorded language, undefined for a cleared snapshot, or null for unrelated messages.
 */
export function recordedLanguage(source: unknown): TitleLanguage | undefined | null {
  if (typeof source !== 'object' || source === null || !('kind' in source) || source.kind !== 'runtime-context'
    || !('form' in source) || source.form !== 'snapshot' || !('sections' in source) || !Array.isArray(source.sections)) return null
  for (const section of source.sections as readonly unknown[]) {
    if (typeof section !== 'object' || section === null || !('name' in section) || section.name !== 'step-title-language'
      || !('text' in section) || typeof section.text !== 'string') continue
    const text = section.text
    return TITLE_LANGUAGES.find(language => text.startsWith(titleDirective(language)))
  }
  return undefined
}

const milestones = [
  /已(?:全部|全部都|经)?(?:通过|完成|修复|恢复|验证|确认|解决|定位|回退|回滚)/u,
  /(?:检查|验证|测试|构建|部署|编译|修复|安装|迁移|发布|采集|同步|打包)(?:全部|均)?(?:通过|成功|完成|失败)/u,
  /失败了|阻塞|受阻|中断|断连|无法继续|根因|必须(?:回退|回滚|更换方案)|(?:决定|需要|先)(?:回退|回滚)/u,
  /(?:原方案|原计划)(?:不可行|无法继续)|(?:因此|被迫)(?:改用|改为|切换到)/u,
  /\b(?:passed|failed|verified|blocked|fixed|confirmed|completed|restored|resolved)\b/iu,
  /\b(?:disconnected|switched to|root cause|cannot proceed)\b/iu,
  /完了しました|成功しました|失敗しました|に切り替え|завершен|пройдены|заблокирован/iu,
  /réussi|échec|bloqué|bestanden|fehlgeschlagen|abgeschlossen|superadas|completado|bloqueado|concluído|aprovados|falhou/iu,
]

/**
 * Distinguish early results and changes of plan from previews of the next check.
 * @param text - settled user-facing commentary, never private reasoning or tool output.
 * @returns whether the note should remain visible independently of the timer.
 */
export function reportsMilestone(text: string): boolean {
  return text.split(/[。！？!?\n]|[.]\s/u).some((sentence) => {
    if (/^\s*(?:接下来|下一步|我会|我将|准备|计划|正在|待确认)/u.test(sentence)
      || /^\s*(?:next|checking|waiting|planning|I(?:'ll| will)|we(?:'ll| will))\b/iu.test(sentence)) return false
    return milestones.some(pattern => pattern.test(sentence))
  })
}
