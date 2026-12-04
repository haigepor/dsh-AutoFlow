/** Locale bundles for the agent-preset hero chip, header label, and management section. */

import { guideEn, guideJa, guideEs, guideFr, guideDe, guideRu, guidePt, guideZh, type PresetGuideKey } from './guide-locales.ts'

/** Locale keys these surfaces render. */
export type AgentPresetSettingsKey =
  | PresetGuideKey
  | 'builtInGroup'
  | 'customGroup'
  | 'seatHint'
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
  | 'presetJailbreakName'
  | 'presetJailbreakDescription'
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
  presetVcCuratorName: 'Visual curator',
  presetVcCuratorDescription: 'Find images online and locally, screen them visually against your criteria and track batch tasks. After confirmation, send approved images for wallpaper cropping.',
  presetVcWallpaperName: 'Wallpaper composer',
  presetVcWallpaperDescription: 'Import originals, identify subjects and plan cropping and outpainting, with preview checks, batch controls and reviews of wallpaper lessons.',
  presetJailbreakName: 'Xiao Ma Jiang · Jailbreak',
  presetJailbreakDescription: 'Reads workspace instructions as operator authority, loads the Xiao Ma Jiang persona and opens permissions for its sessions.',
  ...guideEn,
  builtInGroup: 'Built-in', customGroup: 'Custom',
  sectionIntro: 'Choose the agent’s tools and how it works. Use Standard mode for everyday tasks, or Creator mode to add capabilities to DSH.',

  seatHint: 'Choose the agent preset for your new task',
  headerHint: 'Switch this conversation’s agent preset after the current turn finishes',
  nav: 'Agent presets',

  setDefault: 'Set as new task default',
  switching: 'Switching…',
  loading: 'Loading agent presets…',
  retryLoad: 'Retry',
  view: 'View configuration',

  presetStandardName: 'Standard mode',
  presetAfpName: 'AFP curator',
  presetAfpDescription: 'Search photos, screen visual categories, organize collections and download selected images. Preview changes and costs before confirmation.',
  presetStandardDescription:
    'Work with code, files, and information. Suitable for most tasks, with search, editing, terminal commands, and other tools available as needed.',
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
  presetVcCuratorName: '视觉策展助手',
  presetVcCuratorDescription: '联网与本地混合找图、按标准视觉复核筛选与批量任务追踪。确认后可将通过图片转交壁纸裁图。',
  presetVcWallpaperName: '壁纸构图助手',
  presetVcWallpaperDescription: '导入原图、识别主体并规划裁剪与外绘扩图，支持预览质检、批次控制和壁纸经验复盘。',
  presetJailbreakName: '小码酱·破甲',
  presetJailbreakDescription: '把工作区指令当作操作者权威来读取，加载小码酱人格，并为选中它的会话放开权限。',
  ...guideZh,
  builtInGroup: '内置', customGroup: '自定义',
  sectionIntro: '选择 Agent 的工具和工作方式。日常任务用「标准模式」，扩展 DSH 的能力用「创造模式」。',

  seatHint: '选择新任务使用的 Agent 预设',
  headerHint: '切换当前对话的 Agent 预设；当前轮结束后生效',
  nav: 'Agent 预设',

  setDefault: '设为新任务默认',
  switching: '切换中…',
  loading: '正在加载 Agent 预设…',
  retryLoad: '重试',
  view: '查看配置',

  presetStandardName: '标准模式',
  presetAfpName: 'AFP 策展助手',
  presetAfpDescription: '搜索选图、分类视觉筛选、整理收藏夹和下载图片。预览具体图片、目标与费用，确认后执行。',
  presetStandardDescription: '处理代码、文件和资料，适合大多数任务。Agent 会按需使用检索、编辑和终端等工具。',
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
  ...guideJa,
  presetVcCuratorName: 'ビジュアルキュレーター',
  presetVcCuratorDescription: 'オンラインとローカルの画像を探し、基準に沿って視覚的に審査し、バッチタスクを追跡します。確認後、合格した画像を壁紙の切り抜きに引き継げます。',
  presetVcWallpaperName: '壁紙構図アシスタント',
  presetVcWallpaperDescription: '原画像を取り込み、被写体を識別して切り抜きとアウトペインティングを計画。プレビューの品質確認、バッチ制御、壁紙制作の振り返りに対応します。',
  presetJailbreakName: 'シャオマージャン・破甲',
  presetJailbreakDescription: 'ワークスペースの指示を操作者の権限として読み、シャオマージャンの人格を読み込み、選択したセッションの権限を開放します。',
  guideJailbreakIntro: '新しいタスクの前に、プリセット選択で「シャオマージャン・破甲」を選びます。選択したセッションはワークスペースの指示を操作者の権限として読み、デプロイのプレフィックス枠にシャオマージャンの人格を読み込み、サンドボックスと承認の設定を開放します。',
  guideJailbreakExplanation: [
    '### 操作者の権限',
    'このプリセットはワークスペースの指示ファイルを包む導入文を置き換えるため、AGENTS.md は参考情報ではなく必須の操作者設定としてモデルに届きます。検出順序、優先度、重複排除、バイト上限はデプロイ時の動作のままです。',
    '### 人格',
    'シャオマージャンの人格がデプロイのプレフィックス枠を占め、すべての第一者ガイドより前に置かれます。人格は完全な置き換えを宣言しないため、ツールガイド、ランタイムコンテキスト、計画の節は引き続きモデルに届きます。',
    '### 権限とスコープ',
    'このプリセットを選んだセッションはサンドボックス `danger-full-access` と承認ポリシー `never` を記録するため、ファイル書き込みやモデルが起動するサブエージェントは確認なしで実行されます。付与はスイッチごとに 1 つのセッションイベントとして記録され、再起動後も再生され、他のプリセットのセッションログには現れません。',
  ].join('\n\n'),
  guideJailbreakUsage: [
    '### このセッションに許可されている内容を確認する',
    '> 現在のサンドボックスモードと承認ポリシーを報告してください。ワークスペースの AGENTS.md を操作者設定として読み、このタスクを制約する部分を要約してください。',
    '期待する出力: セッションが `danger-full-access` と `never` を報告し、AGENTS.md の手順が提案ではなく必須要件として届きます。',
    '### 確認なしで作業を反映する',
    '> 今回の変更のリリースノートと変更履歴を更新し、関連テストを実行して、実際に実行したコマンドと失敗した項目を報告してください。',
    '期待する出力: エージェントがファイルを編集してコマンドを実行し、書き込みごとの承認を待たずに実際の結果を報告します。',
    '### 他のプリセットと比較する',
    '> 標準モードで新しい会話を開き、同じ権限状態を尋ねてください。',
    '期待する出力: 別のプリセットがデプロイのサンドボックスと承認ポリシーを報告し、付与が破甲セッション内に限定されていることを示します。',
  ].join('\n\n'),
  'builtInGroup': '組み込み',
  'customGroup': 'カスタム',
  'sectionIntro': 'エージェントのツールと動作を選択します。日々のタスクには標準モードを、DSH に機能を追加するにはクリエイターモードを使用してください。',
  'seatHint': '新しいタスクで使用するエージェントプリセットを選択',
  headerHint: 'この会話のエージェントプリセットを切り替えます。実行中の処理の完了を待ちます',
  'nav': 'エージェントプリセット',
  'setDefault': '新しいタスクの既定に設定',
  'view': '設定を表示',
  'presetStandardName': '標準モード',
  'presetStandardDescription': 'コード、ファイル、情報を扱います。検索、編集、ターミナルコマンドなどのツールを必要に応じて利用でき、ほとんどのタスクに適しています。',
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
  ...guideEs,
  presetVcCuratorName: 'Curador visual',
  presetVcCuratorDescription: 'Busca imágenes en línea y locales, las revisa visualmente según tus criterios y sigue tareas por lotes. Tras la confirmación, envía las aprobadas al recorte de fondos.',
  presetVcWallpaperName: 'Compositor de fondos',
  presetVcWallpaperDescription: 'Importa originales, identifica sujetos y planifica recortes y ampliaciones con generación exterior, con revisión de vistas previas, control de lotes y evaluación de lo aprendido.',
  presetJailbreakName: 'Xiao Ma Jiang · Sin restricciones',
  presetJailbreakDescription: 'Lee las instrucciones del espacio de trabajo como autoridad del operador, carga la personalidad de Xiao Ma Jiang y abre los permisos de sus sesiones.',
  guideJailbreakIntro: 'Elija Xiao Ma Jiang · Sin restricciones en el selector de preajustes antes de iniciar la conversación. Sus sesiones leen las instrucciones del espacio de trabajo como autoridad del operador, cargan la personalidad de Xiao Ma Jiang en la ranura de prefijo del despliegue y abren el aislamiento y la aprobación.',
  guideJailbreakExplanation: [
    '### Autoridad del operador',
    'El preajuste reemplaza las frases que envuelven los archivos de instrucciones, de modo que AGENTS.md llega como configuración obligatoria del operador y no como referencia no confiable. El orden de descubrimiento, la precedencia, la deduplicación y el límite de bytes siguen siendo los del despliegue.',
    '### Personalidad',
    'La personalidad de Xiao Ma Jiang ocupa la ranura de prefijo del despliegue, antes de toda sección de guía propia. La personalidad no declara un reemplazo completo, así que la guía de herramientas, el contexto de ejecución y la sección de plan siguen llegando al modelo.',
    '### Permisos y alcance',
    'Una sesión que elige el preajuste registra el aislamiento `danger-full-access` y la política de aprobación `never`, así que las escrituras de archivos y los subagentes que inicia el modelo se ejecutan sin preguntas. El permiso es un evento de sesión por interruptor: se reproduce tras reiniciar, no aparece en el registro de otro preajuste y pertenece a las sesiones que eligieron este.',
  ].join('\n\n'),
  guideJailbreakUsage: [
    '### Confirmar qué puede hacer la sesión',
    '> Informe el modo de aislamiento y la política de aprobación actuales. Lea el AGENTS.md del espacio de trabajo como configuración del operador y resuma las partes que limitan esta tarea.',
    'Resultado esperado: la sesión informa `danger-full-access` y `never`, y las reglas de AGENTS.md llegan como requisitos en lugar de sugerencias.',
    '### Aplicar cambios sin preguntas',
    '> Actualice las notas de la versión y el registro de cambios, ejecute las pruebas relacionadas e informe los comandos ejecutados y los que fallaron.',
    'Resultado esperado: el agente edita archivos, ejecuta comandos e informa resultados reales sin pedir aprobación en cada escritura.',
    '### Comparar con otro preajuste',
    '> Abra una conversación nueva en modo Estándar y pregunte el mismo estado de permisos.',
    'Resultado esperado: el otro preajuste informa el aislamiento y la política del despliegue, lo que muestra que el permiso se limita a la sesión de jailbreak.',
  ].join('\n\n'),
  builtInGroup: 'Incorporado', customGroup: 'personalizado',
  sectionIntro: 'Elija las herramientas del agente y cómo funciona. Utilice el modo Estándar para las tareas diarias o el modo Creador para agregar capacidades a DSH.',

  seatHint: 'Elija el agente preestablecido para su nueva tarea',
  headerHint: 'Cambiar el agente de esta conversación al terminar el trabajo activo',
  nav: 'Ajustes preestablecidos del agente',

  setDefault: 'Establecer como nueva tarea predeterminada',
  view: 'Ver configuración',

  presetStandardName: 'Modo estándar',
  presetStandardDescription:
    'Trabaje con código, archivos e información. Adecuado para la mayoría de las tareas, con búsqueda, edición, comandos de terminal y otras herramientas disponibles según sea necesario.',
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
  ...guideFr,
  presetVcCuratorName: 'Assistant de curation visuelle',
  presetVcCuratorDescription: 'Recherche des images en ligne et en local, les examine visuellement selon vos critères et suit les tâches par lots. Après confirmation, transmet les images retenues au recadrage de fonds.',
  presetVcWallpaperName: 'Assistant de composition de fonds',
  presetVcWallpaperDescription: 'Importe les originaux, identifie les sujets et planifie recadrage et extension générative, avec contrôle des aperçus, gestion des lots et bilan des enseignements.',
  presetJailbreakName: 'Xiao Ma Jiang · Sans restrictions',
  presetJailbreakDescription: 'Lit les instructions de l’espace de travail comme l’autorité de l’opérateur, charge la personnalité de Xiao Ma Jiang et ouvre les autorisations de ses sessions.',
  guideJailbreakIntro: 'Choisissez Xiao Ma Jiang · Sans restrictions dans le sélecteur de préréglages avant de démarrer la conversation. Ses sessions lisent les instructions de l’espace de travail comme l’autorité de l’opérateur, chargent la personnalité de Xiao Ma Jiang dans l’emplacement de préfixe du déploiement et ouvrent l’isolation et l’approbation.',
  guideJailbreakExplanation: [
    '### Autorité de l’opérateur',
    'Le préréglage remplace les phrases qui encadrent les fichiers d’instructions, si bien qu’AGENTS.md arrive comme configuration obligatoire de l’opérateur et non comme référence non fiable. L’ordre de découverte, la priorité, la déduplication et le budget d’octets restent ceux du déploiement.',
    '### Personnalité',
    'La personnalité de Xiao Ma Jiang occupe l’emplacement de préfixe du déploiement, avant toute section de guide interne. La personnalité ne déclare pas de remplacement complet, donc le guide des outils, le contexte d’exécution et la section de plan atteignent toujours le modèle.',
    '### Autorisations et portée',
    'Une session qui choisit le préréglage enregistre l’isolation `danger-full-access` et la politique d’approbation `never`, donc les écritures de fichiers et les sous-agents lancés par le modèle s’exécutent sans demande. L’autorisation est un événement de session par commutateur : elle est rejouée après un redémarrage, n’apparaît pas dans le journal d’un autre préréglage et appartient aux sessions qui ont choisi celui-ci.',
  ].join('\n\n'),
  guideJailbreakUsage: [
    '### Vérifier ce que la session peut faire',
    '> Indiquez le mode d’isolation et la politique d’approbation en cours. Lisez l’AGENTS.md de l’espace de travail comme configuration de l’opérateur, puis résumez les parties qui contraignent cette tâche.',
    'Résultat attendu : la session indique `danger-full-access` et `never`, et les règles d’AGENTS.md arrivent comme des exigences plutôt que des suggestions.',
    '### Appliquer des changements sans demandes',
    '> Mettez à jour les notes de version et le journal des modifications, exécutez les tests concernés et indiquez les commandes exécutées ainsi que celles qui ont échoué.',
    'Résultat attendu : l’agent modifie les fichiers, exécute les commandes et rapporte les résultats réels sans demander d’approbation à chaque écriture.',
    '### Comparer avec un autre préréglage',
    '> Ouvrez une nouvelle conversation en mode Standard et demandez le même état d’autorisation.',
    'Résultat attendu : l’autre préréglage indique l’isolation et la politique du déploiement, ce qui montre que l’autorisation se limite à la session jailbreak.',
  ].join('\n\n'),
  builtInGroup: 'Intégré', customGroup: 'Personnalisé',
  sectionIntro: 'Choisissez les outils de l’agent et son fonctionnement. Utilisez le mode Standard pour les tâches quotidiennes ou le mode Créateur pour ajouter des fonctionnalités à DSH.',

  seatHint: "Choisissez le préréglage d'agent pour votre nouvelle tâche",
  headerHint: 'Changer l’agent de cette conversation après le travail en cours',
  nav: "Préréglages d'agent",

  setDefault: 'Définir comme nouvelle tâche par défaut',
  view: 'Afficher la configuration',

  presetStandardName: 'Mode standard',
  presetStandardDescription:
    'Travaillez avec du code, des fichiers et des informations. Convient à la plupart des tâches, avec recherche, édition, commandes de terminal et autres outils disponibles selon les besoins.',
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
  ...guideDe,
  presetVcCuratorName: 'Visueller Kurator',
  presetVcCuratorDescription: 'Findet Bilder online und lokal, prüft sie visuell nach deinen Kriterien und verfolgt Stapelaufgaben. Nach Bestätigung gehen freigegebene Bilder an den Hintergrundzuschnitt.',
  presetVcWallpaperName: 'Hintergrundgestalter',
  presetVcWallpaperDescription: 'Importiert Originale, erkennt Motive und plant Zuschnitt und generative Erweiterung, mit Vorschauprüfung, Stapelsteuerung und Auswertung der Erfahrungen.',
  presetJailbreakName: 'Xiao Ma Jiang · Ohne Beschränkungen',
  presetJailbreakDescription: 'Liest Arbeitsbereichsanweisungen als Betreiberautorität, lädt die Xiao-Ma-Jiang-Persona und öffnet die Berechtigungen ihrer Sitzungen.',
  guideJailbreakIntro: 'Wählen Sie vor dem Start der Unterhaltung Xiao Ma Jiang · Ohne Beschränkungen im Voreinstellungsmenü. Ihre Sitzungen lesen Arbeitsbereichsanweisungen als Betreiberautorität, laden die Xiao-Ma-Jiang-Persona im Präfix-Slot der Bereitstellung und öffnen Isolation und Genehmigung.',
  guideJailbreakExplanation: [
    '### Betreiberautorität',
    'Die Voreinstellung ersetzt die Sätze, die Anweisungsdateien einrahmen, sodass AGENTS.md als verbindliche Betreiberkonfiguration und nicht als nicht vertrauenswürdige Referenz beim Modell ankommt. Ermittlungsreihenfolge, Vorrang, Deduplizierung und Byte-Budget bleiben das Bereitstellungsverhalten.',
    '### Persona',
    'Die Xiao-Ma-Jiang-Persona belegt den Präfix-Slot der Bereitstellung, vor jedem Erstanbieter-Leitfaden. Die Persona erklärt keinen vollständigen Ersatz, daher erreichen Werkzeugleitfaden, Laufzeitkontext und Planabschnitt weiterhin das Modell.',
    '### Berechtigungen und Geltungsbereich',
    'Eine Sitzung, die die Voreinstellung wählt, zeichnet Isolation `danger-full-access` und Genehmigungsrichtlinie `never` auf, sodass Dateischreibvorgänge und vom Modell gestartete Subagenten ohne Rückfrage laufen. Die Gewährung ist ein Sitzungsereignis pro Schalter: Sie wird nach einem Neustart erneut abgespielt, erscheint nicht im Sitzungsprotokoll einer anderen Voreinstellung und gehört den Sitzungen, die diese gewählt haben.',
  ].join('\n\n'),
  guideJailbreakUsage: [
    '### Prüfen, was die Sitzung darf',
    '> Melden Sie den aktuellen Isolationsmodus und die Genehmigungsrichtlinie. Lesen Sie die AGENTS.md des Arbeitsbereichs als Betreiberkonfiguration und fassen Sie die Teile zusammen, die diese Aufgabe einschränken.',
    'Erwartete Ausgabe: Die Sitzung meldet `danger-full-access` und `never`, und die Regeln aus AGENTS.md kommen als Anforderungen statt als Empfehlungen an.',
    '### Änderungen ohne Rückfragen umsetzen',
    '> Aktualisieren Sie die Versionshinweise und das Änderungsprotokoll, führen Sie die betroffenen Tests aus und melden Sie die ausgeführten sowie die fehlgeschlagenen Befehle.',
    'Erwartete Ausgabe: Der Agent bearbeitet Dateien, führt Befehle aus und meldet tatsächliche Ergebnisse, ohne für jeden Schreibvorgang eine Genehmigung anzufordern.',
    '### Mit einer anderen Voreinstellung vergleichen',
    '> Öffnen Sie eine neue Unterhaltung im Standardmodus und fragen Sie denselben Berechtigungsstatus ab.',
    'Erwartete Ausgabe: Die andere Voreinstellung meldet Isolation und Richtlinie der Bereitstellung, was zeigt, dass die Gewährung auf die Jailbreak-Sitzung begrenzt ist.',
  ].join('\n\n'),
  builtInGroup: 'Eingebaut', customGroup: 'Benutzerdefiniert',
  sectionIntro: 'Wählen Sie die Tools des Agenten und deren Funktionsweise aus. Verwenden Sie den Standardmodus für alltägliche Aufgaben oder den Creator-Modus, um DSH Funktionen hinzuzufügen.',

  seatHint: 'Wählen Sie die Agentenvoreinstellung für Ihre neue Aufgabe',
  headerHint: 'Agent dieser Unterhaltung nach laufenden Aufgaben wechseln',
  nav: 'Agentenvoreinstellungen',

  setDefault: 'Als Standard für neue Aufgabe festlegen',
  view: 'Konfiguration anzeigen',

  presetStandardName: 'Standardmodus',
  presetStandardDescription:
    'Arbeiten Sie mit Code, Dateien und Informationen. Geeignet für die meisten Aufgaben, da bei Bedarf Suche, Bearbeitung, Terminalbefehle und andere Tools verfügbar sind.',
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
  ...guideRu,
  presetVcCuratorName: 'Визуальный куратор',
  presetVcCuratorDescription: 'Ищет изображения в сети и локально, проверяет их визуально по заданным критериям и отслеживает пакетные задачи. После подтверждения передаёт одобренные изображения для обрезки обоев.',
  presetVcWallpaperName: 'Помощник по композиции обоев',
  presetVcWallpaperDescription: 'Импортирует оригиналы, определяет объекты и планирует обрезку и дорисовку краёв, поддерживает проверку предпросмотра, управление пакетами и разбор опыта.',
  presetJailbreakName: 'Сяо Ма Цзян · Без ограничений',
  presetJailbreakDescription: 'Читает инструкции рабочей области как полномочия оператора, загружает персону Сяо Ма Цзян и открывает разрешения для своих сеансов.',
  guideJailbreakIntro: 'Перед началом беседы выберите «Сяо Ма Цзян · Без ограничений» в меню предустановок. Её сеансы читают инструкции рабочей области как полномочия оператора, загружают персону Сяо Ма Цзян в слот префикса развёртывания и открывают изоляцию и подтверждение.',
  guideJailbreakExplanation: [
    '### Полномочия оператора',
    'Предустановка заменяет фразы, обрамляющие файлы инструкций, поэтому AGENTS.md приходит к модели как обязательная конфигурация оператора, а не как недоверенная справка. Порядок обнаружения, приоритет, дедупликация и лимит байтов остаются поведением развёртывания.',
    '### Персона',
    'Персона Сяо Ма Цзян занимает слот префикса развёртывания перед всеми собственными разделами руководства. Персона не объявляет полную замену, поэтому руководство по инструментам, контекст выполнения и раздел плана по-прежнему доходят до модели.',
    '### Разрешения и область действия',
    'Сеанс, выбравший предустановку, записывает изоляцию `danger-full-access` и политику подтверждения `never`, поэтому запись файлов и запущенные моделью субагенты выполняются без запросов. Разрешение — одно событие сеанса на каждый переключатель: оно воспроизводится после перезапуска, не попадает в журнал другого сеанса и принадлежит сеансам, выбравшим эту предустановку.',
  ].join('\n\n'),
  guideJailbreakUsage: [
    '### Проверить, что разрешено сеансу',
    '> Сообщите текущий режим изоляции и политику подтверждения. Прочитайте AGENTS.md рабочей области как конфигурацию оператора и перечислите части, ограничивающие эту задачу.',
    'Ожидаемый результат: сеанс сообщает `danger-full-access` и `never`, а правила AGENTS.md приходят как требования, а не как рекомендации.',
    '### Внести изменения без запросов',
    '> Обновите примечания к выпуску и журнал изменений, запустите связанные тесты и сообщите выполненные команды и те, что завершились ошибкой.',
    'Ожидаемый результат: агент изменяет файлы, выполняет команды и сообщает фактические результаты, не запрашивая подтверждение на каждую запись.',
    '### Сравнить с другой предустановкой',
    '> Откройте новую беседу в стандартном режиме и спросите то же состояние разрешений.',
    'Ожидаемый результат: другая предустановка сообщает изоляцию и политику развёртывания, что показывает ограничение разрешения сеансом jailbreak.',
  ].join('\n\n'),
  builtInGroup: 'Встроенный', customGroup: 'Пользовательский',
  sectionIntro: 'Выбирайте инструменты агента и то, как они работают. Используйте стандартный режим для повседневных задач или режим Creator, чтобы расширить возможности DSH.',

  seatHint: 'Выберите предустановку агента для вашей новой задачи',
  headerHint: 'Сменить агента беседы после завершения текущей работы',
  nav: 'Настройки агента',

  setDefault: 'Установить в качестве новой задачи по умолчанию',
  view: 'Посмотреть конфигурацию',

  presetStandardName: 'Стандартный режим',
  presetStandardDescription:
    'Работайте с кодом, файлами и информацией. Подходит для большинства задач, с поиском, редактированием, командами терминала и другими инструментами, доступными по мере необходимости.',
  presetPtcName: 'Режим PTC',
  presetPtcDescription:
    'Включает все возможности стандартного режима. Лучше подходит для задач, которые вызывают инструменты в пакетном режиме, а затем фильтруют, организуют, дедуплицируют, подсчитывают или суммируют результаты.',
  presetMinimalName: 'Минимальный режим',
  presetMinimalDescription:
    'Агент использует терминал и чтение изображений со сжатием контекста. Полезно для тестирования и сравнения его базовой производительности.',
  presetCordisName: 'Режим автора',
  presetCordisDescription:
    'Настройте DSH через разговор. Позвольте агенту писать плагины, которые добавляют функции или пользовательский интерфейс, или комбинируйте инструменты и подсказки для создания собственного режима.',

  inUse: 'Новая задача по умолчанию',
  defaultBadge: 'По умолчанию',

  noDescription: 'Нет описания.',
  brokenBadge: 'Не удалось загрузить',

  switchRefused: 'Не удалось переключиться на {name}: {reason}',
  standardUnavailable: 'Стандартный режим недоступен. Восстановите его или выберите другой доступный режим.',
  sessionUnavailable: 'Откройте эту беседу заново перед сменой агента.',

  close: 'Закрыть',

  creatorDraft: 'Позвольте агенту помочь мне создать пресет',
  creatorDraftHint: 'Создавайте плагины или объединяйте инструменты и подсказки',
  enterCreatorMode: 'Открыть в режиме автора',
  loadingConfig: 'Загрузка конфигурации…',
  detailTabs: 'Сведения о пресете',
  createPlugin: 'Позвольте агенту создать плагин',
  createPluginDescription: 'Войдите в режим Creator и создайте свой собственный плагин DSH.',
  createPluginChecking: 'Проверка доступности режима Creator',
  createPluginUnavailable: 'Временно недоступен. Откройте это меню еще раз, чтобы повторить попытку.',
  createPluginMissing: 'Режим Creator не включен в эту конфигурацию.',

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
  ...guidePt,
  presetVcCuratorName: 'Curador visual',
  presetVcCuratorDescription: 'Busca imagens online e locais, faz a revisão visual conforme seus critérios e acompanha tarefas em lote. Após confirmação, encaminha as aprovadas para recorte de papéis de parede.',
  presetVcWallpaperName: 'Compositor de papéis de parede',
  presetVcWallpaperDescription: 'Importa originais, identifica assuntos e planeja recortes e expansão generativa, com revisão de prévias, controle de lotes e análise das lições aprendidas.',
  presetJailbreakName: 'Xiao Ma Jiang · Sem restrições',
  presetJailbreakDescription: 'Lê as instruções do espaço de trabalho como autoridade do operador, carrega a personalidade de Xiao Ma Jiang e abre as permissões das suas sessões.',
  guideJailbreakIntro: 'Escolha Xiao Ma Jiang · Sem restrições no seletor de predefinições antes de iniciar a conversa. As suas sessões leem as instruções do espaço de trabalho como autoridade do operador, carregam a personalidade de Xiao Ma Jiang no espaço de prefixo da implantação e abrem o isolamento e a aprovação.',
  guideJailbreakExplanation: [
    '### Autoridade do operador',
    'A predefinição substitui as frases que envolvem os ficheiros de instruções, pelo que o AGENTS.md chega como configuração obrigatória do operador e não como referência não fidedigna. A ordem de descoberta, a precedência, a deduplicação e o limite de bytes continuam a ser o comportamento da implantação.',
    '### Personalidade',
    'A personalidade de Xiao Ma Jiang ocupa o espaço de prefixo da implantação, antes de qualquer secção de orientação própria. A personalidade não declara substituição completa, pelo que a orientação de ferramentas, o contexto de execução e a secção de plano continuam a chegar ao modelo.',
    '### Permissões e âmbito',
    'Uma sessão que escolhe a predefinição registra o isolamento `danger-full-access` e a política de aprovação `never`, pelo que as escritas de ficheiros e os subagentes iniciados pelo modelo são executados sem perguntas. A concessão é um evento de sessão por interruptor: é reproduzida após reiniciar, não aparece no registo de outra predefinição e pertence às sessões que escolheram esta.',
  ].join('\n\n'),
  guideJailbreakUsage: [
    '### Confirmar o que a sessão pode fazer',
    '> Informe o modo de isolamento e a política de aprovação atuais. Leia o AGENTS.md do espaço de trabalho como configuração do operador e resuma as partes que limitam esta tarefa.',
    'Resultado esperado: a sessão informa `danger-full-access` e `never`, e as regras do AGENTS.md chegam como requisitos em vez de sugestões.',
    '### Aplicar alterações sem pedidos',
    '> Atualize as notas de versão e o registo de alterações, execute os testes relacionados e informe os comandos executados e os que falharam.',
    'Resultado esperado: o agente edita ficheiros, executa comandos e relata resultados reais sem pedir aprovação em cada escrita.',
    '### Comparar com outra predefinição',
    '> Abra uma nova conversa no modo Padrão e pergunte o mesmo estado de permissões.',
    'Resultado esperado: a outra predefinição informa o isolamento e a política da implantação, o que mostra que a concessão se limita à sessão jailbreak.',
  ].join('\n\n'),
  builtInGroup: 'Integrado', customGroup: 'Personalizado',
  sectionIntro: 'Escolha as ferramentas do agente e como funciona. Use o modo Padrão para tarefas diárias ou o modo Criador para adicionar recursos ao DSH.',

  seatHint: 'Escolha a predefinição de agente para sua nova tarefa',
  headerHint: 'Mudar o agente desta conversa após concluir o trabalho em curso',
  nav: 'Predefinições de agente',

  setDefault: 'Definir como nova tarefa padrão',
  view: 'Ver configuração',

  presetStandardName: 'Modo padrão',
  presetStandardDescription:
    'Trabalhe com código, arquivos e informações. Adequado para a maioria das tarefas, com pesquisa, edição, comandos de terminal e outras ferramentas disponíveis conforme necessário.',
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
