/** Fixed whole-application zoom labels. */
export const zoomLabels = {
  zh: { in: '放大整个应用', out: '缩小整个应用', reset: '恢复应用原始大小' },
  en: { in: 'Zoom in application', out: 'Zoom out application', reset: 'Reset application zoom' },
  ja: { in: 'アプリ全体を拡大', out: 'アプリ全体を縮小', reset: 'アプリの倍率をリセット' },
  es: { in: 'Ampliar la aplicación', out: 'Reducir la aplicación', reset: 'Restablecer el zoom de la aplicación' },
  fr: { in: 'Agrandir l’application', out: 'Réduire l’application', reset: 'Réinitialiser le zoom de l’application' },
  de: { in: 'Anwendung vergrößern', out: 'Anwendung verkleinern', reset: 'Anwendungszoom zurücksetzen' },
  ru: { in: 'Увеличить приложение', out: 'Уменьшить приложение', reset: 'Сбросить масштаб приложения' },
  pt: { in: 'Ampliar a aplicação', out: 'Reduzir a aplicação', reset: 'Repor o zoom da aplicação' },
} as const

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Native whole-application zoom commands. */
    'shortcuts.zoom': keyof typeof zoomLabels.zh
  }
}
