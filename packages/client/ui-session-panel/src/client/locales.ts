/** `sessionPanel` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'sessionPanel'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'panel.name': '会话概览',
  'toggle.show': '显示会话概览',
  'toggle.hide': '隐藏会话概览',
  'toggle.unavailable': '切换到「对话」视图后可显示会话面板',
  'toggle.noRoom': '当前宽度不足，无法显示会话概览',
  'section.environment': '环境',
  'section.move': '按 Alt 加上下箭头移动{label}',
  'section.moved': '{label}已移至第 {position} 位，共 {total} 项',
  'project.label': '工作目录',
  'project.actions': '工作目录操作',
  'panel.expand': '展开会话概览',
  'panel.collapse': '收起会话概览',
  'panel.taskProgress': '任务 {completed}/{total}',
} as const

/** Every key of the `sessionPanel` namespace. */
export type SessionPanelKey = keyof typeof zh

/** English dictionary, key-identical to the Chinese source of truth. */
export const en: Record<SessionPanelKey, string> = {
  'panel.name': 'Session overview',
  'toggle.show': 'Show session overview',
  'toggle.hide': 'Hide session overview',
  'toggle.unavailable': 'Switch to the Chat view to show the session panel',
  'toggle.noRoom': 'The window is too narrow to show the session overview',
  'section.environment': 'Environment',
  'section.move': 'Move {label} with Alt and the up or down arrow',
  'section.moved': '{label} moved to {position} of {total}',
  'project.label': 'Working folder',
  'project.actions': 'Working folder actions',
  'panel.expand': 'Expand session overview',
  'panel.collapse': 'Collapse session overview',
  'panel.taskProgress': 'Tasks {completed}/{total}',
}

/** Japanese dictionary. */
export const ja = {
  'panel.name': 'セッション概要',
  'toggle.show': 'セッション概要を表示',
  'toggle.hide': 'セッション概要を非表示',
  'toggle.unavailable': '「チャット」ビューに切り替えるとセッションパネルを表示できます',
  'toggle.noRoom': 'ウィンドウが狭すぎるため、セッション概要を表示できません',
  'section.environment': '環境',
  'section.move': 'Alt と上下矢印で{label}を移動',
  'section.moved': '{label}を {total} 件中 {position} 番目に移動しました',
  'project.label': '作業フォルダー',
  'project.actions': '作業フォルダーの操作',
  'panel.expand': 'セッション概要を展開',
  'panel.collapse': 'セッション概要を折りたたむ',
  'panel.taskProgress': 'タスク {completed}/{total}',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary. */
export const es = {
  'panel.name': 'Resumen de la sesión',
  'toggle.show': 'Mostrar resumen de la sesión',
  'toggle.hide': 'Ocultar resumen de la sesión',
  'toggle.unavailable': 'Cambia a la vista Chat para mostrar el panel de la sesión',
  'toggle.noRoom': 'La ventana es demasiado estrecha para mostrar el resumen de la sesión',
  'section.environment': 'Entorno',
  'section.move': 'Mover {label} con Alt y las flechas verticales',
  'section.moved': '{label} se movió a {position} de {total}',
  'project.label': 'Carpeta de trabajo',
  'project.actions': 'Acciones de la carpeta de trabajo',
  'panel.expand': 'Expandir resumen de la sesión',
  'panel.collapse': 'Contraer resumen de la sesión',
  'panel.taskProgress': 'Tareas {completed}/{total}',
} satisfies Record<keyof typeof en, string>

/** French dictionary. */
export const fr = {
  'panel.name': 'Aperçu de session',
  'toggle.show': 'Afficher l’aperçu de session',
  'toggle.hide': 'Masquer l’aperçu de session',
  'toggle.unavailable': 'Passez à la vue Discussion pour afficher le panneau de session',
  'toggle.noRoom': 'La fenêtre est trop étroite pour afficher l’aperçu de session',
  'section.environment': 'Environnement',
  'section.move': 'Déplacer {label} avec Alt et les flèches haut ou bas',
  'section.moved': '{label} déplacé en position {position} sur {total}',
  'project.label': 'Dossier de travail',
  'project.actions': 'Actions sur le dossier de travail',
  'panel.expand': 'Développer l’aperçu de session',
  'panel.collapse': 'Réduire l’aperçu de session',
  'panel.taskProgress': 'Tâches {completed}/{total}',
} satisfies Record<keyof typeof en, string>

/** German dictionary. */
export const de = {
  'panel.name': 'Sitzungsübersicht',
  'toggle.show': 'Sitzungsübersicht anzeigen',
  'toggle.hide': 'Sitzungsübersicht ausblenden',
  'toggle.unavailable': 'Wechseln Sie zur Ansicht „Chat“, um den Sitzungsbereich anzuzeigen',
  'toggle.noRoom': 'Das Fenster ist zu schmal, um die Sitzungsübersicht anzuzeigen',
  'section.environment': 'Umgebung',
  'section.move': '{label} mit Alt und Pfeil nach oben oder unten verschieben',
  'section.moved': '{label} auf Position {position} von {total} verschoben',
  'project.label': 'Arbeitsordner',
  'project.actions': 'Aktionen für den Arbeitsordner',
  'panel.expand': 'Sitzungsübersicht erweitern',
  'panel.collapse': 'Sitzungsübersicht reduzieren',
  'panel.taskProgress': 'Aufgaben {completed}/{total}',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary. */
export const ru = {
  'panel.name': 'Обзор сеанса',
  'toggle.show': 'Показать обзор сеанса',
  'toggle.hide': 'Скрыть обзор сеанса',
  'toggle.unavailable': 'Переключитесь на вид «Чат», чтобы показать панель сеанса',
  'toggle.noRoom': 'Окно слишком узкое для показа обзора сеанса',
  'section.environment': 'Среда',
  'section.move': 'Переместить {label} с помощью Alt и стрелок вверх или вниз',
  'section.moved': '{label} перемещено на позицию {position} из {total}',
  'project.label': 'Рабочая папка',
  'project.actions': 'Действия с рабочей папкой',
  'panel.expand': 'Развернуть обзор сеанса',
  'panel.collapse': 'Свернуть обзор сеанса',
  'panel.taskProgress': 'Задачи {completed}/{total}',
} satisfies Record<keyof typeof en, string>

/** Brazilian Portuguese dictionary. */
export const pt = {
  'panel.name': 'Visão geral da sessão',
  'toggle.show': 'Mostrar visão geral da sessão',
  'toggle.hide': 'Ocultar visão geral da sessão',
  'toggle.unavailable': 'Mude para a visualização Chat para mostrar o painel da sessão',
  'toggle.noRoom': 'A janela é estreita demais para mostrar a visão geral da sessão',
  'section.environment': 'Ambiente',
  'section.move': 'Mover {label} com Alt e as setas para cima ou para baixo',
  'section.moved': '{label} movido para a posição {position} de {total}',
  'project.label': 'Pasta de trabalho',
  'project.actions': 'Ações da pasta de trabalho',
  'panel.expand': 'Expandir visão geral da sessão',
  'panel.collapse': 'Recolher visão geral da sessão',
  'panel.taskProgress': 'Tarefas {completed}/{total}',
} satisfies Record<keyof typeof en, string>
