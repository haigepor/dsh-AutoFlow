/** Visible copy for the Settings section, keyed by the browser's language. */

/** Section id and namespace the bundle row owns. */
export const SECTION_ID = 'next-prompt'

/** Every string this section shows. */
export interface SettingsCopy {
  readonly title: string
  readonly description: string
  readonly followSession: string
  readonly choose: string
  readonly loading: string
  readonly loadFailed: string
  readonly saveFailed: string
}

const zh: SettingsCopy = {
  title: '下一句提示',
  description: '根据会话推荐下一句，按 Tab 键填入草稿。',
  followSession: '跟随会话模型',
  choose: '选择模型',
  loading: '正在读取模型列表…',
  loadFailed: '读取模型列表失败',
  saveFailed: '保存失败',
}

const en: SettingsCopy = {
  title: 'Next-message suggestion',
  description: 'Suggests your next message after each turn. Press Tab to add it to your draft.',
  followSession: 'Follow the Session model',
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
