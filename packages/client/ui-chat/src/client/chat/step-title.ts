/** Local labels for new headings when a tool description ignored the requested language. */
import type { TitleLanguage } from '@deepseek-ai/dsh-commentary-guidance/shared'
import type { ProcessActivitySummary } from '../contract/process-groups.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { de, en, es, fr, ja, pt, ru, zh, type ChatKey } from '../locale.ts'

const titles = { de, en, es, fr, ja, pt, ru, zh }
type TranslateTitle = (key: ChatKey, params?: Record<string, string | number>) => string

/**
 * Translate step titles in the language recorded for the group.
 * @param language - preference at the time this group was recorded.
 * @param ui - current UI translator for older conversations.
 * @returns the translator for the heading, not the command or surrounding UI.
 */
export function titleTranslator(language: TitleLanguage | undefined, ui: ChatViewSlotProps['t']): TranslateTitle {
  if (!language) return ui
  const dictionary = titles[language]
  return (key, params) => dictionary[key].replace(/\{(\w+)\}/gu, (match, name: string) => String(params?.[name] ?? match))
}

const englishActions = [
  'run|check|verify|inspect|test|wait|read|write|capture|collect|analyze|review|build|compare|update|fix',
  'apply|start|stop|find|list|create|investigate|search|install|load|restore|debug|extract|look|open|parse',
  'validate|prepare|monitor|launch|retry|query|fetch|add|remove|edit|execute|scan|resolve|format|explore',
  'measure|show|track|trace|identify|locate|ensure|confirm|set|save|dump|print|clean|detect|view|record',
  'probe|poll|watch|switch|gather|generate|export|summarize|discover|compile|perform|restart|get',
].join('|')

const latinActions = {
  en: new RegExp('^(?:re-?)?(?:' + englishActions + ')\\b|\\b(?:the|and|whether|with|from|for)\\b', 'iu'),
  es: /^(?:comprobar|revisar|ejecutar|leer|buscar|actualizar|analizar|compilar|corregir)\b|\b(?:los|las|del|pruebas|archivos)\b/iu,
  fr: /^(?:vérifier|lire|exécuter|chercher|examiner|analyser|corriger)\b|\b(?:les|des|du|fichiers)\b/iu,
  de: /\b(?:prüfen|überprüfen|lesen|ausführen|suchen|aktualisieren|untersuchen|dateien|und|der|die|das)\b/iu,
  pt: /^(?:verificar|ler|executar|procurar|atualizar|corrigir)\b|\b(?:os|dos|das|testes|arquivos)\b/iu,
}

function matches(text: string, language: TitleLanguage): boolean {
  const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
  const han = /\p{Script=Han}/u.test(text)
  const cyrillic = /\p{Script=Cyrillic}/u.test(text)
  if (language === 'zh') return han && !kana
  if (language === 'ja') return kana || (han && /(?:確認|調査|実行|検証|修正|取得|更新|解析|検索|設定)/u.test(text))
  if (language === 'ru') return cyrillic
  if (han || kana || cyrillic) return false
  // Unknown names and identifiers are not evidence of a wrong language.
  return latinActions[language].test(text) || !Object.values(latinActions).some(pattern => pattern.test(text))
}

const filePattern = /[\w.-]+\.(?:tsx?|jsx?|json|ya?ml|dart|py|ps1|sh|xml|md|log|rs|java|kt|go|css)/u
const toolPattern = /Flutter|Android|iOS|Gradle|VM Service|Playwright|ADB|React|Python|Docker|Git/u
const targetPattern = new RegExp('\\b(?:' + filePattern.source + '|' + toolPattern.source + ')\\b', 'iu')

function intent(text: string, summary: ProcessActivitySummary): ChatKey {
  if (/\b(?:screenshot|screencap)s?\b|截图|スクリーンショット/iu.test(text)) return 'message.stepTitle.screenshot'
  if (/\b(?:logs?|logcat)\b|日志|ログ/iu.test(text)) return 'message.stepTitle.logs'
  if (/^(?:wait|poll)\b.*\b(?:service|server)\b|等待.*服务/iu.test(text)) return 'message.stepTitle.wait'
  if (/\b(?:connection|disconnect\w*|vm service|reconnect\w*|listening ports)\b|连接|断连|接続/iu.test(text)) return 'message.stepTitle.connection'
  if (/\b(?:died|who killed|process (?:exit|death)|crash|job end reason)\b|进程退出|崩溃/iu.test(text)) return 'message.stepTitle.exit'
  if (/^(?:kill|stop|terminate)\b.*\b(?:app|daemon|job|process)\b|停止进程/iu.test(text)) return 'message.stepTitle.stop'
  if (/\b(?:tests|testing|pytest|vitest|run test)\b|测试|テスト/iu.test(text)) return 'message.stepTitle.tests'
  if (/\b(?:performance|metrics|profiling|timings|benchmark|stats|statistics|timeline)\b|性能|耗时/iu.test(text)) return 'message.stepTitle.performance'
  if (/\b(?:previous|prior)\b.*\bactions?\b|操作记录/iu.test(text)) return 'message.stepTitle.review'
  if (/\b(?:captures?|collect data)\b|采集数据/iu.test(text)) return 'message.stepTitle.collect'
  if (/\b(?:build|rebuild|compile|compilation)\b|构建|编译|ビルド/iu.test(text)) return 'message.stepTitle.build'
  if (/\b(?:state|status|processes|process|device)\b|状态|设备|状態/iu.test(text)) return 'message.stepTitle.status'
  const kind = summary.titleActivity ?? summary.counts[0]?.kind
  if (kind === 'structure') return 'message.recap.structure'
  if (kind === 'commands' && /\b(?:check|verify|inspect|validate)\b|检查|核对|验证/iu.test(text)) return 'message.stepTitle.verify'
  return `message.stepProcess.done.${kind ?? 'thinking'}`
}

/**
 * Keep the original heading when it matches. Otherwise label the operation without claiming success.
 * @param summary - grouped work with the original model text.
 * @returns the short title for both live and closed groups.
 */
export function semanticHeading(summary: ProcessActivitySummary): string | undefined {
  const { semanticTitle, titleLanguage: language } = summary
  // The test result belongs to the verified recap, not the requested outcome of a plan item.
  const text = semanticTitle?.replace(/(测试|用例)并确认(?:测试)?通过$/u, '$1')
  if (!text || !language || matches(text, language)) return text
  const label = titles[language][intent(text, summary)]
  const target = text.match(targetPattern)?.[0]
  return target && !label.includes(target) ? target + ' · ' + label : label
}
