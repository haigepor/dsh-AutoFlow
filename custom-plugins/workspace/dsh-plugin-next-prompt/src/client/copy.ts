/** Visible copy for the Settings section, keyed by the browser's language. */

/** Section id and namespace the bundle row owns. */
export const SECTION_ID = 'next-prompt'

/** Sidebar order: after the conversation and remote-connection sections. */
export const SECTION_ORDER = 60

/** Every string this section shows. */
export interface SettingsCopy {
  readonly title: string
  readonly description: string
  readonly followSession: string
  readonly followSessionHint: string
  readonly choose: string
  readonly loading: string
  readonly loadFailed: string
  readonly saveFailed: string
}

const zh: SettingsCopy = {
  title: '下一句提示',
  description: '在一轮结束后，猜出你最可能发来的下一句，填进空输入框；按 Tab 取用。',
  followSession: '跟随会话模型',
  followSessionHint: '每个会话用它自己正在使用的模型，默认如此。',
  choose: '选择模型',
  loading: '正在读取模型列表…',
  loadFailed: '读取模型列表失败',
  saveFailed: '保存失败',
}

const en: SettingsCopy = {
  title: 'Next-message suggestion',
  description: 'Guesses the line you are most likely to send next and offers it in the empty composer; Tab takes it.',
  followSession: 'Follow the Session model',
  followSessionHint: 'Each Session guesses on the model it already uses. This is the default.',
  choose: 'Choose a model',
  loading: 'Reading the model list…',
  loadFailed: 'Could not read the model list',
  saveFailed: 'Could not save',
}

/**
 * Copy for the browser's language.
 * @returns the dictionary matching the UI language, English when unrecognized.
 */
export function settingsCopy(): SettingsCopy {
  const language = typeof navigator === 'undefined' ? 'en' : navigator.language
  return language.toLowerCase().startsWith('zh') ? zh : en
}
