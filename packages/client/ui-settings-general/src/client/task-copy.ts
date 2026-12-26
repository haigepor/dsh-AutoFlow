/** Localized notification text. Only fixed labels and aggregate counts reach system surfaces. */
import type { Entry } from './task-inbox.ts'

/** Simplified Chinese labels for task settings, inbox rows and desktop alerts. */
export const zh = {
  center: '任务通知', unread: '项未读', readAll: '全部已读', close: '关闭', empty: '暂无任务通知',
  banners: '桌面通知', description: '应用在后台时，仅提醒待处理事项和异常', private: '隐藏通知内容',
  badge: '任务栏角标', number: '数字', dot: '圆点', off: '关闭', types: '通知类型',
  badge_number: '显示未读任务数', badge_dot: '有未读任务时显示圆点', badge_off: '不显示任务栏角标',
  sound: '提示音', soundDesc: '按任务状态选择不同的声音', soundTiming: '响铃时机',
  soundBackground: '仅后台', soundAlways: '总是', soundScenarios: '场景音效', soundPreview: '试听提示音',
  scenarioAttention: '等待处理', scenarioCompleted: '任务完成', scenarioError: '执行异常', scenarioUpdate: '进度提醒',
  presetGlass: '清脆玻璃', presetPop: '轻盈气泡', presetTink: '微铃', presetChime: '柔和和弦', presetBasso: '低沉提示', presetNone: '静音',
  test: '发送测试通知', sent: '已发送测试通知', unavailable: '无法显示桌面通知，请重试',
  missing: '暂时无法打开此结果，请检查会话或插件是否可用', storage: '无法保存通知记录或偏好设置',
  session: '会话', automation: '自动化任务', job: '后台作业', interaction: '等待我处理',
  afp: 'AFP 图片策展', curator: '训练图片工作台', reply: '本轮回复', refresh: '筛选', download: '下载',
  write: '写入收藏集', collection: '整理收藏集', search: '找图', crop: '批量裁图', analyze: '图片分析',
  evaluate: '评估', export: '导出', upload: '上传', import: '导入', approval: '等待确认操作',
  'plan-review': '等待审阅计划', question: '有问题等你回答', completed: '已完成', error: '执行失败',
  blocked: '已被阻止', 'max-tokens': '已达输出上限', partial: '部分完成', pending: '请核对结果',
  'budget-exhausted': '预算已用完', 'source-exhausted': '已无更多来源', failed: '失败', check: '待核对',
  openSession: '打开会话', openTask: '查看任务', openCenter: '查看通知', view: '查看',
  update: '有新的任务动态', testBody: '桌面通知已就绪',
}
/** Keys shared by all notification dictionaries. */
export type CopyKey = keyof typeof zh
/** English notification labels, including the fallback for other locales. */
export const en: Record<CopyKey, string> = {
  center: 'Task notifications', unread: 'unread', readAll: 'Mark all as read', close: 'Close', empty: 'No task notifications',
  banners: 'Desktop notifications', description: 'Only for requests and failures while the app is in the background.', private: 'Hide notification details',
  badge: 'Taskbar badge', number: 'Number', dot: 'Dot', off: 'Off', types: 'Notify me about',
  badge_number: 'Show the unread task count.', badge_dot: 'Show a dot for unread tasks.', badge_off: 'Hide the taskbar badge.',
  sound: 'Notification sound', soundDesc: 'Choose a sound for each task status.', soundTiming: 'Sound timing',
  soundBackground: 'Background only', soundAlways: 'Always', soundScenarios: 'Scenario sounds', soundPreview: 'Preview sound',
  scenarioAttention: 'Needs attention', scenarioCompleted: 'Task completed', scenarioError: 'Task failed', scenarioUpdate: 'Progress update',
  presetGlass: 'Glass', presetPop: 'Pop', presetTink: 'Tink', presetChime: 'Chime', presetBasso: 'Basso', presetNone: 'Muted',
  test: 'Send test notification', sent: 'Test notification sent', unavailable: 'Could not show the notification. Try again.',
  missing: 'Cannot open this result. Check the session or plugin.', storage: 'Cannot save notification history or preferences.',
  session: 'Session', automation: 'Automation', job: 'Background job', interaction: 'Needs my attention',
  afp: 'AFP curation', curator: 'Training images', reply: 'Reply', refresh: 'Screening', download: 'Download',
  write: 'Collection update', collection: 'Collection changes', search: 'Image search', crop: 'Batch crop', analyze: 'Image analysis',
  evaluate: 'Evaluation', export: 'Export', upload: 'Upload', import: 'Import', approval: 'Approval needed',
  'plan-review': 'Plan ready for review', question: 'Waiting for your answer', completed: 'Completed', error: 'Failed',
  blocked: 'Blocked', 'max-tokens': 'Output limit reached', partial: 'Partially completed', pending: 'Check results',
  'budget-exhausted': 'Budget exhausted', 'source-exhausted': 'Sources exhausted', failed: 'Failed', check: 'Unconfirmed',
  openSession: 'Open session', openTask: 'View task', openCenter: 'View inbox', view: 'View',
  update: 'New task activity', testBody: 'Desktop notifications are ready',
}

/**
 * Format a notification from localized labels and aggregate counts.
 * @param t - active dictionary.
 * @param item - one notification.
 * @returns safe summary for the inbox and banner.
 */
export function describe(t: (key: CopyKey) => string, item: Entry): string {
  const operation = Object.hasOwn(zh, item.operation) ? t(item.operation as CopyKey) : t(item.source)
  if (item.source === 'interaction') return operation
  const outcome = Object.hasOwn(zh, item.outcome) ? t(item.outcome) : t('pending')
  const parts = [operation]
  if (item.completed === undefined) parts.push(outcome)
  else {
    if (item.outcome !== 'completed' && !(item.outcome === 'partial' && (item.failed || item.pending))) parts.push(outcome)
    parts.push(t('completed') + ' ' + String(item.completed))
  }
  if (item.failed) parts.push(t('failed') + ' ' + String(item.failed))
  if (item.pending) parts.push(t('check') + ' ' + String(item.pending))
  return parts.join(' · ')
}
