/** Localized recall action, dialog, and failure copy. */
export const NS = 'rewind'

/** Chinese dictionary and key-set source of truth. */
export const zh = {
  'action': '撤回并重新编辑',
  'dialog.title': '撤回这条消息？',
  'dialog.description': '将从此消息之前重新开始。这条消息及其后的对话会归档，可从历史中恢复。',
  'dialog.revert': '同时撤回本次消息产生的文件改动',
  'dialog.revertHint': '会把工作区恢复到发送这条消息之前；之前的改动保留，这条消息之后的文件改动会被覆盖。',
  'dialog.cancel': '取消',
  'dialog.confirm': '撤回并重新编辑',
  'dialog.submitting': '正在撤回…',
  'dialog.close': '关闭',
  'notice.tooOld': '只能撤回最近 5 条消息',
  'notice.noTurn': '这条消息之前没有已完成的轮次',
  'notice.revertUnavailable': '当前工作区没有可恢复的改动快照',
  'notice.failed': '撤回失败，请稍后再试',
}

/** English recall copy. */
export const en: Record<keyof typeof zh, string> = {
  action: 'Recall and edit',
  'dialog.title': 'Recall this message?',
  'dialog.description': 'The conversation will continue from before this message. This message and everything after it will be archived and can be restored from history.',
  'dialog.revert': 'Also revert the file changes made by this message',
  'dialog.revertHint': 'Restores the workspace to the state before this message. Earlier changes stay; file changes made after this message will be overwritten.',
  'dialog.cancel': 'Cancel',
  'dialog.confirm': 'Recall and edit',
  'dialog.submitting': 'Recalling…',
  'dialog.close': 'Close',
  'notice.tooOld': 'Only the newest 5 messages can be recalled',
  'notice.noTurn': 'This conversation has no completed turn before this message',
  'notice.revertUnavailable': 'This workspace has no recoverable change snapshot',
  'notice.failed': 'Could not recall this message. Try again later.',
}

/** Japanese recall copy. */
export const ja: Record<keyof typeof zh, string> = {
  action: '取り消して編集',
  'dialog.title': 'このメッセージを取り消しますか？',
  'dialog.description': 'このメッセージの前から会話を再開します。このメッセージ以降はアーカイブされ、履歴から復元できます。',
  'dialog.revert': 'このメッセージによるファイル変更も取り消す',
  'dialog.revertHint': 'ワークスペースをこのメッセージの送信前に戻します。以前の変更は保持されますが、この後のファイル変更は上書きされます。',
  'dialog.cancel': 'キャンセル',
  'dialog.confirm': '取り消して編集',
  'dialog.submitting': '取り消し中…',
  'dialog.close': '閉じる',
  'notice.tooOld': '取り消せるのは最新 5 件のメッセージまでです',
  'notice.noTurn': 'このメッセージの前に完了したターンがありません',
  'notice.revertUnavailable': 'このワークスペースには復元できる変更スナップショットがありません',
  'notice.failed': 'このメッセージを取り消せませんでした。後でもう一度お試しください。',
}

/** Spanish recall copy. */
export const es: Record<keyof typeof zh, string> = {
  action: 'Retirar y editar',
  'dialog.title': '¿Retirar este mensaje?',
  'dialog.description': 'La conversación continuará desde antes de este mensaje. Este mensaje y todo lo posterior se archivarán y podrán restaurarse desde el historial.',
  'dialog.revert': 'Revertir también los cambios de archivos de este mensaje',
  'dialog.revertHint': 'Restaura el espacio de trabajo al estado anterior a este mensaje. Los cambios anteriores se conservan; los cambios posteriores se sobrescribirán.',
  'dialog.cancel': 'Cancelar',
  'dialog.confirm': 'Retirar y editar',
  'dialog.submitting': 'Retirando…',
  'dialog.close': 'Cerrar',
  'notice.tooOld': 'Solo se pueden retirar los 5 mensajes más recientes',
  'notice.noTurn': 'Esta conversación no tiene ningún turno completado antes de este mensaje',
  'notice.revertUnavailable': 'Este espacio de trabajo no tiene una instantánea de cambios recuperable',
  'notice.failed': 'No se pudo retirar este mensaje. Inténtalo de nuevo más tarde.',
}

