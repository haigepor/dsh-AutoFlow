/** Locale-owned audio and video renderer labels and status text. */
export const zh = {
  title: '媒体',
  audioPreview: '音频预览：{name}',
  videoPreview: '视频预览：{name}',
  loading: '媒体加载中...',
  failed: '无法播放这个媒体文件',
  unsupported: '媒体预览需要完整文件内容',
} satisfies Record<string, string>

/** Media renderer dictionary keys. */
export type MediaPreviewKey = keyof typeof zh

/** English dictionary with the same keys as the Chinese dictionary. */
export const en = {
  title: 'Media',
  audioPreview: 'Audio preview: {name}',
  videoPreview: 'Video preview: {name}',
  loading: 'Loading media...',
  failed: 'This media file could not be played.',
  unsupported: 'Media preview requires the complete file contents.',
} satisfies Record<MediaPreviewKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Audio and video preview labels and status text. */
    sidebarMedia: MediaPreviewKey
  }
}

/** Japanese copy, checked against the English keys. */
export const ja = {
  title: 'メディア',
  audioPreview: '音声プレビュー: {name}',
  videoPreview: '動画プレビュー: {name}',
  loading: 'メディアを読み込み中...',
  failed: 'このメディアファイルを再生できませんでした。',
  unsupported: 'メディアプレビューには完全なファイル内容が必要です。',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  title: 'Multimedia',
  audioPreview: 'Vista previa de audio: {name}',
  videoPreview: 'Vista previa de video: {name}',
  loading: 'Cargando multimedia...',
  failed: 'No se pudo reproducir este archivo multimedia.',
  unsupported: 'La vista previa multimedia requiere el contenido completo del archivo.',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  title: 'Média',
  audioPreview: 'Aperçu audio : {name}',
  videoPreview: 'Aperçu vidéo : {name}',
  loading: 'Chargement du média...',
  failed: 'Impossible de lire ce fichier média.',
  unsupported: "L'aperçu média nécessite le contenu complet du fichier.",
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  title: 'Medien',
  audioPreview: 'Audiovorschau: {name}',
  videoPreview: 'Videovorschau: {name}',
  loading: 'Medien werden geladen...',
  failed: 'Diese Mediendatei konnte nicht abgespielt werden.',
  unsupported: 'Für die Medienvorschau ist der vollständige Dateiinhalt erforderlich.',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  title: 'Медиа',
  audioPreview: 'Предпросмотр аудио: {name}',
  videoPreview: 'Предпросмотр видео: {name}',
  loading: 'Загрузка медиа...',
  failed: 'Не удалось воспроизвести этот медиафайл.',
  unsupported: 'Для предпросмотра медиа требуется полное содержимое файла.',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  title: 'Mídia',
  audioPreview: 'Pré-visualização de áudio: {name}',
  videoPreview: 'Pré-visualização de vídeo: {name}',
  loading: 'Carregando mídia...',
  failed: 'Não foi possível reproduzir este arquivo de mídia.',
  unsupported: 'A pré-visualização de mídia requer o conteúdo completo do arquivo.',
} satisfies Record<keyof typeof en, string>
