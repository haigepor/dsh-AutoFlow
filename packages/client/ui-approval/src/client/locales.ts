/** `approval` namespace dictionaries. */

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  waiting: '等待审批',
  'submission.pending': '正在提交决定…',
  'submission.failed': '未能确认收到你的决定，请重新选择',
  'detail.aria': '审批详情',
  escalation: '工具 {toolName} 请求越权执行',
  reject: '拒绝',
  rejectCountdown: '拒绝 ({seconds}s)',
  allow: '允许',
  allowOnce: '允许一次',
  rememberChoice: '记住我的选择',
  rememberChoiceForApp: '记住对此应用的选择',
} satisfies Record<string, string>

/** Approval dictionary key union. */
export type ApprovalKey = keyof typeof zh

/** English dictionary, checked against the Chinese key set. */
export const en = {
  waiting: 'Waiting for approval',
  'submission.pending': 'Submitting decision…',
  'submission.failed': 'Your decision wasn’t confirmed. Choose again to retry.',
  'detail.aria': 'Approval details',
  escalation: 'Tool {toolName} requests privileged execution',
  reject: 'Reject',
  rejectCountdown: 'Reject ({seconds}s)',
  allow: 'Allow',
  allowOnce: 'Allow once',
  rememberChoice: 'Remember my choice',
  rememberChoiceForApp: 'Remember my choice for this app',
} satisfies Record<ApprovalKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'waiting': '承認待ち',
  'submission.pending': '承認結果を送信中…',
  'submission.failed': '承認結果の送信を確認できませんでした。もう一度選択してください。',
  'detail.aria': '承認の詳細',
  'escalation': 'ツール {toolName} が特権実行を要求しています',
  'reject': '拒否',
  'rejectCountdown': '拒否 ({seconds}s)',
  'allow': '許可',
  'allowOnce': '1 回だけ許可',
  'rememberChoice': '選択を記憶する',
  'rememberChoiceForApp': 'このアプリの選択を記憶する',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  waiting: 'Esperando aprobación',
  'submission.pending': 'Enviando decisión…',
  'submission.failed': 'No se confirmó la recepción de tu decisión. Vuelve a elegir para reintentar.',
  'detail.aria': 'Detalles de aprobación',
  escalation: 'La herramienta {toolName} solicita ejecución privilegiada',
  reject: 'Rechazar',
  rejectCountdown: 'Rechazar ({seconds}s)',
  allow: 'Permitir',
  allowOnce: 'permitir una vez',
  rememberChoice: 'Recordar mi elección',
  rememberChoiceForApp: 'Recordar mi elección para esta aplicación',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  waiting: "En attente d'approbation",
  'submission.pending': 'Envoi de la décision…',
  'submission.failed': 'La réception de votre décision n’a pas été confirmée. Choisissez de nouveau pour réessayer.',
  'detail.aria': "Détails de l'approbation",
  escalation: "L'outil {toolName} demande une exécution privilégiée",
  reject: 'Rejeter',
  rejectCountdown: 'Rejeter ({seconds}s)',
  allow: 'Autoriser',
  allowOnce: 'Autoriser une fois',
  rememberChoice: 'Mémoriser mon choix',
  rememberChoiceForApp: 'Mémoriser mon choix pour cette application',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  waiting: 'Warten auf Genehmigung',
  'submission.pending': 'Entscheidung wird gesendet…',
  'submission.failed': 'Der Empfang Ihrer Entscheidung wurde nicht bestätigt. Wählen Sie erneut, um es noch einmal zu versuchen.',
  'detail.aria': 'Einzelheiten zur Genehmigung',
  escalation: 'Tool {toolName} fordert privilegierte Ausführung an',
  reject: 'Ablehnen',
  rejectCountdown: 'Ablehnen ({seconds}s)',
  allow: 'Erlauben',
  allowOnce: 'Einmal zulassen',
  rememberChoice: 'Meine Auswahl merken',
  rememberChoiceForApp: 'Meine Auswahl für diese App merken',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  waiting: 'Ожидание одобрения',
  'detail.aria': 'Подробности одобрения',
  'submission.pending': 'Отправка решения…',
  'submission.failed': 'Получение решения не подтверждено. Повторите выбор.',
  escalation: 'Инструмент {toolName} запрашивает привилегированное выполнение',
  reject: 'Отклонить',
  rejectCountdown: 'Отклонить ({seconds} с)',
  allow: 'Разрешить',
  allowOnce: 'Разрешить один раз',
  rememberChoice: 'Запомнить мой выбор',
  rememberChoiceForApp: 'Запомнить мой выбор для этого приложения',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  waiting: 'Aguardando aprovação',
  'submission.pending': 'Enviando decisão…',
  'submission.failed': 'O recebimento da sua decisão não foi confirmado. Selecione novamente para tentar de novo.',
  'detail.aria': 'Detalhes de aprovação',
  escalation: 'A ferramenta {toolName} solicita execução privilegiada',
  reject: 'Rejeitar',
  rejectCountdown: 'Rejeitar ({seconds}s)',
  allow: 'Permitir',
  allowOnce: 'Permitir uma vez',
  rememberChoice: 'Lembrar minha escolha',
  rememberChoiceForApp: 'Lembrar minha escolha para este aplicativo',
} satisfies Record<keyof typeof en, string>
