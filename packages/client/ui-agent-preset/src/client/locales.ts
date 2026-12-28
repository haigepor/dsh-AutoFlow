/** Locale bundles for the agent-preset hero chip, header label, and management section. */

import { guideEn, guideJa, guideEs, guideFr, guideDe, guideRu, guidePt, guideZh, type PresetGuideKey } from './guide-locales.ts'

/** Locale keys these surfaces render. */
export type AgentPresetSettingsKey =
  | PresetGuideKey
  | 'switcherPosition'
  | 'showInHeader'
  | 'showInComposer'
  | 'builtInGroup'
  | 'customGroup'
  | 'moreModes'
  | 'collapseModes'
  | 'seatHint'
  | 'composerSeatHint'
  | 'composerSeatLabel'
  | 'composerNoticeTitle'
  | 'composerNoticeBody'
  | 'headerHint'
  | 'nav'
  | 'sectionIntro'
  | 'setDefault'
  | 'switching'
  | 'loading'
  | 'retryLoad'
  | 'view'
  | 'presetStandardName'
  | 'presetStandardDescription'
  | 'presetRedteamName'
  | 'presetRedteamDescription'
  | 'presetChatName'
  | 'presetChatDescription'
  | 'presetPtcName'
  | 'presetPtcDescription'
  | 'presetMinimalName'
  | 'presetMinimalDescription'
  | 'presetCordisName'
  | 'presetCordisDescription'
  | 'presetAfpName'
  | 'presetAfpDescription'
  | 'presetVcCuratorName'
  | 'presetVcCuratorDescription'
  | 'presetVcWallpaperName'
  | 'presetVcWallpaperDescription'
  | 'inUse'
  | 'defaultBadge'
  | 'noDescription'
  | 'brokenBadge'
  | 'switchRefused'
  | 'standardUnavailable'
  | 'sessionUnavailable'
  | 'close'
  | 'creatorDraft'
  | 'creatorDraftHint'
  | 'enterCreatorMode'
  | 'loadingConfig'
  | 'detailTabs'
  | 'createPlugin'
  | 'createPluginDescription'
  | 'createPluginChecking'
  | 'createPluginUnavailable'
  | 'createPluginMissing'

/** English copy. */
export const en: Record<AgentPresetSettingsKey, string> = {
  switcherPosition: 'Agent switcher position',
  showInHeader: 'Header',
  showInComposer: 'Composer',
  presetVcCuratorName: 'Visual curator',
  presetVcCuratorDescription: 'Find images online and locally, screen them visually against your criteria and track batch tasks. After confirmation, send approved images for wallpaper cropping.',
  presetVcWallpaperName: 'Wallpaper composer',
  presetVcWallpaperDescription: 'Import originals, identify subjects and plan cropping and outpainting, with preview checks, batch controls and reviews of wallpaper lessons.',
  ...guideEn,
  builtInGroup: 'Built-in', customGroup: 'Custom',
  sectionIntro: 'Choose the agent’s tools and how it works. Use Standard mode for everyday tasks, or Creator mode to add capabilities to DSH.',

  moreModes: 'More modes',
  collapseModes: 'Show fewer modes',
  seatHint: 'Choose the agent preset for your new task',
  headerHint: 'Switch this conversation’s agent preset after the current turn finishes',
  composerSeatHint: 'Choose the agent preset this task continues with',
  composerSeatLabel: 'Agent preset: {name}',
  composerNoticeTitle: 'You can switch modes before starting the conversation',
  composerNoticeBody:
    'The mode sets the agent’s tools and how it works. Use Standard mode to carry out tasks, or Chat mode for conversation and everyday search.',
  nav: 'Agent presets',

  setDefault: 'Set as new task default',
  switching: 'Switching…',
  loading: 'Loading agent presets…',
  retryLoad: 'Retry',
  view: 'View configuration',

  presetStandardName: 'Standard mode',
  presetRedteamName: 'Red team mode',
  presetRedteamDescription: 'For authorized security testing, with file search, terminal tools, and red team skills.',
  presetAfpName: 'AFP curator',
  presetAfpDescription: 'Search photos, screen visual categories, organize collections and download selected images. Preview changes and costs before confirmation.',
  presetStandardDescription:
    'Work with code, files, and information. Suitable for most tasks, with search, editing, terminal commands, and other tools available as needed.',
  presetChatName: 'Chat mode',
  presetChatDescription:
    'A conversation close to DeepSeek Chat on the web. It searches the web and reads links as needed, and does not read or change files or run commands.',
  presetPtcName: 'PTC mode',
  presetPtcDescription:
    'Includes all Standard mode capabilities. Better suited to tasks that call tools in batches and then filter, organize, deduplicate, count, or summarize the results.',
  presetMinimalName: 'Minimal mode',
  presetMinimalDescription:
    'The agent uses a terminal and image reading, with context compaction. Useful for testing and comparing its basic performance.',
  presetCordisName: 'Creator mode',
  presetCordisDescription:
    'Customize DSH through conversation. Let the agent write plugins that add features or UI, or combine tools and prompts to create your own mode.',

  inUse: 'New task default',
  defaultBadge: 'Default',

  noDescription: 'No description.',
  brokenBadge: 'Failed to load',

  switchRefused: 'Could not switch to {name}: {reason}',
  standardUnavailable: 'Standard mode is unavailable. Restore it or choose another available mode.',
  sessionUnavailable: 'This conversation is no longer active. Reopen it before switching its agent preset.',

  close: 'Close',

  creatorDraft: 'Let the agent help me create a preset',
  creatorDraftHint: 'Customize DSH with plugins, or combine tools and prompts',
  enterCreatorMode: 'Open in Creator mode',
  loadingConfig: 'Loading configuration…',
  detailTabs: 'Preset details',
  createPlugin: 'Let the agent create a plugin',
  createPluginDescription: 'Enter Creator mode and make your own DSH plugin',
  createPluginChecking: 'Checking whether Creator mode is available',
  createPluginUnavailable: 'Temporarily unavailable. Reopen this menu to retry',
  createPluginMissing: 'Creator mode is not included in this configuration',

}

