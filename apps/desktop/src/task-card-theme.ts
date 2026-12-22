/** Only these computed theme values cross from the product window to a local notification. */
export const taskCardTokens = [
  '--dsw-font-family', '--dsw-alias-bg-layer-1', '--dsw-alias-label-primary', '--dsw-alias-label-tertiary',
  '--dsw-alias-interactive-bg-hover', '--dsw-alias-interactive-bg-active', '--dsw-alias-bg-module-platform',
  '--dsw-alias-button-ghost-active-hover', '--dsw-radius-xl', '--dsw-radius-sm',
  '--dsw-elevation-stroke-color', '--dsw-glass-highlight', '--dsw-elevation-shadow-panel',
] as const

/** Navigation is intercepted before any request leaves the isolated card. */
export const taskCardOpen = 'https://task.invalid/open'
export const taskCardClose = 'https://task.invalid/close'
