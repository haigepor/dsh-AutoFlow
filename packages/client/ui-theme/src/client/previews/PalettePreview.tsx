/** Miniature interface artwork for the two built-in palettes. */
import type { ThemeSet } from '../../theme-settings.ts'
import css from '../ThemeSettingsPage.module.css'

/**
 * Draw palette-specific interface colors using the theme-owned preview aliases.
 * @param props.palette - built-in palette shown independently of the active choice.
 * @returns decorative, resolution-independent interface artwork.
 */
export function PalettePreview({ palette }: { palette: ThemeSet }) {
  return <svg className={css.palettePreview} data-preview-palette={palette}
    viewBox="0 0 160 84" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
    <rect width="160" height="84" fill="var(--preview-canvas)" />
    <rect width="42" height="84" fill="var(--preview-sidebar)" />
    <line x1="42" y1="0" x2="42" y2="84" stroke="var(--preview-accent)" strokeWidth="0.75" opacity=".16" />
    <rect x="8" y="10" width="8" height="8" rx="2.5" fill="var(--preview-accent)" />
    <rect x="20" y="12.5" width="14" height="3" rx="1.5" fill="var(--preview-accent)" opacity=".45" />
    <rect x="7" y="26" width="28" height="9" rx="3" fill="var(--preview-accent)" opacity=".2" />
    <path d="M11 30.5h18M9 43h22M9 52h16M9 61h20" stroke="var(--preview-accent)" strokeWidth="2" strokeLinecap="round" opacity=".5" />
    <rect x="52" y="12" width="44" height="4" rx="2" fill="var(--preview-accent)" opacity=".85" />
    <rect x="52" y="23" width="96" height="19" rx="5" fill="var(--preview-panel)" />
    <path d="M59 29.5h52M59 35.5h34" stroke="var(--preview-accent)" strokeWidth="2" strokeLinecap="round" opacity=".3" />
    <rect x="52" y="48" width="96" height="24" rx="5" fill="var(--preview-panel)" />
    <rect x="59" y="54.5" width="46" height="3" rx="1.5" fill="var(--preview-accent)" opacity=".32" />
    <rect x="122" y="59" width="20" height="8" rx="4" fill="var(--preview-accent)" />
  </svg>
}