/** Simplified Chinese copy. */
export const zh: Record<AgentPresetSettingsKey, string> = {
  switcherPosition: 'Agent 切换位置',
  showInHeader: '顶部显示',
  showInComposer: '对话框显示',
  presetVcCuratorName: '视觉策展助手',
  presetVcCuratorDescription: '联网与本地混合找图、按标准视觉复核筛选与批量任务追踪。确认后可将通过图片转交壁纸裁图。',
  presetVcWallpaperName: '壁纸构图助手',
  presetVcWallpaperDescription: '导入原图、识别主体并规划裁剪与外绘扩图，支持预览质检、批次控制和壁纸经验复盘。',
  ...guideZh,
  builtInGroup: '内置', customGroup: '自定义',
  sectionIntro: '选择 Agent 的工具和工作方式。日常任务用「标准模式」，扩展 DSH 的能力用「创造模式」。',

  moreModes: '更多模式',
  collapseModes: '收起模式',
  seatHint: '选择新任务使用的 Agent 预设',
  headerHint: '切换当前对话的 Agent 预设；当前轮结束后生效',
  composerSeatHint: '选择继续本任务使用的 Agent 预设',
  composerSeatLabel: 'Agent 预设：{name}',
  composerNoticeTitle: '开始对话前可以切换模式',
  composerNoticeBody: '会话模式会影响工具调用、工作方式等，执行任务可选用「标准模式」，聊天和日常搜索可用「聊天模式」。',
  nav: 'Agent 预设',

  setDefault: '设为新任务默认',
  switching: '切换中…',
  loading: '正在加载 Agent 预设…',
  retryLoad: '重试',
  view: '查看配置',

  presetStandardName: '标准模式',
  presetRedteamName: '红队模式',
  presetRedteamDescription: '用于经授权的安全测试，提供文件检索、终端和红队技能。',
  presetAfpName: 'AFP 策展助手',
  presetAfpDescription: '搜索选图、分类视觉筛选、整理收藏夹和下载图片。预览具体图片、目标与费用，确认后执行。',
  presetStandardDescription: '处理代码、文件和资料，适合大多数任务。Agent 会按需使用检索、编辑和终端等工具。',
  presetChatName: '聊天模式',
  presetChatDescription:
    '接近 DeepSeek 网页端的对话体验：按需联网搜索、阅读链接后作答。不读写文件，也不运行命令。',
  presetPtcName: 'PTC 模式',
  presetPtcDescription: '包含标准模式的所有能力，更适合批量调用工具，并对结果进行筛选、整理、去重、统计或汇总的任务。',
  presetMinimalName: '极简模式',
  presetMinimalDescription: 'Agent 使用终端和图片读取工具，并支持上下文压缩，适合测试和对比其基础表现。',
  presetCordisName: '创造模式',
  presetCordisDescription: '用对话定制 DSH：让 Agent 编写插件，添加新功能或界面；也能组合工具和提示词，创建自己的模式。',

  inUse: '新任务默认',
  defaultBadge: '默认',

  noDescription: '暂无描述。',
  brokenBadge: '加载失败',

  switchRefused: '无法切换到「{name}」：{reason}',
  standardUnavailable: '标准模式不可用，请恢复该模式或选择其他可用模式。',
  sessionUnavailable: '当前对话已离开，请重新打开后切换 Agent 预设。',

  close: '关闭',

  creatorDraft: '让 Agent 帮我创建预设模式',
  creatorDraftHint: '用对话编写插件，或组合工具与提示词创建新模式',
  enterCreatorMode: '进入创造模式对话',
  loadingConfig: '正在加载配置…',
  detailTabs: '预设详情',
  createPlugin: '让 Agent 创建插件',
  createPluginDescription: '进入创造模式，制作属于你的 DSH 插件',
  createPluginChecking: '正在确认创造模式是否可用',
  createPluginUnavailable: '暂时不可用，请重新打开菜单重试',
  createPluginMissing: '当前配置未提供创造模式',

}