/** French recall copy. */
export const fr: Record<keyof typeof zh, string> = {
  action: 'Retirer et modifier',
  'dialog.title': 'Retirer ce message ?',
  'dialog.description': 'La conversation reprendra avant ce message. Ce message et tout ce qui suit seront archivés et pourront être restaurés depuis l’historique.',
  'dialog.revert': 'Annuler aussi les modifications de fichiers de ce message',
  'dialog.revertHint': 'Restaure l’espace de travail à l’état précédant ce message. Les modifications antérieures sont conservées ; celles qui suivent seront écrasées.',
  'dialog.cancel': 'Annuler',
  'dialog.confirm': 'Retirer et modifier',
  'dialog.submitting': 'Retrait…',
  'dialog.close': 'Fermer',
  'notice.tooOld': 'Seuls les 5 messages les plus récents peuvent être retirés',
  'notice.noTurn': 'Cette conversation n’a aucun tour terminé avant ce message',
  'notice.revertUnavailable': 'Cet espace de travail n’a pas d’instantané de modifications récupérable',
  'notice.failed': 'Impossible de retirer ce message. Réessayez plus tard.',
}

/** German recall copy. */
export const de: Record<keyof typeof zh, string> = {
  action: 'Zurückziehen und bearbeiten',
  'dialog.title': 'Diese Nachricht zurückziehen?',
  'dialog.description': 'Das Gespräch wird vor dieser Nachricht fortgesetzt. Diese Nachricht und alles danach werden archiviert und können aus dem Verlauf wiederhergestellt werden.',
  'dialog.revert': 'Auch die Dateiänderungen dieser Nachricht zurücksetzen',
  'dialog.revertHint': 'Setzt den Arbeitsbereich auf den Stand vor dieser Nachricht zurück. Frühere Änderungen bleiben erhalten; spätere Dateiänderungen werden überschrieben.',
  'dialog.cancel': 'Abbrechen',
  'dialog.confirm': 'Zurückziehen und bearbeiten',
  'dialog.submitting': 'Wird zurückgezogen…',
  'dialog.close': 'Schließen',
  'notice.tooOld': 'Nur die letzten 5 Nachrichten können zurückgezogen werden',
  'notice.noTurn': 'Dieses Gespräch hat keine abgeschlossene Runde vor dieser Nachricht',
  'notice.revertUnavailable': 'Dieser Arbeitsbereich hat keinen wiederherstellbaren Änderungsstand',
  'notice.failed': 'Diese Nachricht konnte nicht zurückgezogen werden. Versuche es später erneut.',
}

/** Russian recall copy. */
export const ru: Record<keyof typeof zh, string> = {
  action: 'Отозвать и редактировать',
  'dialog.title': 'Отозвать это сообщение?',
  'dialog.description': 'Беседа продолжится с места перед этим сообщением. Это сообщение и всё после него будут архивированы и доступны для восстановления из истории.',
  'dialog.revert': 'Также отменить изменения файлов от этого сообщения',
  'dialog.revertHint': 'Восстанавливает рабочую область на состояние до этого сообщения. Предыдущие изменения сохраняются; последующие изменения файлов будут перезаписаны.',
  'dialog.cancel': 'Отмена',
  'dialog.confirm': 'Отозвать и редактировать',
  'dialog.submitting': 'Отзыв…',
  'dialog.close': 'Закрыть',
  'notice.tooOld': 'Можно отозвать только последние 5 сообщений',
  'notice.noTurn': 'В этой беседе нет завершённого хода перед этим сообщением',
  'notice.revertUnavailable': 'В этой рабочей области нет восстановимого снимка изменений',
  'notice.failed': 'Не удалось отозвать это сообщение. Попробуйте позже.',
}

/** Portuguese recall copy. */
export const pt: Record<keyof typeof zh, string> = {
  action: 'Retirar e editar',
  'dialog.title': 'Retirar esta mensagem?',
  'dialog.description': 'A conversa continuará de antes desta mensagem. Esta mensagem e tudo depois dela serão arquivados e poderão ser restaurados do histórico.',
  'dialog.revert': 'Reverter também as alterações de arquivos desta mensagem',
  'dialog.revertHint': 'Restaura o espaço de trabalho ao estado anterior a esta mensagem. Alterações anteriores permanecem; alterações de arquivos posteriores serão sobrescritas.',
  'dialog.cancel': 'Cancelar',
  'dialog.confirm': 'Retirar e editar',
  'dialog.submitting': 'Retirando…',
  'dialog.close': 'Fechar',
  'notice.tooOld': 'Somente as 5 mensagens mais recentes podem ser retiradas',
  'notice.noTurn': 'Esta conversa não tem nenhum turno concluído antes desta mensagem',
  'notice.revertUnavailable': 'Este espaço de trabalho não tem um instantâneo de alterações recuperável',
  'notice.failed': 'Não foi possível retirar esta mensagem. Tente novamente mais tarde.',
}

/** Keys of the recall dictionary. */
export type RewindKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { rewind: RewindKey }
}