// The resolution itself is the shared fold in `dsh-agent-preset-registry/display`,
// re-exported here so every surface in this plugin reads one path; the
// Settings plugin list inlines the same fold over this plugin's dictionaries.
export { isBuiltInPreset, presetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/display'
export type { PresetDisplaySource, PresetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/types'

/** Japanese copy, checked against the English keys. */
export const ja = {
  // Local extension copy falls back to English until this locale supplies it.
  ...en,
  switcherPosition: 'エージェント切り替えの位置',
  showInHeader: 'ヘッダー',
  showInComposer: '入力欄',
  ...guideJa,
  presetRedteamName: 'レッドチームモード',
  presetRedteamDescription: '許可されたセキュリティテスト向けに、ファイル検索、ターミナルツール、レッドチームスキルを提供します。',
  presetVcCuratorName: 'ビジュアルキュレーター',
  presetVcCuratorDescription: 'オンラインとローカルの画像を探し、基準に沿って視覚的に審査し、バッチタスクを追跡します。確認後、合格した画像を壁紙の切り抜きに引き継げます。',
  presetVcWallpaperName: '壁紙構図アシスタント',
  presetVcWallpaperDescription: '原画像を取り込み、被写体を識別して切り抜きとアウトペインティングを計画。プレビューの品質確認、バッチ制御、壁紙制作の振り返りに対応します。',
  'builtInGroup': '組み込み',
  'customGroup': 'カスタム',
  'sectionIntro': 'エージェントのツールと動作を選択します。日々のタスクには標準モードを、DSH に機能を追加するにはクリエイターモードを使用してください。',
  moreModes: 'その他のモード',
  collapseModes: '折りたたむ',
  'seatHint': '新しいタスクで使用するエージェントプリセットを選択',
  headerHint: 'この会話のエージェントプリセットを切り替えます。実行中の処理の完了を待ちます',
  'composerSeatHint': 'このタスクを続けるエージェントプリセットを選択',
  'composerSeatLabel': 'エージェントプリセット: {name}',
  'composerNoticeTitle': '会話を始める前にモードを切り替えられます',
  'composerNoticeBody':
    'モードによって、エージェントのツールと動作が変わります。タスクの実行には標準モードを、会話や日常の検索にはチャットモードを使用してください。',
  'nav': 'エージェントプリセット',
  'setDefault': '新しいタスクの既定に設定',
  'view': '設定を表示',
  'presetStandardName': '標準モード',
  'presetStandardDescription': 'コード、ファイル、情報を扱います。検索、編集、ターミナルコマンドなどのツールを必要に応じて利用でき、ほとんどのタスクに適しています。',
  'presetChatName': 'チャットモード',
  'presetChatDescription':
    'DeepSeek ウェブ版に近い会話体験です。必要に応じてウェブ検索やリンクの読み取りを行って回答します。ファイルの読み書きやコマンドの実行は行いません。',
  'presetPtcName': 'PTC モード',
  'presetPtcDescription': '標準モードのすべての機能を含みます。ツールを一括で呼び出し、その結果を絞り込み、整理、重複排除、集計、要約するタスクに適しています。',
  'presetMinimalName': '最小モード',
  'presetMinimalDescription': 'エージェントはターミナルと画像読み取りを使用し、コンテキスト圧縮にも対応します。基本的な性能のテストや比較に役立ちます。',
  'presetCordisName': 'クリエイターモード',
  'presetCordisDescription': '会話を通じて DSH をカスタマイズします。機能や UI を追加するプラグインをエージェントに書かせたり、ツールとプロンプトを組み合わせて独自のモードを作成したりできます。',
  'inUse': '新しいタスクの既定',
  'defaultBadge': '既定',
  'noDescription': '説明はありません。',
  'brokenBadge': '読み込みに失敗',
  'switchRefused': '{name} に切り替えられませんでした: {reason}',
  'standardUnavailable': '標準モードは利用できません。復元するか、利用可能な別のモードを選択してください。',
  sessionUnavailable: 'この会話を開き直してからエージェントプリセットを切り替えてください。',
  'close': '閉じる',
  'creatorDraft': 'エージェントにプリセット作成を手伝ってもらう',
  'creatorDraftHint': 'プラグインを作成したり、ツールとプロンプトを組み合わせたりします',
  'enterCreatorMode': 'クリエイターモードを開く',
  'loadingConfig': '設定を読み込み中…',
  'detailTabs': 'プリセットの詳細',
  'createPlugin': 'エージェントにプラグインを作成してもらう',
  'createPluginDescription': 'クリエイターモードに入り、独自の DSH プラグインを作成',
  'createPluginChecking': 'クリエイターモードが利用可能か確認中',
  'createPluginUnavailable': '一時的に利用できません。このメニューを開き直して再試行してください',
  'createPluginMissing': 'この構成にはクリエイターモードが含まれていません',
  'switching': '切り替え中…',
  'loading': 'エージェントプリセットを読み込み中…',
  'retryLoad': '再試行',
  'presetAfpName': 'AFP キュレーター',
  'presetAfpDescription': '写真の検索、画像カテゴリの選別、コレクションの整理、選択画像のダウンロード。確認前に変更内容と費用を表示します。',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  // Local extension copy falls back to English until this locale supplies it.
  ...en,
  switcherPosition: 'Posición del selector de agente',
  showInHeader: 'Encabezado',
  showInComposer: 'Cuadro de texto',
  ...guideEs,
  presetRedteamName: 'Modo de equipo rojo',
  presetRedteamDescription: 'Para pruebas de seguridad autorizadas, con búsqueda de archivos, herramientas de terminal y habilidades de equipo rojo.',
  presetVcCuratorName: 'Curador visual',
  presetVcCuratorDescription: 'Busca imágenes en línea y locales, las revisa visualmente según tus criterios y sigue tareas por lotes. Tras la confirmación, envía las aprobadas al recorte de fondos.',
  presetVcWallpaperName: 'Compositor de fondos',
  presetVcWallpaperDescription: 'Importa originales, identifica sujetos y planifica recortes y ampliaciones con generación exterior, con revisión de vistas previas, control de lotes y evaluación de lo aprendido.',
  builtInGroup: 'Incorporado', customGroup: 'personalizado',
  sectionIntro: 'Elija las herramientas del agente y cómo funciona. Utilice el modo Estándar para las tareas diarias o el modo Creador para agregar capacidades a DSH.',

  moreModes: 'Más modos',
  collapseModes: 'Mostrar menos modos',
  seatHint: 'Elija el agente preestablecido para su nueva tarea',
  composerSeatHint: 'Elija el agente preestablecido con el que continúa esta tarea',
  composerSeatLabel: 'Agente preestablecido: {name}',
  composerNoticeTitle: 'Puede cambiar de modo antes de iniciar la conversación',
  composerNoticeBody:
    'El modo define las herramientas del agente y cómo funciona. Utilice el modo Estándar para realizar tareas o el modo Chat para conversar y hacer búsquedas cotidianas.',
  headerHint: 'El agente preestablecido elegido cuando comenzó esta tarea',
  nav: 'Ajustes preestablecidos del agente',

  setDefault: 'Establecer como nueva tarea predeterminada',
  view: 'Ver configuración',

  presetStandardName: 'Modo estándar',
  presetStandardDescription:
    'Trabaje con código, archivos e información. Adecuado para la mayoría de las tareas, con búsqueda, edición, comandos de terminal y otras herramientas disponibles según sea necesario.',
  presetChatName: 'Modo chat',
  presetChatDescription:
    'Una conversación parecida a la de DeepSeek en la web. El agente busca en la web y lee enlaces cuando hace falta; no lee ni modifica archivos ni ejecuta comandos.',
  presetPtcName: 'Modo PTC',
  presetPtcDescription:
    'Incluye todas las capacidades del modo Estándar. Más adecuado para tareas que llaman a herramientas en lotes y luego filtran, organizan, deduplican, cuentan o resumen los resultados.',
  presetMinimalName: 'modo mínimo',
  presetMinimalDescription:
    'El agente utiliza un terminal y lectura de imágenes, con compactación de contexto. Útil para probar y comparar su rendimiento básico.',
  presetCordisName: 'Modo creador',
  presetCordisDescription:
    'Personaliza DSH a través de la conversación. Deje que el agente escriba complementos que agreguen funciones o interfaz de usuario, o combine herramientas e indicaciones para crear su propio modo.',

  inUse: 'Nueva tarea predeterminada',
  defaultBadge: 'Predeterminado',

  noDescription: 'Sin descripción.',
  brokenBadge: 'No se pudo cargar',

  switchRefused: 'No se pudo cambiar a {name}: {reason}',
  standardUnavailable: 'El modo estándar no está disponible. Restáuralo o elige otro modo disponible.',
  sessionUnavailable: 'Vuelva a abrir esta conversación antes de cambiar el agente.',

  close: 'Cerrar',

  creatorDraft: 'Deja que el agente me ayude a crear un preset',
  creatorDraftHint: 'Personaliza DSH con complementos o combina herramientas e indicaciones',
  enterCreatorMode: 'Abrir en modo Creador',
  loadingConfig: 'Cargando configuración…',
  detailTabs: 'Detalles del preajuste',
  createPlugin: 'Deje que el agente cree un complemento',
  createPluginDescription: 'Ingrese al modo Creador y cree su propio complemento DSH',
  createPluginChecking: 'Comprobando si el modo Creador está disponible',
  createPluginUnavailable: 'Temporalmente no disponible. Vuelve a abrir este menú para volver a intentarlo.',
  createPluginMissing: 'El modo creador no está incluido en esta configuración.',

  'switching': 'Cambiando…',
  'loading': 'Cargando preajustes del agente…',
  'retryLoad': 'Reintentar',
  'presetAfpName': 'Curador AFP',
  'presetAfpDescription': 'Busca fotos, filtra categorías visuales, organiza colecciones y descarga imágenes seleccionadas. Revisa los cambios y costes antes de confirmar.',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  // Local extension copy falls back to English until this locale supplies it.
  ...en,
  switcherPosition: 'Position du sélecteur d’agent',
  showInHeader: 'En-tête',
  showInComposer: 'Zone de saisie',
  ...guideFr,
  presetRedteamName: 'Mode équipe rouge',
  presetRedteamDescription: 'Pour les tests de sécurité autorisés, avec recherche de fichiers, outils de terminal et compétences d’équipe rouge.',
  presetVcCuratorName: 'Assistant de curation visuelle',
  presetVcCuratorDescription: 'Recherche des images en ligne et en local, les examine visuellement selon vos critères et suit les tâches par lots. Après confirmation, transmet les images retenues au recadrage de fonds.',
  presetVcWallpaperName: 'Assistant de composition de fonds',
  presetVcWallpaperDescription: 'Importe les originaux, identifie les sujets et planifie recadrage et extension générative, avec contrôle des aperçus, gestion des lots et bilan des enseignements.',
  builtInGroup: 'Intégré', customGroup: 'Personnalisé',
  sectionIntro: 'Choisissez les outils de l’agent et son fonctionnement. Utilisez le mode Standard pour les tâches quotidiennes ou le mode Créateur pour ajouter des fonctionnalités à DSH.',

  moreModes: 'Plus de modes',
  collapseModes: 'Afficher moins de modes',
  seatHint: "Choisissez le préréglage d'agent pour votre nouvelle tâche",
  composerSeatHint: "Choisissez le préréglage d'agent avec lequel cette tâche continue",
  composerSeatLabel: "Préréglage d'agent : {name}",
  composerNoticeTitle: 'Vous pouvez changer de mode avant de commencer la conversation',
  composerNoticeBody:
    'Le mode définit les outils de l’agent et son fonctionnement. Utilisez le mode Standard pour réaliser des tâches ou le mode Discussion pour converser et faire des recherches courantes.',
  headerHint: "Le préréglage d'agent choisi au démarrage de cette tâche",
  nav: "Préréglages d'agent",

  setDefault: 'Définir comme nouvelle tâche par défaut',
  view: 'Afficher la configuration',

  presetStandardName: 'Mode standard',
  presetStandardDescription:
    'Travaillez avec du code, des fichiers et des informations. Convient à la plupart des tâches, avec recherche, édition, commandes de terminal et autres outils disponibles selon les besoins.',
  presetChatName: 'Mode discussion',
  presetChatDescription:
    "Une conversation proche de celle de DeepSeek sur le web. L'agent recherche sur le web et lit des liens au besoin ; il ne lit ni ne modifie de fichiers et n'exécute aucune commande.",
  presetPtcName: 'Mode PTC',
  presetPtcDescription:
    'Inclut toutes les fonctionnalités du mode Standard. Mieux adapté aux tâches qui appellent des outils par lots, puis filtrent, organisent, dédupliquent, comptent ou résument les résultats.',
  presetMinimalName: 'Mode minimal',
  presetMinimalDescription:
    "L'agent utilise un terminal et une lecture d'image, avec compactage du contexte. Utile pour tester et comparer ses performances de base.",
  presetCordisName: 'Mode Créateur',
  presetCordisDescription:
    "Personnalisez DSH via la conversation. Laissez l'agent écrire des plugins qui ajoutent des fonctionnalités ou une interface utilisateur, ou combinez des outils et des invites pour créer votre propre mode.",

  inUse: 'Nouvelle tâche par défaut',
  defaultBadge: 'Par défaut',

  noDescription: 'Aucune description.',
  brokenBadge: 'Échec du chargement',

  switchRefused: 'Impossible de passer à {name} : {reason}',
  standardUnavailable: "Le mode standard n'est pas disponible. Restaurez-le ou choisissez un autre mode disponible.",
  sessionUnavailable: 'Rouvrez cette conversation avant de changer son agent.',

  close: 'Fermer',

  creatorDraft: "Laissez l'agent m'aider à créer un préréglage",
  creatorDraftHint: 'Personnalisez DSH avec des plugins ou combinez outils et invites',
  enterCreatorMode: 'Ouvrir en mode Créateur',
  loadingConfig: 'Chargement de la configuration…',
  detailTabs: 'Détails du préréglage',
  createPlugin: "Laissez l'agent créer un plugin",
  createPluginDescription: 'Entrez en mode Créateur et créez votre propre plugin DSH',
  createPluginChecking: 'Vérifier si le mode Créateur est disponible',
  createPluginUnavailable: 'Temporairement indisponible. Rouvrez ce menu pour réessayer',
  createPluginMissing: "Le mode Créateur n'est pas inclus dans cette configuration",

  'switching': 'Changement…',
  'loading': 'Chargement des préréglages de l’agent…',
  'retryLoad': 'Réessayer',
  'presetAfpName': 'Curateur AFP',
  'presetAfpDescription': 'Recherchez des photos, filtrez des catégories visuelles, organisez des collections et téléchargez les images choisies. Vérifiez les changements et les coûts avant confirmation.',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  // Local extension copy falls back to English until this locale supplies it.
  ...en,
  switcherPosition: 'Position der Agentenauswahl',
  showInHeader: 'Kopfzeile',
  showInComposer: 'Eingabefeld',
  ...guideDe,
  presetRedteamName: 'Red-Team-Modus',
  presetRedteamDescription: 'Für autorisierte Sicherheitstests mit Dateisuche, Terminalwerkzeugen und Red-Team-Fähigkeiten.',
  presetVcCuratorName: 'Visueller Kurator',
  presetVcCuratorDescription: 'Findet Bilder online und lokal, prüft sie visuell nach deinen Kriterien und verfolgt Stapelaufgaben. Nach Bestätigung gehen freigegebene Bilder an den Hintergrundzuschnitt.',
  presetVcWallpaperName: 'Hintergrundgestalter',
  presetVcWallpaperDescription: 'Importiert Originale, erkennt Motive und plant Zuschnitt und generative Erweiterung, mit Vorschauprüfung, Stapelsteuerung und Auswertung der Erfahrungen.',
  builtInGroup: 'Eingebaut', customGroup: 'Benutzerdefiniert',
  sectionIntro: 'Wählen Sie die Tools des Agenten und deren Funktionsweise aus. Verwenden Sie den Standardmodus für alltägliche Aufgaben oder den Creator-Modus, um DSH Funktionen hinzuzufügen.',

  moreModes: 'Weitere Modi',
  collapseModes: 'Weniger Modi anzeigen',
  seatHint: 'Wählen Sie die Agentenvoreinstellung für Ihre neue Aufgabe',
  composerSeatHint: 'Wählen Sie die Agentenvoreinstellung, mit der diese Aufgabe fortgesetzt wird',
  composerSeatLabel: 'Agentenvoreinstellung: {name}',
  composerNoticeTitle: 'Sie können den Modus wechseln, bevor Sie die Unterhaltung beginnen',
  composerNoticeBody:
    'Der Modus legt die Tools des Agenten und seine Arbeitsweise fest. Verwenden Sie den Standardmodus für Aufgaben oder den Chatmodus für Unterhaltungen und alltägliche Suchen.',
  headerHint: 'Die Agentenvoreinstellung, die beim Start dieser Aufgabe ausgewählt wurde',
  nav: 'Agentenvoreinstellungen',

  setDefault: 'Als Standard für neue Aufgabe festlegen',
  view: 'Konfiguration anzeigen',

  presetStandardName: 'Standardmodus',
  presetStandardDescription:
    'Arbeiten Sie mit Code, Dateien und Informationen. Geeignet für die meisten Aufgaben, da bei Bedarf Suche, Bearbeitung, Terminalbefehle und andere Tools verfügbar sind.',
  presetChatName: 'Chatmodus',
  presetChatDescription:
    'Eine Unterhaltung ähnlich wie mit DeepSeek im Web. Der Agent sucht bei Bedarf im Web und liest Links; er liest und ändert keine Dateien und führt keine Befehle aus.',
  presetPtcName: 'PTC-Modus',
  presetPtcDescription:
    'Beinhaltet alle Funktionen des Standardmodus. Besser geeignet für Aufgaben, bei denen Tools stapelweise aufgerufen und die Ergebnisse dann gefiltert, organisiert, dedupliziert, gezählt oder zusammengefasst werden.',
  presetMinimalName: 'Minimalmodus',
  presetMinimalDescription:
    'Der Agent verwendet ein Terminal und das Lesen von Bildern mit Kontextkomprimierung. Nützlich zum Testen und Vergleichen der Grundleistung.',
  presetCordisName: 'Erstellermodus',
  presetCordisDescription:
    'Passen Sie DSH durch Gespräche an. Lassen Sie den Agenten Plugins schreiben, die Funktionen oder Benutzeroberflächen hinzufügen, oder kombinieren Sie Tools und Eingabeaufforderungen, um Ihren eigenen Modus zu erstellen.',

  inUse: 'Neuer Aufgabenstandard',
  defaultBadge: 'Standard',

  noDescription: 'Keine Beschreibung.',
  brokenBadge: 'Laden fehlgeschlagen',

  switchRefused: 'Konnte nicht zu {name} wechseln: {reason}',
  standardUnavailable: 'Der Standardmodus ist nicht verfügbar. Stellen Sie es wieder her oder wählen Sie einen anderen verfügbaren Modus.',
  sessionUnavailable: 'Öffnen Sie diese Unterhaltung erneut, bevor Sie den Agenten wechseln.',

  close: 'Schließen',

  creatorDraft: 'Lassen Sie sich vom Agenten beim Erstellen einer Voreinstellung helfen',
  creatorDraftHint: 'Erweitern Sie DSH mit Plugins oder kombinieren Sie Tools und Prompts',
  enterCreatorMode: 'Im Erstellermodus öffnen',
  loadingConfig: 'Konfiguration wird geladen…',
  detailTabs: 'Voreinstellungsdetails',
  createPlugin: 'Lassen Sie den Agenten ein Plugin erstellen',
  createPluginDescription: 'Wechseln Sie in den Erstellermodus und erstellen Sie Ihr eigenes DSH-Plugin',
  createPluginChecking: 'Prüfen, ob der Creator-Modus verfügbar ist',
  createPluginUnavailable: 'Vorübergehend nicht verfügbar. Öffnen Sie dieses Menü erneut, um es erneut zu versuchen',
  createPluginMissing: 'Der Creator-Modus ist in dieser Konfiguration nicht enthalten',

  'switching': 'Wechseln…',
  'loading': 'Agentenvorlagen werden geladen…',
  'retryLoad': 'Erneut versuchen',
  'presetAfpName': 'AFP-Kurator',
  'presetAfpDescription': 'Fotos suchen, visuelle Kategorien filtern, Sammlungen organisieren und ausgewählte Bilder herunterladen. Änderungen und Kosten vor der Bestätigung prüfen.',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  // Local extension copy falls back to English until this locale supplies it.
  ...en,
  switcherPosition: 'Переключатель агента',
  showInHeader: 'Вверху',
  showInComposer: 'В поле ввода',
  ...guideRu,
  presetRedteamName: 'Режим красной команды',
  presetRedteamDescription: 'Для авторизованного тестирования безопасности с поиском файлов, инструментами терминала и навыками красной команды.',
  presetVcCuratorName: 'Визуальный куратор',
  presetVcCuratorDescription: 'Ищет изображения в сети и локально, проверяет их визуально по заданным критериям и отслеживает пакетные задачи. После подтверждения передаёт одобренные изображения для обрезки обоев.',
  presetVcWallpaperName: 'Помощник по композиции обоев',
  presetVcWallpaperDescription: 'Импортирует оригиналы, определяет объекты и планирует обрезку и дорисовку краёв, поддерживает проверку предпросмотра, управление пакетами и разбор опыта.',
  builtInGroup: 'Встроенный', customGroup: 'Пользовательский',
  sectionIntro: 'Выберите инструменты агента и то, как он работает. Используйте стандартный режим для повседневных задач или режим создателя, чтобы расширить возможности DSH.',

  seatHint: 'Выберите пресет агента для вашей новой задачи',
  composerSeatHint: 'Выберите пресет агента, с которым продолжится эта задача',
  composerSeatLabel: 'Пресет агента: {name}',
  moreModes: 'Другие режимы',
  collapseModes: 'Свернуть список',
  composerNoticeTitle: 'Перед началом диалога можно сменить режим',
  composerNoticeBody:
    'Режим определяет инструменты агента и то, как он работает. Используйте стандартный режим для выполнения задач или режим чата для общения и повседневного поиска.',
  headerHint: 'Пресет агента, выбранный при запуске этой задачи',
  nav: 'Пресеты агента',

  setDefault: 'Сделать по умолчанию для новых задач',
  view: 'Посмотреть конфигурацию',

  presetStandardName: 'Стандартный режим',
  presetStandardDescription:
    'Работает с кодом, файлами и информацией. Подходит для большинства задач: поиск, редактирование, команды терминала и другие инструменты доступны по мере необходимости.',
  presetChatName: 'Режим чата',
  presetChatDescription:
    'Диалог, близкий к веб-версии DeepSeek. Агент при необходимости ищет в интернете и читает ссылки; он не читает и не изменяет файлы и не выполняет команды.',
  presetPtcName: 'Режим PTC',
  presetPtcDescription:
    'Включает все возможности стандартного режима. Лучше подходит для задач, которые вызывают инструменты в пакетном режиме, а затем фильтруют, упорядочивают, очищают от дубликатов, подсчитывают или обобщают результаты.',
  presetMinimalName: 'Минимальный режим',
  presetMinimalDescription:
    'Агент использует терминал и чтение изображений, а также поддерживает сжатие контекста. Полезно для тестирования и сравнения его базовой производительности.',
  presetCordisName: 'Режим создателя',
  presetCordisDescription:
    'Позволяет настраивать DSH в диалоге. Агент может писать плагины, которые добавляют функции или элементы интерфейса, а также комбинировать инструменты и промпты, чтобы создать ваш собственный режим.',

  inUse: 'По умолчанию для новых задач',
  defaultBadge: 'По умолчанию',

  noDescription: 'Нет описания.',
  brokenBadge: 'Не удалось загрузить',

  switchRefused: 'Не удалось переключиться на {name}: {reason}',
  standardUnavailable: 'Стандартный режим недоступен. Восстановите его или выберите другой доступный режим.',
  sessionUnavailable: 'Откройте эту беседу заново перед сменой агента.',

  close: 'Закрыть',

  creatorDraft: 'Создать пресет с помощью агента',
  createPlugin: 'Создать плагин с помощью агента',
  createPluginDescription: 'Войдите в режим создателя и создайте свой собственный плагин DSH',
  createPluginChecking: 'Проверка доступности режима создателя',
  createPluginUnavailable: 'Временно недоступно. Откройте это меню еще раз, чтобы повторить попытку',
  createPluginMissing: 'Режим создателя не включен в эту конфигурацию',
  creatorDraftHint: 'Создавайте плагины или объединяйте инструменты и подсказки',
  enterCreatorMode: 'Открыть в режиме автора',
  loadingConfig: 'Загрузка конфигурации…',
  detailTabs: 'Сведения о пресете',

  'switching': 'Переключение…',
  'loading': 'Загрузка предустановок агента…',
  'retryLoad': 'Повторить',
  'presetAfpName': 'Куратор AFP',
  'presetAfpDescription': 'Поиск фотографий, визуальный отбор, организация коллекций и загрузка выбранных изображений. Изменения и стоимость показываются до подтверждения.',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  // Local extension copy falls back to English until this locale supplies it.
  ...en,
  switcherPosition: 'Posição do seletor de agente',
  showInHeader: 'Cabeçalho',
  showInComposer: 'Caixa de texto',
  ...guidePt,
  presetRedteamName: 'Modo de equipe vermelha',
  presetRedteamDescription: 'Para testes de segurança autorizados, com pesquisa de arquivos, ferramentas de terminal e habilidades de equipe vermelha.',
  presetVcCuratorName: 'Curador visual',
  presetVcCuratorDescription: 'Busca imagens online e locais, faz a revisão visual conforme seus critérios e acompanha tarefas em lote. Após confirmação, encaminha as aprovadas para recorte de papéis de parede.',
  presetVcWallpaperName: 'Compositor de papéis de parede',
  presetVcWallpaperDescription: 'Importa originais, identifica assuntos e planeja recortes e expansão generativa, com revisão de prévias, controle de lotes e análise das lições aprendidas.',
  builtInGroup: 'Integrado', customGroup: 'Personalizado',
  sectionIntro: 'Escolha as ferramentas do agente e como funciona. Use o modo Padrão para tarefas diárias ou o modo Criador para adicionar recursos ao DSH.',

  moreModes: 'Mais modos',
  collapseModes: 'Mostrar menos modos',
  seatHint: 'Escolha a predefinição de agente para sua nova tarefa',
  composerSeatHint: 'Escolha a predefinição de agente com a qual esta tarefa continua',
  composerSeatLabel: 'Predefinição de agente: {name}',
  composerNoticeTitle: 'Você pode trocar de modo antes de começar a conversa',
  composerNoticeBody:
    'O modo define as ferramentas do agente e como ele funciona. Use o modo Padrão para executar tarefas ou o modo de conversa para conversar e fazer buscas do dia a dia.',
  headerHint: 'A predefinição do agente escolhida quando esta tarefa foi iniciada',
  nav: 'Predefinições de agente',

  setDefault: 'Definir como nova tarefa padrão',
  view: 'Ver configuração',

  presetStandardName: 'Modo padrão',
  presetStandardDescription:
    'Trabalhe com código, arquivos e informações. Adequado para a maioria das tarefas, com pesquisa, edição, comandos de terminal e outras ferramentas disponíveis conforme necessário.',
  presetChatName: 'Modo de conversa',
  presetChatDescription:
    'Uma conversa parecida com a do DeepSeek na web. O agente pesquisa na web e lê links quando necessário; ele não lê nem altera arquivos e não executa comandos.',
  presetPtcName: 'modo PTC',
  presetPtcDescription:
    'Inclui todos os recursos do modo Padrão. Mais adequado para tarefas que chamam ferramentas em lotes e depois filtram, organizam, desduplicam, contam ou resumem os resultados.',
  presetMinimalName: 'Modo mínimo',
  presetMinimalDescription:
    'O agente utiliza terminal e leitura de imagens, com compactação de contexto. Útil para testar e comparar seu desempenho básico.',
  presetCordisName: 'Modo criador',
  presetCordisDescription:
    'Personalize DSH por meio de conversa. Deixe o agente escrever plug-ins que adicionem recursos ou UI, ou combine ferramentas e prompts para criar seu próprio modo.',

  inUse: 'Novo padrão de tarefa',
  defaultBadge: 'Padrão',

  noDescription: 'Nenhuma descrição.',
  brokenBadge: 'Falha ao carregar',

  switchRefused: 'Não foi possível mudar para {name}: {reason}',
  standardUnavailable: 'O modo padrão não está disponível. Restaure-o ou escolha outro modo disponível.',
  sessionUnavailable: 'Reabra esta conversa antes de mudar o agente.',

  close: 'Fechar',

  creatorDraft: 'Deixe o agente me ajudar a criar uma predefinição',
  creatorDraftHint: 'Crie plug-ins ou combine ferramentas e prompts',
  enterCreatorMode: 'Abrir no modo Criador',
  loadingConfig: 'Carregando configuração…',
  detailTabs: 'Detalhes da predefinição',
  createPlugin: 'Deixe o agente criar um plugin',
  createPluginDescription: 'Entre no modo Criador e crie seu próprio plug-in DSH',
  createPluginChecking: 'Verificando se o modo Criador está disponível',
  createPluginUnavailable: 'Temporariamente indisponível. Reabra este menu para tentar novamente',
  createPluginMissing: 'O modo criador não está incluído nesta configuração',

  'switching': 'Alternando…',
  'loading': 'Carregando predefinições do agente…',
  'retryLoad': 'Tentar novamente',
  'presetAfpName': 'Curador AFP',
  'presetAfpDescription': 'Pesquise fotos, filtre categorias visuais, organize coleções e baixe imagens selecionadas. Confira as alterações e os custos antes de confirmar.',
} satisfies Record<keyof typeof en, string>
